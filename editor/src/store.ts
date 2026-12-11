/**
 * The film spec on disk: one JSON file, one change-log file next to it.
 *
 * Several processes write the same file (the web server for the prompt box and the UI, one MCP server per MCP client),
 * so every write goes through a lock file, re-reads the draft version under the lock and refuses when it moved
 * (optimistic concurrency), and replaces the file with a rename so a reader never sees a half-written document.
 */
import { randomBytes } from 'node:crypto';
import { constants } from 'node:fs';
import { appendFile, mkdir, open, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import type { FilmSpec } from '@mml/spec';
import type { Change } from './diff';

export class StaleDraftError extends Error {
  readonly code = 'STALE_DRAFT';
  constructor(
    readonly expected: number,
    readonly actual: number,
  ) {
    super(`The draft changed (it is at version ${actual}, this edit was made on version ${expected}).`);
  }
}

export class StoreBusyError extends Error {
  readonly code = 'STORE_BUSY';
  constructor() {
    super('The film file is locked by another editor right now.');
  }
}

export type LogMode = 'read' | 'preview' | 'write' | 'refused';

/** One tool call, as the change log shows it. */
export interface LogEntry {
  id: string;
  at: string;
  /** Who made the call: `mcp` (an MCP client such as Claude Code), `llm` (the prompt box), `ui` (a drag or an inspector field), `script`. */
  actor: string;
  /** Free-form label of the caller, e.g. the MCP client's own name. */
  client?: string;
  runId?: string;
  tool: string;
  args: unknown;
  mode: LogMode;
  message: string;
  /** `draft.version` before and after the call (equal when nothing was written). */
  version: { from: number; to: number };
  changes: Change[];
  truncated: number;
}

const LOCK_TIMEOUT_MS = 4000;
const LOCK_STALE_MS = 10_000;
const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

export class SpecStore {
  readonly logPath: string;
  private readonly lockPath: string;

  constructor(readonly path: string) {
    this.logPath = `${path}.changelog.jsonl`;
    this.lockPath = `${path}.lock`;
  }

  /** The spec as it is on disk now. */
  async read(): Promise<FilmSpec> {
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

  async exists(): Promise<boolean> {
    try {
      await stat(this.path);
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Write `next` if the file is still at `expectedVersion`; `next.draft.version` must have moved past it.
   * Throws {@link StaleDraftError} when somebody else wrote first.
   */
  async write(next: FilmSpec, expectedVersion: number): Promise<void> {
    if (!(next.draft.version > expectedVersion)) {
      throw new Error(`A write must bump draft.version past ${expectedVersion} (got ${next.draft.version}).`);
    }
    await this.withLock(async () => {
      const current = await this.read();
      if (current.draft.version !== expectedVersion) throw new StaleDraftError(expectedVersion, current.draft.version);
      await this.replace(next);
    });
  }

  /** Overwrite the file unconditionally and empty the change log (the demo reset; never used by a tool). */
  async reset(spec: FilmSpec): Promise<void> {
    await this.withLock(async () => {
      await this.replace(spec);
      await writeFile(this.logPath, '');
    });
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
    for (;;) {
      try {
        const handle = await open(this.lockPath, constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY);
        await handle.writeFile(String(process.pid));
        await handle.close();
        break;
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
        // A crashed writer leaves its lock behind: take it over once it is old.
        const age = await stat(this.lockPath).then((s) => Date.now() - s.mtimeMs, () => 0);
        if (age > LOCK_STALE_MS) await unlink(this.lockPath).catch(() => undefined);
        else if (Date.now() - started > LOCK_TIMEOUT_MS) throw new StoreBusyError();
        else await sleep(12);
      }
    }
    try {
      return await work();
    } finally {
      await unlink(this.lockPath).catch(() => undefined);
    }
  }
}
