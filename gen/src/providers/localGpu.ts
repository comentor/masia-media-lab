import type { Json } from '../hash.ts';
import {
  LiveDisabledError,
  ProviderError,
  type CostEstimate,
  type FetchedOutput,
  type JobHandle,
  type JobStatus,
  type Provider,
  type ProviderJob,
} from '../types.ts';

/**
 * Two ways to talk to a GPU worker on the local network:
 *
 *   `jobs`  - a small contract any worker can implement (a RIFE interpolation service, a script behind a web server):
 *             POST /jobs (multipart: `job` JSON + one file part per input) -> { id }
 *             GET  /jobs/:id -> { state, progress?, error?, retryable?, computeSec?, outputs?: [{ name, url }] }
 *             POST /jobs/:id/cancel
 *   `comfy` - a ComfyUI-style queue: POST /upload/image, POST /prompt -> { prompt_id }, GET /history/:id, GET /view,
 *             cancel = POST /interrupt + clear the queue (leaving the poll loop does not free the card).
 *
 * The worker's address comes from env LOCAL_GPU_URL and is read only when `live` is set. There is no price: the card is ours.
 */
export interface LocalGpuOptions {
  live: boolean;
  dialect?: 'jobs' | 'comfy';
  /** Defaults to env LOCAL_GPU_URL. */
  url?: string;
  fetch?: typeof fetch;
}

/** Replace `"{{name}}"` leaves of a workflow graph with values, keeping their JSON type (a seed stays a number). */
export function fillWorkflow(workflow: Json, values: Record<string, Json>): Json {
  if (typeof workflow === 'string') {
    const m = /^\{\{(\w+)\}\}$/.exec(workflow);
    if (m) {
      const key = m[1] as string;
      if (!(key in values)) throw new Error(`workflow placeholder {{${key}}} has no value`);
      return values[key] as Json;
    }
    return workflow;
  }
  if (Array.isArray(workflow)) return workflow.map((v) => fillWorkflow(v, values));
  if (workflow && typeof workflow === 'object') {
    return Object.fromEntries(Object.entries(workflow).map(([k, v]) => [k, fillWorkflow(v as Json, values)]));
  }
  return workflow;
}

interface JobsStatus {
  state: JobStatus['state'];
  progress?: number;
  error?: string;
  retryable?: boolean;
  computeSec?: number;
  outputs?: { name: string; url: string }[];
}

interface ComfyFile {
  filename: string;
  subfolder?: string;
  type?: string;
}

interface ComfyHistoryEntry {
  status?: { status_str?: string; messages?: unknown };
  outputs?: Record<string, { images?: ComfyFile[]; gifs?: ComfyFile[]; videos?: ComfyFile[] }>;
}

