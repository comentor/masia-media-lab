import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ContentCache } from './cache.ts';
import { CostCap } from './budget.ts';
import { keyOf, roundUsd, type Json } from './hash.ts';
import { GenerationLog, type LogEntry } from './log.ts';
import { lockRunDir } from './lock.ts';
import {
  CostCapExceeded,
  ProviderError,
  type Artifact,
  type CallOptions,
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
  /** How long a job may take from the first poll; a job still running then is cancelled, and a poll still waiting then is aborted. */
  jobTimeoutMs?: number;
  /**
   * The longest one request to a provider (submit, poll, download, cancel) may take. At that time its `AbortSignal` fires and the
   * runner stops waiting, whether or not the provider listens. Raise it for very large downloads.
   */
  requestTimeoutMs?: number;
  /** Tries per job for retryable failures. */
  maxAttempts?: number;
  /** Polls in a row that may fail before the runner gives up on a job (it never submits the job again because of them). */
  maxPollErrors?: number;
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

/** A job that was submitted and whose outcome the runner has not yet settled. Kept in `state.json` so a crash cannot lose it. */
interface InFlight {
  id: string;
  stage: string;
  attempt: number;
  handle: JobHandle;
  estimatedUsd: number;
  /** Already booked in the log for this job: a rerun that takes the job over does not book it again. */
  billedUsd?: number;
  at: string;
}

interface StateFile {
  stages: Record<string, StageState>;
  /** By job key. */
  inflight?: Record<string, InFlight>;
}

/** One request to a provider did not answer in time. */
class RequestTimeout extends ProviderError {
  constructor(what: string, ms: number, retryable: boolean) {
    super(`${what} did not answer within ${ms} ms${retryable ? '' : '; it may have started a job this run cannot see'}`, { retryable, code: 'REQUEST_TIMEOUT' });
  }
}

/** The runner stopped watching a job that may still be running: it timed out, or the provider stopped answering polls. */
class JobLost extends ProviderError {
  cancelled: boolean;
  constructor(message: string, code: 'TIMEOUT' | 'POLL_LOST', cancelled: boolean) {
    super(message, { retryable: false, code });
    this.cancelled = cancelled;
  }
}

const LOCK_FILE = 'runner.lock';

/**
 * `state.json` of a run directory. Only a missing file is a first run. The file holds the handles of jobs that may still be
 * running and billing, so one that cannot be read, or is not a state, stops the run: an empty state in its place would forget
 * those jobs, submit them again and pay twice, and the next write would overwrite the evidence.
 */
async function readState(dir: string): Promise<StateFile> {
  const file = join(dir, 'state.json');
  const refuse = (what: string, why: string): Error =>
    new Error(`${file}: the run state ${what} (${why}); it holds the handles of jobs that may still be running and billing, so nothing starts until it is fixed or moved`);
  let text: string;
  try {
    text = await readFile(file, 'utf8');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return { stages: {} }; /* first run */
    throw refuse('cannot be read', (err as Error).message);
  }
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch (err) {
    throw refuse('is not usable', (err as Error).message);
  }
  const bad = stateProblem(data);
  if (bad) throw refuse('is not usable', bad);
  return data as StateFile;
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** What is wrong with a parsed `state.json`, or `undefined`: checks the parts the runner reads without looking. */
function stateProblem(data: unknown): string | undefined {
  if (!isObject(data)) return 'not an object';
  if (!isObject(data.stages)) return 'no stages';
  for (const [id, stage] of Object.entries(data.stages)) if (!isObject(stage)) return `stage "${id}" is not an object`;
  if (data.inflight === undefined) return undefined;
  if (!isObject(data.inflight)) return 'the jobs in flight are not an object';
  for (const [key, job] of Object.entries(data.inflight)) {
    if (!isObject(job) || !isObject(job.handle) || typeof job.handle.id !== 'string') return `the job in flight "${key}" has no handle`;
  }
  return undefined;
}

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export class Runner {
  readonly cache: ContentCache;
  readonly log: GenerationLog;
  readonly cap: CostCap;
  private readonly opts: Required<Pick<RunnerOptions, 'pollIntervalMs' | 'jobTimeoutMs' | 'requestTimeoutMs' | 'maxAttempts' | 'maxPollErrors' | 'backoffMs'>> & RunnerOptions;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly now: () => number;
  private state: StateFile;
  private saving: Promise<void> = Promise.resolve();

  private constructor(opts: RunnerOptions, log: GenerationLog, state: StateFile) {
    this.opts = { pollIntervalMs: 3000, jobTimeoutMs: 20 * 60_000, requestTimeoutMs: 2 * 60_000, maxAttempts: 2, maxPollErrors: 5, backoffMs: 2000, ...opts };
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
    return new Runner(opts, log, await readState(opts.dir));
  }

  /** Writes are queued: jobs run at once, and two writes through the same temp file would corrupt it. */
  private saveState(): Promise<void> {
    const write = async () => {
      const file = join(this.opts.dir, 'state.json');
      await writeFile(`${file}.tmp`, `${JSON.stringify(this.state, null, 2)}\n`);
      await rename(`${file}.tmp`, file);
    };
    const next = this.saving.then(write, write);
    this.saving = next.catch(() => undefined);
    return next;
  }

  private async park(jobKey: string, job: InFlight): Promise<void> {
    (this.state.inflight ??= {})[jobKey] = job;
    await this.saveState();
  }

  private async unpark(jobKey: string): Promise<void> {
    if (!this.state.inflight?.[jobKey]) return;
    delete this.state.inflight[jobKey];
    if (Object.keys(this.state.inflight).length === 0) delete this.state.inflight;
    await this.saveState();
  }

  /**
   * Run stages in order. A stage whose key (id, params, hashes of the outputs it needs) matches a finished one is resumed
   * without running. The first failure stops the run, is written to `state.json`, and throws `StageFailed`; run again and
   * everything before it is skipped and every job that finished is a cache hit.
   *
   * A run directory has one run at a time: the run takes `runner.lock` there (a second run, in this process or another, throws
   * `RunnerBusy` while the first lives; a lock whose process is gone is taken over), then reads the log and the state again, so
   * money another run spent since this runner was opened counts against the cap.
   */
  async run(stages: Stage[], opts: { force?: string[] } = {}): Promise<RunReport> {
    const seen = new Set<string>();
    for (const stage of stages) {
      for (const need of stage.needs ?? []) if (!seen.has(need)) throw new Error(`stage "${stage.id}" needs "${need}", which does not come before it`);
      seen.add(stage.id);
    }
    const release = await lockRunDir(join(this.opts.dir, LOCK_FILE));
    try {
      await this.log.reload();
      this.cap.resync(this.log.totalUsd);
      this.state = await readState(this.opts.dir);
      return await this.runStages(stages, opts);
    } finally {
      await release();
    }
  }

  private async runStages(stages: Stage[], opts: { force?: string[] }): Promise<RunReport> {
    const report: RunReport = { stages: [], totalUsd: this.log.totalUsd, ok: true };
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
      await this.unpark(jobKey);
      await this.log.append({ ...base, status: 'cache-hit', attempt: 0, outputs: cached, estimatedUsd: 0, costUsd: 0, durationMs: 0, at: new Date().toISOString() });
      return cached;
    }

    const files: ProviderJob['files'] = {};
    for (const [k, a] of Object.entries(inputs)) files[k] = { sha256: a.sha256, data: await this.cache.get(a.sha256), name: a.name };
    const job: ProviderJob = {
      id: req.id, kind: req.kind, model: req.model, params, seed, files,
      ...(req.prompt !== undefined ? { prompt: req.prompt } : {}),
      ...(req.outputSeconds !== undefined ? { outputSeconds: req.outputSeconds } : {}),
      ...(req.estimateUsd !== undefined ? { estimateUsd: req.estimateUsd } : {}),
    };
    const estimate = provider.estimate(job);

    for (let attempt = 1; ; attempt++) {
      // A job a crashed or failed run left in flight is asked about first, so it is not paid for twice.
      const resume = attempt === 1 ? this.state.inflight?.[jobKey] : undefined;
      const prepaid = resume?.billedUsd ?? 0;
      const due = (usd: number) => (prepaid > 0 ? roundUsd(Math.max(0, usd - prepaid)) : usd);
      const reservation = this.cap.reserve(req.id, due(estimate.usd)); // throws CostCapExceeded: nothing has been submitted
      const t0 = this.now();
      const entry = (e: Partial<LogEntry> & Pick<LogEntry, 'status' | 'costUsd'>): LogEntry => ({
        ...base, attempt, outputs: [], estimatedUsd: estimate.usd, durationMs: this.now() - t0, at: new Date().toISOString(), ...e,
      });
      let handle: JobHandle | undefined = resume?.handle;
      let parked: InFlight | undefined = resume;
      let status: JobStatus;
      let billed = 0; // what this attempt costs if it ends in the catch below
      /**
       * Closes this attempt's books the same way however it ended. What is owed (less what an earlier run already booked for the job)
       * settles the cap, counts for the stage and goes into the log; then the job's handle in state.json is kept, with the money
       * booked for it, or dropped. Returns what was owed.
       */
      const close = async (usd: number, entryStatus: LogEntry['status'], extra: Partial<LogEntry>, keepHandle: boolean): Promise<number> => {
        const owed = due(usd);
        this.cap.settle(reservation, owed);
        counts.usd += owed;
        await this.log.append(entry({ status: entryStatus, costUsd: owed, ...extra }));
        if (handle && parked) {
          if (keepHandle) await this.park(jobKey, { ...parked, billedUsd: prepaid + owed });
          else await this.unpark(jobKey);
        }
        return owed;
      };
      try {
        if (!handle) {
          handle = await this.bounded(`submit of ${req.id}`, this.opts.requestTimeoutMs, false, (o) => provider.submit(job, o));
          billed = estimate.usd; // from here the job may be running and billing, until its outcome is seen
          parked = { id: req.id, stage, attempt, handle, estimatedUsd: estimate.usd, at: new Date().toISOString() };
          await this.park(jobKey, parked);
        } else {
          billed = estimate.usd;
        }
        status = await this.waitFor(provider, handle);
        if (status.state !== 'succeeded') {
          // the job ended and says what it billed; no word about a bill is no bill
          billed = Number.isFinite(status.costUsd) && (status.costUsd as number) >= 0 ? roundUsd(status.costUsd as number) : 0;
          throw new ProviderError(status.error ?? `job ${status.state}`, { retryable: status.state === 'failed' && (status.retryable ?? false) });
        }
      } catch (err) {
        // a job nobody could cancel may still be running: its handle stays, with the money booked for it
        await close(billed, 'failed', { error: err instanceof Error ? err.message : String(err) }, err instanceof JobLost && !err.cancelled);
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
        // the job ran and was billed: record the money, do not resubmit. Paid for but not downloaded: a rerun takes the output from
        // this job once more, instead of paying for another (and a job that is looked at a second time is let go)
        await close(actual, 'failed', { error: `fetch: ${err instanceof Error ? err.message : String(err)}` }, !resume);
        throw err;
      }
      const outputs: Artifact[] = [];
      for (const f of fetched) outputs.push(await this.cache.put(f.name, f.data));
      await this.cache.record(jobKey, outputs);
      counts.paid++;
      await close(actual, 'succeeded', { outputs, ...(status.computeSec !== undefined ? { computeSec: status.computeSec } : {}) }, false);
      return outputs;
    }
  }

  /**
   * Poll until the job ends. A poll that fails is asked again (the job is already paid for; a failed poll says nothing about
   * it), up to `maxPollErrors` in a row. When the runner has to stop watching - timeout, or a provider that stops answering -
   * it cancels the job and throws `JobLost`: never a reason to submit the job again.
   */
  private async waitFor(provider: Provider, handle: JobHandle): Promise<JobStatus> {
    const deadline = this.now() + this.opts.jobTimeoutMs;
    let failures = 0;
    for (;;) {
      let status: JobStatus;
      // a poll that hangs is given up on at the request timeout, and at the job's deadline when that comes first
      const left = deadline - this.now();
      try {
        status = await this.bounded(`poll of job ${handle.id}`, Math.min(this.opts.requestTimeoutMs, left), true, (o) => provider.poll(handle, o));
        failures = 0;
      } catch (err) {
        if (err instanceof RequestTimeout && left <= this.opts.requestTimeoutMs) throw await this.lose(provider, handle, `timed out after ${this.opts.jobTimeoutMs} ms`, 'TIMEOUT');
        failures++;
        const message = err instanceof Error ? err.message : String(err);
        if (err instanceof ProviderError && err.retryable && failures < this.opts.maxPollErrors && this.now() <= deadline) {
          await this.sleep(this.opts.backoffMs * failures);
          continue;
        }
        throw await this.lose(provider, handle, `lost track of job ${handle.id}: ${message}${failures > 1 ? ` (${failures} polls in a row failed)` : ''}`, 'POLL_LOST');
      }
      if (status.state === 'succeeded' || status.state === 'failed' || status.state === 'canceled') return status;
      if (this.now() > deadline) throw await this.lose(provider, handle, `timed out after ${this.opts.jobTimeoutMs} ms`, 'TIMEOUT');
      await this.sleep(this.opts.pollIntervalMs);
    }
  }

  private async lose(provider: Provider, handle: JobHandle, message: string, code: 'TIMEOUT' | 'POLL_LOST'): Promise<JobLost> {
    let cancelled = false;
    if (provider.cancel) {
      try {
        await this.bounded(`cancel of job ${handle.id}`, this.opts.requestTimeoutMs, true, (o) => (provider.cancel as NonNullable<Provider['cancel']>)(handle, o));
        cancelled = true;
      } catch {
        /* reported below */
      }
    }
    return new JobLost(`${message}; ${cancelled ? 'the job was cancelled' : 'it could not be cancelled and may still be running and billing, so its handle stays in state.json for the next run'}`, code, cancelled);
  }

  /**
   * One provider call that cannot take for ever. After `ms` its signal is aborted and the wait ends with a `RequestTimeout`, even
   * when the provider never looks at the signal: the call that answers late is dropped, not waited for.
   */
  private async bounded<T>(what: string, ms: number, retryable: boolean, call: (opts: CallOptions) => Promise<T>): Promise<T> {
    const limit = Math.max(1, ms);
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const expired = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        reject(new RequestTimeout(what, limit, retryable));
        controller.abort();
      }, limit);
    });
    const running = (async () => call({ signal: controller.signal }))();
    running.catch(() => undefined); // answering late, after the wait was given up, is not an unhandled rejection
    try {
      return await Promise.race([running, expired]);
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * One download, with the rules of the other calls: only a failure the provider calls retryable is tried again (a plain error or
   * a refusal is not), at most `maxAttempts` tries in all, with the backoff doubling. The job is paid for already: it is never
   * submitted again for this.
   */
  private async fetchWithRetry(provider: Provider, handle: JobHandle, status: JobStatus) {
    for (let attempt = 1; ; attempt++) {
      try {
        return await this.bounded(`download of job ${handle.id}`, this.opts.requestTimeoutMs, true, (o) => provider.fetch(handle, status, o));
      } catch (err) {
        if (!(err instanceof ProviderError && err.retryable) || attempt >= this.opts.maxAttempts) throw err;
        await this.sleep(this.opts.backoffMs * 2 ** (attempt - 1));
      }
    }
  }
}
