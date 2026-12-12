/**
 * {@link FilmStore} on disk: one JSON file, one change-log file next to it.
 *
 * Several processes write the same file (the web server for the prompt box and the UI, one MCP server per MCP client),
 * so every write goes through a lock file, re-reads the draft version under the lock and refuses when it moved
 * (optimistic concurrency), and replaces the file with a rename so a reader never sees a half-written document.
 */
import { randomBytes } from 'node:crypto';
import { constants, watch } from 'node:fs';
import { appendFile, mkdir, open, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import type { FilmSpec } from '@masia-media-lab/spec';
import { StaleDraftError, StoreBusyError, type FilmStore, type LogEntry, type Versioned } from './film-store.ts';

const LOCK_TIMEOUT_MS = 4000;
const LOCK_STALE_MS = 10_000;
/** What a file system answers for a file that is busy for a moment, not for one that is missing or forbidden for good. */
const BUSY_CODES: ReadonlySet<string> = new Set(['EPERM', 'EBUSY', 'EACCES']);
const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

export class JsonFileStore implements FilmStore {
  readonly logPath: string;
  readonly label: string;
  readonly mediaDir: string;
  private readonly lockPath: string;

  constructor(readonly path: string) {
    this.logPath = `${path}.changelog.jsonl`;
    this.lockPath = `${path}.lock`;
    this.label = basename(path);
    this.mediaDir = dirname(path);
  }

  async read(): Promise<Versioned> {
    const spec = await this.readSpec();
    return { spec, version: spec.draft.version };
  }

  async exists(): Promise<boolean> {
    try {
      await stat(this.path);
      return true;
    } catch {
      return false;
    }
  }

  async write(next: FilmSpec, expectedVersion: number): Promise<void> {
    if (!(next.draft.version > expectedVersion)) {
      throw new Error(`A write must bump draft.version past ${expectedVersion} (got ${next.draft.version}).`);
    }
    await this.withLock(async () => {
      const current = await this.readSpec();
      if (current.draft.version !== expectedVersion) throw new StaleDraftError(expectedVersion, current.draft.version);
      await this.replace(next);
    });
  }

  async reset(spec: FilmSpec): Promise<void> {
    await this.withLock(async () => {
      await this.replace(spec);
      await writeFile(this.logPath, '');
    });
  }

  watch(onChange: () => void): () => void {
    const name = basename(this.path);
    const watcher = watch(dirname(this.path), (_event, changed) => {
      // the film, its change log and its lock; not the temp files a write renames over the film
      if (changed && String(changed).startsWith(name)) onChange();
    });
    return () => watcher.close();
  }

  async appendLog(entry: LogEntry): Promise<void> {
    await this.withLock(async () => {
      await mkdir(dirname(this.logPath), { recursive: true });
      await appendFile(this.logPath, `${JSON.stringify(entry)}\n`);
    });
  }

  async readLog(limit = 200): Promise<LogEntry[]> {
    let text: string;
    try {
      text = await readFile(this.logPath, 'utf8');
    } catch {
      return [];
    }
    const lines = text.split('\n').filter((l) => l.trim() !== '');
    const entries = lines.flatMap((line) => {
      try {
        return [JSON.parse(line) as LogEntry];
      } catch {
        return [];
      }
    });
    return entries.slice(-limit);
  }

  private async readSpec(): Promise<FilmSpec> {
    // A rename over a file another process has open can fail for a moment on some systems: retry the read, not the write.
    let lastError: unknown;
    for (let attempt = 0; attempt < 5; attempt++) {
      try {
        return JSON.parse(await readFile(this.path, 'utf8')) as FilmSpec;
      } catch (err) {
        lastError = err;
        await sleep(15 * (attempt + 1));
      }
    }
    throw lastError;
  }

  private async replace(spec: FilmSpec): Promise<void> {
    await mkdir(dirname(this.path), { recursive: true });
    const tmp = join(dirname(this.path), `.${basename(this.path)}.${randomBytes(4).toString('hex')}.tmp`);
    await writeFile(tmp, `${JSON.stringify(spec, null, 2)}\n`);
    let lastError: unknown;
    for (let attempt = 0; attempt < 6; attempt++) {
      try {
        await rename(tmp, this.path);
        return;
      } catch (err) {
        lastError = err;
        await sleep(20 * (attempt + 1));
      }
    }
    await unlink(tmp).catch(() => undefined);
    throw lastError;
  }

  private async withLock<T>(work: () => Promise<T>): Promise<T> {
    await mkdir(dirname(this.lockPath), { recursive: true });
    const started = Date.now();
    let stuck = 0;
    for (;;) {
      try {
        const handle = await open(this.lockPath, constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY);
        await handle.writeFile(String(process.pid));
        await handle.close();
        break;
      } catch (err) {
        const code = (err as NodeJS.ErrnoException).code ?? '';
        const timedOut = Date.now() - started > LOCK_TIMEOUT_MS;
        if (code === 'EEXIST') {
          // A crashed writer leaves its lock behind: take it over once it is old.
          const age = await stat(this.lockPath).then((s) => Date.now() - s.mtimeMs, () => 0);
          if (age > LOCK_STALE_MS) {
            const taken = await unlink(this.lockPath).then(
              () => true,
              (e: NodeJS.ErrnoException) => e.code === 'ENOENT', // somebody else took it over first
            );
            // An old lock that cannot be deleted is waited on with growing pauses, not asked again as fast as the disk answers.
            if (!taken) {
              if (timedOut) throw new StoreBusyError();
              await sleep(Math.min(12 * 2 ** stuck++, 250));
            }
          } else if (timedOut) throw new StoreBusyError();
          else await sleep(12);
        } else if (BUSY_CODES.has(code)) {
          // Windows answers EPERM / EBUSY / EACCES while another process is creating, deleting or scanning the lock file.
          if (timedOut) throw new StoreBusyError(err);
          await sleep(12);
        } else {
          throw err;
        }
      }
    }
    try {
      return await work();
    } finally {
      await this.release();
    }
  }

  /** Delete the lock file; a refusal that is only "busy" is retried, or the lock would stay for the stale time. */
  private async release(): Promise<void> {
    for (let attempt = 0; attempt < 6; attempt++) {
      try {
        await unlink(this.lockPath);
        return;
      } catch (err) {
        const code = (err as NodeJS.ErrnoException).code ?? '';
        if (!BUSY_CODES.has(code)) return;
        await sleep(15 * (attempt + 1));
      }
    }
  }
}
