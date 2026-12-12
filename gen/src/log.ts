import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { roundUsd, type Json } from './hash.ts';
import type { Artifact } from './types.ts';

export type LogStatus = 'succeeded' | 'failed' | 'cache-hit';

/** One line of evidence: what ran, on what, with which seed, what it cost, what came out (by hash). */
export interface LogEntry {
  id: string;
  stage: string;
  provider: string;
  model: string;
  kind: string;
  status: LogStatus;
  attempt: number;
  seed: number | null;
  prompt?: string;
  params: Record<string, Json>;
  /** Input name to sha256. */
  inputs: Record<string, string>;
  outputs: Artifact[];
  estimatedUsd: number;
  costUsd: number;
  durationMs: number;
  computeSec?: number;
  /** The cache key of the job: the same key will never be paid for twice. */
  jobKey: string;
  error?: string;
  at: string;
}

export interface LogFile {
  about: string;
  capUsd: number;
  totalUsd: number;
  entries: LogEntry[];
}

/** `generation-log.json`: append-only, rewritten atomically after each entry, total recomputed from the entries. */
export class GenerationLog {
  private readonly file: string;
  private data: LogFile;
  private queue: Promise<void> = Promise.resolve();

  private constructor(file: string, data: LogFile) {
    this.file = file;
    this.data = data;
  }

  /**
   * A missing file is a new log. A file that is there and cannot be read, or is not a log, stops the run: the log holds
   * the money already spent, and an empty one in its place would reset the cap and then overwrite the evidence.
   */
  static async open(file: string, about: string, capUsd: number): Promise<GenerationLog> {
    let text: string;
    try {
      text = await readFile(file, 'utf8');
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return new GenerationLog(file, { about, capUsd, totalUsd: 0, entries: [] });
      throw new Error(`${file}: the generation log cannot be read (${(err as Error).message}); it holds the money already spent, so nothing starts until it is fixed or moved`);
    }
    const unusable = (why: string): Error => new Error(`${file}: the generation log is not usable (${why}); it holds the money already spent, so nothing starts until it is fixed or moved`);
    let data: LogFile;
    try {
      data = JSON.parse(text) as LogFile;
    } catch (err) {
      throw unusable((err as Error).message);
    }
    if (!data || typeof data !== 'object' || !Array.isArray(data.entries)) throw unusable('no list of entries');
    // the total is what the entries add up to, whatever the file says it is
    const total = roundUsd(data.entries.reduce((s, e) => s + (e as LogEntry).costUsd, 0));
    if (!Number.isFinite(total) || total < 0) throw unusable('an entry has no cost');
    data.capUsd = capUsd;
    data.totalUsd = total;
    return new GenerationLog(file, data);
  }

  get totalUsd(): number {
    return this.data.totalUsd;
  }

  get entries(): readonly LogEntry[] {
    return this.data.entries;
  }

  append(entry: LogEntry): Promise<void> {
    this.data.entries.push(entry);
    this.data.totalUsd = roundUsd(this.data.entries.reduce((s, e) => s + e.costUsd, 0));
    const snapshot = `${JSON.stringify(this.data, null, 2)}\n`;
    // Writes go one after the other. A write that fails fails its own append; the queue only waits for it to be over, so the
    // next append is written (its snapshot holds the entry the failed one left in memory).
    const written = this.queue.then(async () => {
      await mkdir(dirname(this.file), { recursive: true });
      const tmp = `${this.file}.tmp`;
      await writeFile(tmp, snapshot);
      await rename(tmp, this.file);
    });
    this.queue = written.catch(() => undefined);
    return written;
  }
}
