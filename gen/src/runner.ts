import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ContentCache } from './cache.ts';
import { CostCap } from './budget.ts';
import { keyOf, roundUsd, type Json } from './hash.ts';
import { GenerationLog, type LogEntry } from './log.ts';
import {
  CostCapExceeded,
  ProviderError,
  type Artifact,
  type GenRequest,
  type JobHandle,
  type JobStatus,
  type Provider,
  type ProviderJob,
} from './types.ts';

export interface StageContext {
  readonly stageId: string;
  /** Outputs of the stages this one `needs`, by stage id. */
  readonly inputs: Readonly<Record<string, Readonly<Record<string, Artifact>>>>;
  readonly params: Json;
  read(artifact: Artifact): Promise<Uint8Array>;
  /** Store bytes a stage computed locally (a cropped frame, a plan) so downstream stages can depend on them by hash. */
  put(name: string, data: Uint8Array): Promise<Artifact>;
  /** One generation job: cache lookup, cost reservation, submit, poll, fetch, log. */
  generate(request: GenRequest): Promise<Artifact[]>;
  /** Small JSON facts worth keeping next to the stage state (scores, picks). */
  note(key: string, value: Json): void;
}

export interface Stage {
  id: string;
  /** Earlier stages whose outputs this stage reads. A change in any of them re-runs this stage. */
  needs?: string[];
  /** Hashed into the stage key: change a prompt or a duration and the stage (and everything after it) runs again. */
  params?: Json;
  run(ctx: StageContext): Promise<Record<string, Artifact>>;
}

