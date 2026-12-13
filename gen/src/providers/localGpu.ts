import type { Json } from '../hash.ts';
import {
  LiveDisabledError,
  ProviderError,
  type CallOptions,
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
 *             Every input goes up through /upload/image, which stores any file in the worker's input folder: the name it is
 *             given keeps the extension of the bytes (`<sha16>.png`, `<sha16>.mp4`), because a loader node lists its files by
 *             extension. Every image an output node saved is fetched, in order, so a clip that the graph writes as a PNG
 *             sequence comes back as one output per frame. It has been exercised against a fake worker (gen/src/providers/
 *             fake-comfy.ts) and against a live ComfyUI in several runs: on the first the uploads and graph were accepted and the job
 *             ran to success, and the client died before the frames came back; on every later one the client ran to the end
 *             and fetched all 81 frames over /view (neural/README.md, "The live runs").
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

const ascii = (b: Uint8Array, from: number, to: number): string => String.fromCharCode(...b.subarray(from, to));

/**
 * The file extension an input should be stored under on the worker: what the bytes say first (PNG, JPEG, WebP, GIF, MP4 or
 * QuickTime, WebM, WAV), then the extension of the artifact's own name, then `.png` (what every input was before there was
 * anything but pictures). The worker's loader nodes list files by extension, so a video stored as `.png` is not found.
 */
export function mediaExtension(data: Uint8Array, name?: string): string {
  if (data.length >= 4 && data[0] === 0x89 && ascii(data, 1, 4) === 'PNG') return '.png';
  if (data.length >= 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) return '.jpg';
  if (data.length >= 12 && ascii(data, 0, 4) === 'RIFF' && ascii(data, 8, 12) === 'WEBP') return '.webp';
  if (data.length >= 12 && ascii(data, 0, 4) === 'RIFF' && ascii(data, 8, 12) === 'WAVE') return '.wav';
  if (data.length >= 4 && ascii(data, 0, 4) === 'GIF8') return '.gif';
  if (data.length >= 12 && ascii(data, 4, 8) === 'ftyp') return ascii(data, 8, 12) === 'qt  ' ? '.mov' : '.mp4';
  if (data.length >= 4 && data[0] === 0x1a && data[1] === 0x45 && data[2] === 0xdf && data[3] === 0xa3) return '.webm';
  const fromName = name ? /\.([A-Za-z0-9]{2,5})$/.exec(name) : null;
  return fromName ? `.${(fromName[1] as string).toLowerCase()}` : '.png';
}

/** Compares names by their numbers where they have them: `f2.png` before `f10.png`, `out_00001_.png` before `out_00002_.png`. */
const byNumberedName = (a: string, b: string): number => a.localeCompare(b, 'en', { numeric: true });

const JOB_STATES: ReadonlySet<unknown> = new Set(['queued', 'running', 'succeeded', 'failed', 'canceled']);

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
  status?: { status_str?: string; completed?: boolean; messages?: unknown };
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

  const call = async (path: string, init?: RequestInit, signal?: AbortSignal): Promise<Response> => {
    const root = base();
    let res: Response;
    try {
      res = await doFetch(path.startsWith('http') ? path : `${root}${path}`, signal ? { ...init, signal } : init);
    } catch (err) {
      throw new ProviderError(`worker unreachable: ${err instanceof Error ? err.message : String(err)}`, { retryable: true, code: 'NETWORK' });
    }
    if (!res.ok) {
      const detail = (await res.text().catch(() => '')).slice(0, 300);
      throw new ProviderError(`worker ${res.status}: ${detail}`, { retryable: res.status === 429 || res.status === 503 || res.status >= 500, status: res.status });
    }
    return res;
  };

  /** The answer's body as JSON; one that is not JSON (a proxy's page on a 200) is `BAD_RESPONSE`, retryable unless a retry could start a second job. */
  const readJson = async <T>(res: Response, what: string, retryable: boolean): Promise<T> => {
    let text: string;
    try {
      text = await res.text();
    } catch (err) {
      throw new ProviderError(`worker unreachable: ${err instanceof Error ? err.message : String(err)}`, { retryable: true, code: 'NETWORK' });
    }
    try {
      return JSON.parse(text) as T;
    } catch {
      throw new ProviderError(`worker: the answer to ${what} is not JSON (${JSON.stringify(text.slice(0, 80))})`, { retryable, code: 'BAD_RESPONSE' });
    }
  };

  const blob = (data: Uint8Array) => new Blob([new Uint8Array(data)]);

  async function submitJobs(job: ProviderJob, signal?: AbortSignal): Promise<JobHandle> {
    const form = new FormData();
    form.append('job', JSON.stringify({ task: job.model, kind: job.kind, prompt: job.prompt ?? null, params: job.params, seed: job.seed }));
    for (const [key, file] of Object.entries(job.files)) form.append(key, blob(file.data), file.sha256);
    const created = await readJson<{ id?: unknown } | null>(await call('/jobs', { method: 'POST', body: form }, signal), 'creating the job', false);
    if (typeof created?.id !== 'string' || created.id === '') throw new ProviderError('worker: the job was created but the answer has no id', { retryable: false, code: 'BAD_RESPONSE' });
    return { id: created.id };
  }

  async function submitComfy(job: ProviderJob, signal?: AbortSignal): Promise<JobHandle> {
    const values: Record<string, Json> = { prompt: job.prompt ?? '', seed: job.seed ?? 0 };
    for (const [key, file] of Object.entries(job.files)) {
      const form = new FormData();
      form.append('image', blob(file.data), `${file.sha256.slice(0, 16)}${mediaExtension(file.data, file.name)}`);
      form.append('overwrite', 'true');
      const up = await readJson<{ name?: string; subfolder?: string } | null>(await call('/upload/image', { method: 'POST', body: form }, signal), 'an image upload', false);
      if (typeof up?.name !== 'string') throw new ProviderError('worker: the image upload answered without a name', { retryable: false, code: 'BAD_RESPONSE' });
      values[key] = up.subfolder ? `${up.subfolder}/${up.name}` : up.name;
    }
    const template = job.params['workflow'];
    if (template === undefined) throw new ProviderError('comfy jobs need params.workflow (a graph with {{placeholders}})', { retryable: false });
    const workflow = fillWorkflow(template, { ...values, ...Object.fromEntries(Object.entries(job.params).filter(([k]) => k !== 'workflow')) });
    const res = await call('/prompt', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prompt: workflow }) }, signal);
    const created = await readJson<{ prompt_id?: unknown } | null>(res, 'queueing the prompt', false);
    if (typeof created?.prompt_id !== 'string' || created.prompt_id === '') throw new ProviderError('worker: the prompt was queued but the answer has no prompt_id', { retryable: false, code: 'BAD_RESPONSE' });
    return { id: created.prompt_id };
  }

  async function pollJobs(handle: JobHandle, signal?: AbortSignal): Promise<JobStatus> {
    const s = await readJson<JobsStatus | null>(await call(`/jobs/${handle.id}`, undefined, signal), `polling ${handle.id}`, true);
    // an answer with no state the runner knows is not "still running": it is one to ask again about
    if (!s || typeof s !== 'object' || !JOB_STATES.has(s.state)) {
      throw new ProviderError(`worker: the answer to polling ${handle.id} has no known state (${JSON.stringify(String((s as { state?: unknown } | null)?.state))})`, { retryable: true, code: 'BAD_RESPONSE' });
    }
    return {
      state: s.state,
      ...(s.progress !== undefined ? { progress: s.progress } : {}),
      ...(s.error !== undefined ? { error: s.error } : {}),
      ...(s.retryable !== undefined ? { retryable: s.retryable } : {}),
      ...(s.computeSec !== undefined ? { computeSec: s.computeSec } : {}),
      ...(Array.isArray(s.outputs) ? { outputs: s.outputs.map((o) => ({ name: o.name, url: o.url })) } : {}),
    };
  }

  async function pollComfy(handle: JobHandle, signal?: AbortSignal): Promise<JobStatus> {
    const hist = await readJson<Record<string, ComfyHistoryEntry> | null>(await call(`/history/${handle.id}`, undefined, signal), `polling ${handle.id}`, true);
    if (!hist || typeof hist !== 'object' || Array.isArray(hist)) throw new ProviderError(`worker: the answer to polling ${handle.id} is not a history`, { retryable: true, code: 'BAD_RESPONSE' });
    const entry = hist[handle.id];
    if (!entry) return { state: 'running' }; // not in history yet: queued or executing
    if (entry.status?.status_str === 'error') {
      // an interrupt (our own cancel, or someone at the worker's console) is an end, not a fault in the graph
      const interrupted = JSON.stringify(entry.status.messages ?? '').includes('execution_interrupted');
      return { state: interrupted ? 'canceled' : 'failed', error: JSON.stringify(entry.status.messages ?? entry.status).slice(0, 300), retryable: false };
    }
    const files: { name: string; url: string }[] = [];
    for (const [node, out] of Object.entries(entry.outputs ?? {})) {
      // one output node may save a whole sequence (a SaveImage over 81 frames): all of it, in file order
      // A loader's preview of what we uploaded (newer ComfyUI lists it among the outputs, with type "input") echoes an input, not a
      // result: fetching it as one would fail the run after the model is done.
      const saved = [...(out.images ?? []), ...(out.gifs ?? []), ...(out.videos ?? [])]
        .filter((f) => f.type !== 'input')
        .sort((a, b) => byNumberedName(a.filename, b.filename));
      for (const f of saved) {
        const q = new URLSearchParams({ filename: f.filename, subfolder: f.subfolder ?? '', type: f.type ?? 'output' });
        files.push({ name: `${node}-${f.filename}`, url: `/view?${q.toString()}` });
      }
    }
    if (files.length === 0) {
      // A history entry that says it is done and holds nothing will never hold anything: waiting on it until the job's deadline
      // would only hide a graph with no output node. One that does not say so yet is still being written.
      if (entry.status?.completed === true || entry.status?.status_str === 'success') return { state: 'failed', error: 'the workflow finished and saved no output', retryable: false };
      return { state: 'running' };
    }
    return { state: 'succeeded', outputs: files };
  }

  return {
    id: 'local-gpu',

    estimate(job: ProviderJob): CostEstimate {
      return { usd: job.estimateUsd ?? 0, basis: 'local GPU: no cash cost' };
    },

    submit: async (job, opts) => {
      base(); // refuse before building the request when live is off
      return dialect === 'comfy' ? submitComfy(job, opts?.signal) : submitJobs(job, opts?.signal);
    },

    poll: (handle, opts) => (dialect === 'comfy' ? pollComfy(handle, opts?.signal) : pollJobs(handle, opts?.signal)),

    async fetch(_handle: JobHandle, status: JobStatus, opts?: CallOptions): Promise<FetchedOutput[]> {
      const out: FetchedOutput[] = [];
      for (const o of status.outputs ?? []) {
        if (!o.url) continue;
        const res = await call(o.url, undefined, opts?.signal);
        const mime = res.headers.get('content-type') ?? undefined;
        let data: Uint8Array;
        try {
          data = new Uint8Array(await res.arrayBuffer());
        } catch (err) {
          throw new ProviderError(`worker unreachable: ${err instanceof Error ? err.message : String(err)}`, { retryable: true, code: 'NETWORK' });
        }
        out.push({ name: o.name, data, ...(mime ? { mime } : {}) });
      }
      if (out.length === 0) throw new ProviderError('the worker reported success with no output', { retryable: false });
      return out;
    },

    async cancel(handle: JobHandle, opts?: CallOptions): Promise<void> {
      if (dialect === 'comfy') {
        // leaving the poll loop does not free the card: interrupt what runs, then clear what waits
        await call('/interrupt', { method: 'POST' }, opts?.signal);
        await call('/queue', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ clear: true }) }, opts?.signal);
        return;
      }
      await call(`/jobs/${handle.id}/cancel`, { method: 'POST' }, opts?.signal);
    },
  };
}
