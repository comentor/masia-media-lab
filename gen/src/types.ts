import type { Json } from './hash.ts';

/** What a job produces or consumes: a named blob, addressed by the sha256 of its bytes. */
export interface Artifact {
  name: string;
  sha256: string;
  bytes: number;
}

export type JobKind = 'image' | 'video' | 'interpolate' | 'matte';

/** A generation request as a stage writes it. Inputs are artifacts; the runner resolves their bytes. */
export interface GenRequest {
  /** Human id for the log, e.g. `a1-kling-a`. */
  id: string;
  /** Name of a provider registered with the runner (`replicate`, `local-gpu`, ...). */
  provider: string;
  kind: JobKind;
  /** Model id as the provider knows it, e.g. `kwaivgi/kling-v3-video`. */
  model: string;
  prompt?: string;
  /** Model input except files and prompt: duration, mode, resolution, plan, ... */
  params?: Record<string, Json>;
  /** File inputs by input key (`start_image`, `end_image`, `video`, ...). */
  inputs?: Record<string, Artifact>;
  /** Recorded in the log and part of the cache key. `null` for models with no seed input. */
  seed?: number | null;
  /** Length of the clip the job will produce, for per-second pricing. */
  outputSeconds?: number;
  /** Overrides the price table (a model it does not know, or a quote from the provider's page). */
  estimateUsd?: number;
}

/** What a provider adapter sees: a request with its input bytes already read from the cache. */
export interface ProviderJob {
  id: string;
  kind: JobKind;
  model: string;
  prompt?: string;
  params: Record<string, Json>;
  seed: number | null;
  /** Input bytes by input key. `name` is the artifact's name (`control.mp4`), which an adapter may read a file type from when the bytes do not say. */
  files: Record<string, { sha256: string; data: Uint8Array; name?: string }>;
  outputSeconds?: number;
  estimateUsd?: number;
}

export interface CostEstimate {
  usd: number;
  basis: string;
}

/** Opaque to the runner except for `id`; the adapter puts whatever it needs to poll and clean up. */
export interface JobHandle {
  id: string;
  [extra: string]: Json | undefined;
}

export type JobState = 'queued' | 'running' | 'succeeded' | 'failed' | 'canceled';

export interface RemoteOutput {
  name: string;
  url?: string;
}

export interface JobStatus {
  state: JobState;
  progress?: number;
  error?: string;
  /** For a failed job: may the runner try again? */
  retryable?: boolean;
  /** What the provider billed, when it can tell. Falls back to the estimate. */
  costUsd?: number;
  /** Seconds the provider spent computing (Replicate `metrics.predict_time`). */
  computeSec?: number;
  outputs?: RemoteOutput[];
}

export interface FetchedOutput {
  name: string;
  data: Uint8Array;
  mime?: string;
}

/**
 * What the runner hands every provider call besides its arguments. The runner aborts `signal` when it stops waiting for the call
 * (the request timeout, or the job's deadline for a poll): an adapter passes it on to its HTTP request so the socket is released.
 * A provider that ignores it is still not waited for any longer.
 */
export interface CallOptions {
  signal?: AbortSignal;
}

/** The one seam every generator goes through: estimate, submit, poll, fetch. */
export interface Provider {
  readonly id: string;
  estimate(job: ProviderJob): CostEstimate;
  submit(job: ProviderJob, opts?: CallOptions): Promise<JobHandle>;
  poll(handle: JobHandle, opts?: CallOptions): Promise<JobStatus>;
  fetch(handle: JobHandle, status: JobStatus, opts?: CallOptions): Promise<FetchedOutput[]>;
  cancel?(handle: JobHandle, opts?: CallOptions): Promise<void>;
}

export class ProviderError extends Error {
  retryable: boolean;
  status: number | undefined;
  code: string | undefined;
  constructor(message: string, opts: { retryable: boolean; status?: number; code?: string }) {
    super(message);
    this.name = 'ProviderError';
    this.retryable = opts.retryable;
    this.status = opts.status;
    this.code = opts.code;
  }
}

/** A cost cap would be crossed: the job was not started. */
export class CostCapExceeded extends Error {
  jobId: string;
  estimateUsd: number;
  spentUsd: number;
  capUsd: number;
  constructor(jobId: string, estimateUsd: number, spentUsd: number, capUsd: number) {
    super(`${jobId}: $${estimateUsd} would cross the cap of $${capUsd} (already $${spentUsd}) - job not started`);
    this.name = 'CostCapExceeded';
    this.jobId = jobId;
    this.estimateUsd = estimateUsd;
    this.spentUsd = spentUsd;
    this.capUsd = capUsd;
  }
}

/** A real provider was asked to run without `--live`. */
export class LiveDisabledError extends Error {
  constructor(providerId: string) {
    super(`${providerId}: live calls are off - pass --live (and set the provider's env variable) to spend money`);
    this.name = 'LiveDisabledError';
  }
}
