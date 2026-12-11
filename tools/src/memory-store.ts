/**
 * {@link FilmStore} in memory: the smallest implementation of the port, and the one a database adapter is easiest to read
 * against. One film, one list of log entries, no files. The same contract tests that run on the file store run on this one
 * (test/film-store.test.ts), and the whole tool registry runs on it, which is the proof that the tools depend on the
 * interface and not on a file. It has no `mediaDir`: a film in memory points at media by absolute URL.
 */
import type { FilmSpec } from '@masia-media-lab/spec';
import { StaleDraftError, type FilmStore, type LogEntry, type Versioned } from './film-store.ts';

export class MemoryStore implements FilmStore {
  readonly label: string;
  readonly mediaDir = null;
  private film: FilmSpec | null;
  private log: LogEntry[] = [];
  private readonly listeners = new Set<() => void>();

  constructor(initial: FilmSpec | null = null, label = 'memory') {
    this.film = initial === null ? null : structuredClone(initial);
    this.label = label;
  }

  async read(): Promise<Versioned> {
    if (this.film === null) throw new Error('There is no film in this store yet.');
    const spec = structuredClone(this.film);
    return { spec, version: spec.draft.version };
  }

  async exists(): Promise<boolean> {
    return this.film !== null;
  }

  async write(next: FilmSpec, expectedVersion: number): Promise<void> {
    if (!(next.draft.version > expectedVersion)) {
      throw new Error(`A write must bump draft.version past ${expectedVersion} (got ${next.draft.version}).`);
    }
    // No await between the check and the store: in one process that is the lock. A database does it in one transaction.
    const actual = this.film?.draft.version ?? -1;
    if (actual !== expectedVersion) throw new StaleDraftError(expectedVersion, actual);
    this.film = structuredClone(next);
    this.changed();
  }

  async reset(spec: FilmSpec): Promise<void> {
    this.film = structuredClone(spec);
    this.log = [];
    this.changed();
  }

  watch(onChange: () => void): () => void {
    this.listeners.add(onChange);
    return () => void this.listeners.delete(onChange);
  }

  async appendLog(entry: LogEntry): Promise<void> {
    this.log.push(structuredClone(entry));
    this.changed();
  }

  async readLog(limit = 200): Promise<LogEntry[]> {
    return structuredClone(this.log.slice(-limit));
  }

  private changed(): void {
    for (const listener of this.listeners) queueMicrotask(listener);
  }
}