export function createLocalGpuProvider(opts: LocalGpuOptions): Provider {
  const dialect = opts.dialect ?? 'jobs';
  const doFetch = opts.fetch ?? fetch;

  const base = (): string => {
    if (!opts.live) throw new LiveDisabledError('local-gpu');
    const url = opts.url ?? process.env['LOCAL_GPU_URL'];
    if (!url) throw new ProviderError('LOCAL_GPU_URL is not set', { retryable: false, code: 'NO_URL' });
    return url.replace(/\/+$/, '');
  };

  const call = async (path: string, init?: RequestInit): Promise<Response> => {
    const root = base();
    let res: Response;
    try {
      res = await doFetch(path.startsWith('http') ? path : `${root}${path}`, init);
    } catch (err) {
      throw new ProviderError(`worker unreachable: ${err instanceof Error ? err.message : String(err)}`, { retryable: true, code: 'NETWORK' });
    }
    if (!res.ok) {
      const detail = (await res.text().catch(() => '')).slice(0, 300);
      throw new ProviderError(`worker ${res.status}: ${detail}`, { retryable: res.status === 429 || res.status === 503 || res.status >= 500, status: res.status });
    }
    return res;
  };

  const blob = (data: Uint8Array) => new Blob([new Uint8Array(data)]);

  async function submitJobs(job: ProviderJob): Promise<JobHandle> {
    const form = new FormData();
    form.append('job', JSON.stringify({ task: job.model, kind: job.kind, prompt: job.prompt ?? null, params: job.params, seed: job.seed }));
    for (const [key, file] of Object.entries(job.files)) form.append(key, blob(file.data), file.sha256);
    const created = (await (await call('/jobs', { method: 'POST', body: form })).json()) as { id: string };
    return { id: created.id };
  }

  async function submitComfy(job: ProviderJob): Promise<JobHandle> {
    const values: Record<string, Json> = { prompt: job.prompt ?? '', seed: job.seed ?? 0 };
    for (const [key, file] of Object.entries(job.files)) {
      const form = new FormData();
      form.append('image', blob(file.data), `${file.sha256.slice(0, 16)}.png`);
      form.append('overwrite', 'true');
      const up = (await (await call('/upload/image', { method: 'POST', body: form })).json()) as { name: string; subfolder?: string };
      values[key] = up.subfolder ? `${up.subfolder}/${up.name}` : up.name;
    }
    const template = job.params['workflow'];
    if (template === undefined) throw new ProviderError('comfy jobs need params.workflow (a graph with {{placeholders}})', { retryable: false });
    const workflow = fillWorkflow(template, { ...values, ...Object.fromEntries(Object.entries(job.params).filter(([k]) => k !== 'workflow')) });
    const res = await call('/prompt', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prompt: workflow }) });
    const created = (await res.json()) as { prompt_id: string };
    return { id: created.prompt_id };
  }

  async function pollJobs(handle: JobHandle): Promise<JobStatus> {
    const s = (await (await call(`/jobs/${handle.id}`)).json()) as JobsStatus;
    return {
      state: s.state,
      ...(s.progress !== undefined ? { progress: s.progress } : {}),
      ...(s.error !== undefined ? { error: s.error } : {}),
      ...(s.retryable !== undefined ? { retryable: s.retryable } : {}),
      ...(s.computeSec !== undefined ? { computeSec: s.computeSec } : {}),
      ...(s.outputs ? { outputs: s.outputs.map((o) => ({ name: o.name, url: o.url })) } : {}),
    };
  }

  async function pollComfy(handle: JobHandle): Promise<JobStatus> {
    const hist = (await (await call(`/history/${handle.id}`)).json()) as Record<string, ComfyHistoryEntry>;
    const entry = hist[handle.id];
    if (!entry) return { state: 'running' }; // not in history yet: queued or executing
    if (entry.status?.status_str === 'error') return { state: 'failed', error: JSON.stringify(entry.status.messages ?? entry.status).slice(0, 300), retryable: false };
    const files: { name: string; url: string }[] = [];
    for (const [node, out] of Object.entries(entry.outputs ?? {})) {
      for (const f of [...(out.images ?? []), ...(out.gifs ?? []), ...(out.videos ?? [])]) {
        const q = new URLSearchParams({ filename: f.filename, subfolder: f.subfolder ?? '', type: f.type ?? 'output' });
        files.push({ name: `${node}-${f.filename}`, url: `/view?${q.toString()}` });
      }
    }
    if (files.length === 0) return { state: 'running' }; // finished but outputs not written yet
    return { state: 'succeeded', outputs: files };
  }

  return {
    id: 'local-gpu',

    estimate(job: ProviderJob): CostEstimate {
      return { usd: job.estimateUsd ?? 0, basis: 'local GPU: no cash cost' };
    },

    submit: async (job) => {
      base(); // refuse before building the request when live is off
      return dialect === 'comfy' ? submitComfy(job) : submitJobs(job);
    },

    poll: (handle) => (dialect === 'comfy' ? pollComfy(handle) : pollJobs(handle)),

    async fetch(_handle: JobHandle, status: JobStatus): Promise<FetchedOutput[]> {
      const out: FetchedOutput[] = [];
      for (const o of status.outputs ?? []) {
        if (!o.url) continue;
        const res = await call(o.url);
        const mime = res.headers.get('content-type') ?? undefined;
        out.push({ name: o.name, data: new Uint8Array(await res.arrayBuffer()), ...(mime ? { mime } : {}) });
      }
      if (out.length === 0) throw new ProviderError('the worker reported success with no output', { retryable: false });
      return out;
    },

    async cancel(handle: JobHandle): Promise<void> {
      if (dialect === 'comfy') {
        // leaving the poll loop does not free the card: interrupt what runs, then clear what waits
        await call('/interrupt', { method: 'POST' });
        await call('/queue', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ clear: true }) });
        return;
      }
      await call(`/jobs/${handle.id}/cancel`, { method: 'POST' });
    },
  };
}
