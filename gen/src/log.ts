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
  /** What this object appended: after a `reload`, the ones the file does not hold yet (a write that failed) are kept. */
  private readonly mine: LogEntry[] = [];

  private constructor(file: string, data: LogFile) {
    this.file = file;
    this.data = data;
  }

  /**
   * A missing file is a new log. A file that is there and cannot be read, or is not a log, stops the run: the log holds
   * the money already spent, and an empty one in its place would reset the cap and then overwrite the evidence.
   */
  static async open(file: string, about: string, capUsd: number): Promise<GenerationLog> {
    return new GenerationLog(file, (await GenerationLog.load(file, capUsd)) ?? { about, capUsd, totalUsd: 0, entries: [] });
  }

  /** The file as a log, or `undefined` when there is no file. */
  private static async load(file: string, capUsd: number): Promise<LogFile | undefined> {
    let text: string;
    try {
      text = await readFile(file, 'utf8');
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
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
    return data;
  }

  /**
   * Read the file again. Another run may have appended since this object was opened (the runner calls this under the directory
   * lock, before it starts): the entries on disk, then the ones this object appended that the disk does not hold, are the log.
   */
  async reload(): Promise<void> {
    await this.queue; // a write of ours that is still going is not "another run"
    const disk = await GenerationLog.load(this.file, this.data.capUsd);
    const onDisk = new Set((disk?.entries ?? []).map(entryKey));
    const entries = [...(disk?.entries ?? []), ...this.mine.filter((e) => !onDisk.has(entryKey(e)))];
    this.data = { ...(disk ?? this.data), entries, totalUsd: roundUsd(entries.reduce((s, e) => s + e.costUsd, 0)) };
  }

  get totalUsd(): number {
    return this.data.totalUsd;
  }

  get entries(): readonly LogEntry[] {
    return this.data.entries;
  }

  append(entry: LogEntry): Promise<void> {
    this.mine.push(entry);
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

/** An entry's identity across files: the same attempt of the same job at the same instant. */
function entryKey(e: LogEntry): string {
  return `${e.at}|${e.id}|${e.attempt}|${e.status}|${e.jobKey}`;
}
