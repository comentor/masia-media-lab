/**
 * The storage seam: everything the editor needs from "where the film lives", and nothing else.
 *
 * The tools, the MCP server, the web server and the prompt box talk only to a {@link FilmStore}. {@link JsonFileStore}
 * (json-file-store.ts) is the one implementation in this repository: a JSON file, a change log beside it, a lock file.
 * A database adapter plugs in here by implementing the same interface (`MemoryStore` in memory-store.ts is the
 * smallest one to read). The contract it has to keep is the one test/film-store.test.ts runs against both stores:
 *
 *  - `write` is atomic and conditional: it stores `next` only if the film is still at `expectedVersion`, decided under a
 *    lock, and throws {@link StaleDraftError} otherwise. A reader never sees half a film.
 *  - `next.draft.version` must have moved past `expectedVersion`; the store does not invent versions.
 *  - `watch` calls back after a change made by any writer, in this process or another one.
 *  - The change log is appended and read in order; `reset` empties it together with the film.
 */
import type { FilmSpec } from '@masia-media-lab/spec';
import type { Change } from './diff.ts';

/** A film and the version it was read at (always `spec.draft.version`; named so a caller cannot forget to quote it). */
export interface Versioned {
  spec: FilmSpec;
  version: number;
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
  /** `cause`: the last error the lock gave while it was waited for, when it was not a plain "the lock file exists". */
  constructor(cause?: unknown) {
    super('The film is locked by another editor right now.', cause === undefined ? undefined : { cause });
  }
}

export interface FilmStore {
  /** Short name for the page header: a file name for the file store, a table and a film id for a database. */
  readonly label: string;
  /**
   * A folder whose files the page may load as media (served read-only under /media/); the film's relative `src` paths
   * resolve against it. null when the film's media lives somewhere the store does not serve (absolute URLs only).
   */
  readonly mediaDir: string | null;

  /** The film as it is stored now, with the version it is at. */
  read(): Promise<Versioned>;
  /** Whether a film exists at all (a fresh location is seeded by the caller, never by the store). */
  exists(): Promise<boolean>;
  /**
   * Store `next` if the film is still at `expectedVersion`. Atomic; throws {@link StaleDraftError} when somebody wrote
   * first, {@link StoreBusyError} when the lock could not be taken in time.
   */
  write(next: FilmSpec, expectedVersion: number): Promise<void>;
  /** Replace the film unconditionally and empty the change log (the demo reset; never used by a tool). */
  reset(spec: FilmSpec): Promise<void>;
  /** Call `onChange` after the film or the change log changed, whoever changed it. Returns the function that stops watching. */
  watch(onChange: () => void): () => void;

  appendLog(entry: LogEntry): Promise<void>;
  /** The last `limit` entries, oldest first. */
  readLog(limit?: number): Promise<LogEntry[]>;
}
