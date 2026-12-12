/**
 * {@link FilmStore} on disk: one JSON file, one change-log file next to it.
 *
 * Several processes write the same file (the web server for the prompt box and the UI, one MCP server per MCP client),
 * so every write goes through a lock file, re-reads the draft version under the lock and refuses when it moved
 * (optimistic concurrency), and replaces the file with a rename so a reader never sees a half-written document.
 *
 * The lock file names its owner (`{ pid, host, token, at }`). A lock is taken over only when the owner is gone, or, when the
 * owner cannot be judged (another machine, or a lock this code did not write), when it is old; a live owner on this machine keeps
 * it until it is older than any write takes (five minutes). A release deletes the lock only while it still carries the releaser's
 * own token.
 *
 * The generator locks its run directory the same way (`gen/src/lock.ts`) under another policy: a run holds its lock for as long
 * as it runs and is refused at once while another run is alive, where a write here waits a few seconds for the one before it.
 * The two stay separate on purpose: sharing them would make the generator depend on this published package for a lock alone.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { constants, watch } from 'node:fs';
import { appendFile, link, mkdir, open, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { hostname } from 'node:os';
import { basename, dirname, join } from 'node:path';
import type { FilmSpec } from '@masia-media-lab/spec';
import { StaleDraftError, StoreBusyError, type FilmStore, type LogEntry, type Versioned } from './film-store.ts';

const LOCK_TIMEOUT_MS = 4000;
/** A lock whose owner cannot be judged by its process id (another machine, a lock written by older code) is stale after this long. */
const LOCK_STALE_MS = 10_000;
/** No write takes this long: a lock this old is a dead owner's, even when its process id now belongs to something else. */
const LOCK_ABANDONED_MS = 5 * 60_000;
/** What a file system answers for a file that is busy for a moment, not for one that is missing or forbidden for good. */
const BUSY_CODES: ReadonlySet<string> = new Set(['EPERM', 'EBUSY', 'EACCES']);
const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** What a lock file says about who holds it. */
interface LockOwner {
  pid: number;
  host: string;
  token: string;
}

/** Tokens of the locks this process holds right now (several stores in one process share a file): a lock that names this pid but none of these is a dead process's. */
const held = new Set<string>();

function parseOwner(text: string): LockOwner | undefined {
  try {
    const o = JSON.parse(text) as Partial<LockOwner> | null;
    if (o && typeof o === 'object' && Number.isInteger(o.pid) && typeof o.token === 'string' && typeof o.host === 'string') return { pid: o.pid as number, host: o.host, token: o.token };
  } catch {
    /* an older lock held a bare process id; an empty one is a lock being written */
  }
  return undefined;
}

function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM'; // it exists, and is not ours to signal
  }
}

/** Is this lock one that nobody holds any more? `ageMs` is how long ago the file was last written. */
function isStale(text: string, ageMs: number): boolean {
  const owner = parseOwner(text);
  if (!owner) return ageMs > LOCK_STALE_MS;
  if (ageMs > LOCK_ABANDONED_MS) return true;
  if (owner.host !== hostname()) return ageMs > LOCK_STALE_MS; // another machine: its process ids say nothing here
  if (owner.pid === process.pid) return !held.has(owner.token);
  return !pidAlive(owner.pid);
}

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
    const owner = { pid: process.pid, host: hostname(), token: randomUUID(), at: new Date().toISOString() };
    const body = JSON.stringify(owner);
    const started = Date.now();
    let stuck = 0;
    held.add(owner.token);
    try {
      for (;;) {
        try {
          const handle = await open(this.lockPath, constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY);
          try {
            await handle.writeFile(body);
          } catch (err) {
            await handle.close().catch(() => undefined);
            await unlink(this.lockPath).catch(() => undefined); // an empty lock of ours would sit there until it is old
            throw err;
          }
          await handle.close();
          break;
        } catch (err) {
          const code = (err as NodeJS.ErrnoException).code ?? '';
          const timedOut = Date.now() - started > LOCK_TIMEOUT_MS;
          if (code === 'EEXIST') {
            // A crashed writer leaves its lock behind: take it over once its owner is gone.
            const seen = await this.lookAtLock();
            if (seen && isStale(seen.text, seen.ageMs)) {
              // An old lock that cannot be removed is waited on with growing pauses, not asked again as fast as the disk answers.
              if (!(await this.takeOver(seen.text))) {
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
        await this.release(owner.token);
      }
    } finally {
      held.delete(owner.token);
    }
  }

  /** What the lock file holds and how old it is; `undefined` when it is gone or cannot be read this moment. */
  private async lookAtLock(): Promise<{ text: string; ageMs: number } | undefined> {
    try {
      const text = await readFile(this.lockPath, 'utf8');
      return { text, ageMs: Date.now() - (await stat(this.lockPath)).mtimeMs };
    } catch {
      return undefined;
    }
  }

  /**
   * Remove the lock that was judged stale as `judged`; true when it is gone. The file is moved aside first and read there: when two
   * writers take over the same dead lock only one move finds it, and a move that caught a lock somebody created in between
   * (a live one) puts it back instead of deleting it.
   */
  private async takeOver(judged: string): Promise<boolean> {
    const aside = `${this.lockPath}.${randomUUID()}.stale`;
    try {
      await rename(this.lockPath, aside);
    } catch (err) {
      return (err as NodeJS.ErrnoException).code === 'ENOENT'; // somebody else took it over first; any other refusal is waited on
    }
    const moved = await readFile(aside, 'utf8').catch(() => undefined);
    if (moved === judged) {
      await unlink(aside).catch(() => undefined);
      return true;
    }
    try {
      await link(aside, this.lockPath);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') await rename(aside, this.lockPath).catch(() => undefined); // no hard links here
    }
    await unlink(aside).catch(() => undefined);
    return false;
  }

  /**
   * Delete the lock file, but only while it carries `token`: a lock another writer took over from this one (it looked abandoned)
   * is that writer's now. A refusal that is only "busy" is retried, or the lock would stay for the stale time.
   */
  private async release(token: string): Promise<void> {
    for (let attempt = 0; attempt < 6; attempt++) {
      try {
        if (parseOwner(await readFile(this.lockPath, 'utf8'))?.token !== token) return;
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
