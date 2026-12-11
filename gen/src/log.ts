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

  static async open(file: string, about: string, capUsd: number): Promise<GenerationLog> {
    try {
      const data = JSON.parse(await readFile(file, 'utf8')) as LogFile;
      data.capUsd = capUsd;
      return new GenerationLog(file, data);
    } catch {
      return new GenerationLog(file, { about, capUsd, totalUsd: 0, entries: [] });
    }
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
    this.queue = this.queue.then(async () => {
      await mkdir(dirname(this.file), { recursive: true });
      const tmp = `${this.file}.tmp`;
      await writeFile(tmp, snapshot);
      await rename(tmp, this.file);
    });
    return this.queue;
  }
}