export interface RunnerOptions {
  /** Run directory: `state.json`, `generation-log.json`. */
  dir: string;
  providers: Record<string, Provider>;
  /** The hard cap, USD, for the whole run directory (money already in the log counts). */
  capUsd: number;
  about?: string;
  /** Where blobs live. Default `<dir>/cache`; point several runs at one folder to share outputs. */
  cacheDir?: string;
  pollIntervalMs?: number;
  jobTimeoutMs?: number;
  /** Tries per job for retryable failures. */
  maxAttempts?: number;
  backoffMs?: number;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

export type StageStatus = 'ran' | 'resumed' | 'failed';

export interface StageReport {
  id: string;
  status: StageStatus;
  paidJobs: number;
  cacheHits: number;
  costUsd: number;
  error?: string;
}

export interface RunReport {
  stages: StageReport[];
  totalUsd: number;
  ok: boolean;
}

export class StageFailed extends Error {
  stageId: string;
  report: RunReport;
  constructor(stageId: string, cause: unknown, report: RunReport) {
    super(`stage "${stageId}" failed: ${cause instanceof Error ? cause.message : String(cause)}`, { cause });
    this.name = 'StageFailed';
    this.stageId = stageId;
    this.report = report;
  }
}

interface StageState {
  status: 'done' | 'failed';
  key: string;
  outputs: Record<string, Artifact>;
  notes: Record<string, Json>;
  error?: { message: string; code?: string };
  finishedAt: string;
}

interface StateFile {
  stages: Record<string, StageState>;
}

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export class Runner {
  readonly cache: ContentCache;
  readonly log: GenerationLog;
  readonly cap: CostCap;
  private readonly opts: Required<Pick<RunnerOptions, 'pollIntervalMs' | 'jobTimeoutMs' | 'maxAttempts' | 'backoffMs'>> & RunnerOptions;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly now: () => number;
  private state: StateFile;

  private constructor(opts: RunnerOptions, log: GenerationLog, state: StateFile) {
    this.opts = { pollIntervalMs: 3000, jobTimeoutMs: 20 * 60_000, maxAttempts: 2, backoffMs: 2000, ...opts };
    this.sleep = opts.sleep ?? defaultSleep;
    this.now = opts.now ?? Date.now;
    this.cache = new ContentCache(opts.cacheDir ?? join(opts.dir, 'cache'));
    this.log = log;
    this.cap = new CostCap(opts.capUsd, log.totalUsd);
    this.state = state;
  }

  static async open(opts: RunnerOptions): Promise<Runner> {
    await mkdir(opts.dir, { recursive: true });
    const log = await GenerationLog.open(join(opts.dir, 'generation-log.json'), opts.about ?? 'generation run', opts.capUsd);
    let state: StateFile = { stages: {} };
    try {
      state = JSON.parse(await readFile(join(opts.dir, 'state.json'), 'utf8')) as StateFile;
    } catch {
      /* first run */
    }
    return new Runner(opts, log, state);
  }

  private async saveState(): Promise<void> {
    const file = join(this.opts.dir, 'state.json');
    await writeFile(`${file}.tmp`, `${JSON.stringify(this.state, null, 2)}\n`);
    await rename(`${file}.tmp`, file);
  }

  /**
   * Run stages in order. A stage whose key (id, params, hashes of the outputs it needs) matches a finished one is resumed
   * without running. The first failure stops the run, is written to `state.json`, and throws `StageFailed`; run again and
   * everything before it is skipped and every job that finished is a cache hit.
   */
  async run(stages: Stage[], opts: { force?: string[] } = {}): Promise<RunReport> {
    const report: RunReport = { stages: [], totalUsd: this.log.totalUsd, ok: true };
    const seen = new Set<string>();
    for (const stage of stages) {
      for (const need of stage.needs ?? []) if (!seen.has(need)) throw new Error(`stage "${stage.id}" needs "${need}", which does not come before it`);
      seen.add(stage.id);
    }
    const outputsOf = (id: string): Record<string, Artifact> => this.state.stages[id]?.outputs ?? {};
    for (const stage of stages) {
      const needsHashes: Record<string, Json> = {};
      const inputs: Record<string, Record<string, Artifact>> = {};
      for (const need of stage.needs ?? []) {
        inputs[need] = outputsOf(need);
        needsHashes[need] = Object.fromEntries(Object.entries(inputs[need]).map(([k, a]) => [k, a.sha256]));
      }
      const key = keyOf({ id: stage.id, params: stage.params ?? null, needs: needsHashes });
      const prev = this.state.stages[stage.id];
      const forced = opts.force?.includes(stage.id) ?? false;
      if (!forced && prev?.status === 'done' && prev.key === key && (await this.allPresent(prev.outputs))) {
        report.stages.push({ id: stage.id, status: 'resumed', paidJobs: 0, cacheHits: 0, costUsd: 0 });
        continue;
      }
      const counts = { paid: 0, hits: 0, usd: 0 };
      const notes: Record<string, Json> = {};
      const ctx: StageContext = {
        stageId: stage.id,
        inputs,
        params: stage.params ?? null,
        read: (a) => this.cache.get(a.sha256),
        put: (name, data) => this.cache.put(name, data),
        note: (k, v) => {
          notes[k] = v;
        },
        generate: (req) => this.execute(stage.id, req, forced, counts),
      };
      try {
        const outputs = await stage.run(ctx);
        this.state.stages[stage.id] = { status: 'done', key, outputs, notes, finishedAt: new Date().toISOString() };
        await this.saveState();
        report.stages.push({ id: stage.id, status: 'ran', paidJobs: counts.paid, cacheHits: counts.hits, costUsd: roundUsd(counts.usd) });
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        const code = err instanceof CostCapExceeded ? 'COST_CAP' : err instanceof ProviderError ? err.code : undefined;
        this.state.stages[stage.id] = { status: 'failed', key, outputs: {}, notes, error: { message, ...(code ? { code } : {}) }, finishedAt: new Date().toISOString() };
        await this.saveState();
        report.ok = false;
        report.totalUsd = this.log.totalUsd;
        report.stages.push({ id: stage.id, status: 'failed', paidJobs: counts.paid, cacheHits: counts.hits, costUsd: roundUsd(counts.usd), error: message });
        throw new StageFailed(stage.id, err, report);
      }
    }
    report.totalUsd = this.log.totalUsd;
    return report;
  }

  /** Notes a finished stage kept (scores, picks). */
  notesOf(stageId: string): Record<string, Json> {
    return this.state.stages[stageId]?.notes ?? {};
  }

  outputsOf(stageId: string): Record<string, Artifact> {
    return this.state.stages[stageId]?.outputs ?? {};
  }

  private async allPresent(outputs: Record<string, Artifact>): Promise<boolean> {
    for (const a of Object.values(outputs)) if (!(await this.cache.has(a.sha256))) return false;
    return true;
  }

  private async execute(stage: string, req: GenRequest, bypassCache: boolean, counts: { paid: number; hits: number; usd: number }): Promise<Artifact[]> {
    const provider = this.opts.providers[req.provider];
    if (!provider) throw new Error(`${req.id}: no provider "${req.provider}" is registered`);
    const inputs = req.inputs ?? {};
    const inputHashes = Object.fromEntries(Object.entries(inputs).map(([k, a]) => [k, a.sha256]));
    const params = req.params ?? {};
    const seed = req.seed ?? null;
    const jobKey = keyOf({ provider: provider.id, kind: req.kind, model: req.model, prompt: req.prompt ?? null, params, seed, inputs: inputHashes, outputSeconds: req.outputSeconds ?? null });
    const base = { id: req.id, stage, provider: provider.id, model: req.model, kind: req.kind, seed, ...(req.prompt !== undefined ? { prompt: req.prompt } : {}), params, inputs: inputHashes, jobKey };

    const cached = bypassCache ? null : await this.cache.lookup(jobKey);
    if (cached) {
      counts.hits++;
      await this.log.append({ ...base, status: 'cache-hit', attempt: 0, outputs: cached, estimatedUsd: 0, costUsd: 0, durationMs: 0, at: new Date().toISOString() });
      return cached;
    }

    const files: ProviderJob['files'] = {};
    for (const [k, a] of Object.entries(inputs)) files[k] = { sha256: a.sha256, data: await this.cache.get(a.sha256) };
    const job: ProviderJob = {
      id: req.id, kind: req.kind, model: req.model, params, seed, files,
      ...(req.prompt !== undefined ? { prompt: req.prompt } : {}),
      ...(req.outputSeconds !== undefined ? { outputSeconds: req.outputSeconds } : {}),
      ...(req.estimateUsd !== undefined ? { estimateUsd: req.estimateUsd } : {}),
    };
    const estimate = provider.estimate(job);

    for (let attempt = 1; ; attempt++) {
      const reservation = this.cap.reserve(req.id, estimate.usd); // throws CostCapExceeded: nothing has been submitted
      const t0 = this.now();
      const entry = (e: Partial<LogEntry> & Pick<LogEntry, 'status' | 'costUsd'>): LogEntry => ({
        ...base, attempt, outputs: [], estimatedUsd: estimate.usd, durationMs: this.now() - t0, at: new Date().toISOString(), ...e,
      });
      let handle: JobHandle;
      let status: JobStatus;
      try {
        handle = await provider.submit(job);
        status = await this.waitFor(provider, handle);
        if (status.state !== 'succeeded') {
          throw new ProviderError(status.error ?? `job ${status.state}`, { retryable: status.state === 'failed' && (status.retryable ?? false) });
        }
      } catch (err) {
        const billed = 0;
        this.cap.settle(reservation, billed);
        await this.log.append(entry({ status: 'failed', costUsd: billed, error: err instanceof Error ? err.message : String(err) }));
        if (err instanceof ProviderError && err.retryable && attempt < this.opts.maxAttempts) {
          await this.sleep(this.opts.backoffMs * 2 ** (attempt - 1));
          continue;
        }
        throw err;
      }
      const actual = roundUsd(status.costUsd ?? estimate.usd);
      let fetched;
      try {
        fetched = await this.fetchWithRetry(provider, handle, status);
      } catch (err) {
        // the job ran and was billed: record the money, do not resubmit
        this.cap.settle(reservation, actual);
        counts.usd += actual;
        await this.log.append(entry({ status: 'failed', costUsd: actual, error: `fetch: ${err instanceof Error ? err.message : String(err)}` }));
        throw err;
      }
      const outputs: Artifact[] = [];
      for (const f of fetched) outputs.push(await this.cache.put(f.name, f.data));
      await this.cache.record(jobKey, outputs);
      this.cap.settle(reservation, actual);
      counts.paid++;
      counts.usd += actual;
      await this.log.append(entry({ status: 'succeeded', costUsd: actual, outputs, ...(status.computeSec !== undefined ? { computeSec: status.computeSec } : {}) }));
      return outputs;
    }
  }

  private async waitFor(provider: Provider, handle: JobHandle): Promise<JobStatus> {
    const deadline = this.now() + this.opts.jobTimeoutMs;
    for (;;) {
      const status = await provider.poll(handle);
      if (status.state === 'succeeded' || status.state === 'failed' || status.state === 'canceled') return status;
      if (this.now() > deadline) {
        await provider.cancel?.(handle).catch(() => undefined);
        throw new ProviderError(`timed out after ${this.opts.jobTimeoutMs} ms`, { retryable: false, code: 'TIMEOUT' });
      }
      await this.sleep(this.opts.pollIntervalMs);
    }
  }

  private async fetchWithRetry(provider: Provider, handle: JobHandle, status: JobStatus) {
    for (let i = 1; ; i++) {
      try {
        return await provider.fetch(handle, status);
      } catch (err) {
        if (i >= 3) throw err;
        await this.sleep(this.opts.backoffMs * i);
      }
    }
  }
}
