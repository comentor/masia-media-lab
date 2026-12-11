import { estimateFromTable } from '../prices.ts';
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

export interface ReplicateOptions {
  /** Nothing is sent unless this is true. The CLI sets it from `--live`. */
  live: boolean;
  /** Defaults to env REPLICATE_API_TOKEN (read only when `live`). */
  token?: string;
  baseUrl?: string;
  /** Injected in tests; defaults to global fetch. */
  fetch?: typeof fetch;
}

type PredictionStatus = 'starting' | 'processing' | 'succeeded' | 'failed' | 'canceled';

interface Prediction {
  id: string;
  status: PredictionStatus;
  output?: unknown;
  error?: string | null;
  metrics?: { predict_time?: number };
}

const MODERATION = /nsfw|sensitive|flagged|safety|moderation/i;

/** Output field of a prediction: a URL, a list of URLs (take the last), or an object holding one. */
export function outputUrls(output: unknown): string[] {
  if (typeof output === 'string') return [output];
  if (Array.isArray(output)) return output.filter((o): o is string => typeof o === 'string');
  if (output && typeof output === 'object') {
    const o = output as Record<string, unknown>;
    const first = o['output'] ?? o['video'] ?? o['image'] ?? Object.values(o)[0];
    return typeof first === 'string' ? [first] : [];
  }
  return [];
}

/**
 * Replicate over plain HTTP: file inputs go to the Files API (private, short-lived, deleted when the prediction ends),
 * `POST /models/{owner}/{name}/predictions` creates the job (official models) or `POST /predictions` with a version,
 * `GET /predictions/{id}` polls, the output URL is fetched. 402 (no credit) and 4xx are not retryable; 429 and 5xx are.
 */
export function createReplicateProvider(opts: ReplicateOptions): Provider {
  const baseUrl = opts.baseUrl ?? 'https://api.replicate.com/v1';
  const doFetch = opts.fetch ?? fetch;

  const token = (): string => {
    if (!opts.live) throw new LiveDisabledError('replicate');
    const t = opts.token ?? process.env['REPLICATE_API_TOKEN'];
    if (!t) throw new ProviderError('REPLICATE_API_TOKEN is not set', { retryable: false, code: 'NO_TOKEN' });
    return t;
  };

  const call = async (path: string, init: RequestInit = {}): Promise<Response> => {
    const headers = { Authorization: `Bearer ${token()}`, ...(init.headers as Record<string, string> | undefined) };
    let res: Response;
    try {
      res = await doFetch(path.startsWith('http') ? path : `${baseUrl}${path}`, { ...init, headers });
    } catch (err) {
      throw new ProviderError(`network: ${err instanceof Error ? err.message : String(err)}`, { retryable: true, code: 'NETWORK' });
    }
    if (!res.ok) {
      const detail = (await res.text().catch(() => '')).slice(0, 300);
      throw new ProviderError(`replicate ${res.status}: ${detail}`, { retryable: res.status === 429 || res.status >= 500, status: res.status, code: res.status === 402 ? 'NO_CREDIT' : undefined });
    }
    return res;
  };

  return {
    id: 'replicate',

    estimate(job: ProviderJob): CostEstimate {
      return estimateFromTable(job);
    },

    async submit(job: ProviderJob): Promise<JobHandle> {
      token(); // refuse before touching anything when live is off
      const input: Record<string, unknown> = { ...job.params };
      if (job.prompt !== undefined) input['prompt'] = job.prompt;
      if (job.seed !== null && job.params['seed'] === undefined) input['seed'] = job.seed;
      const fileIds: string[] = [];
      for (const [key, file] of Object.entries(job.files)) {
        const form = new FormData();
        form.append('content', new Blob([new Uint8Array(file.data)]), `${key}-${file.sha256.slice(0, 8)}`);
        const up = (await (await call('/files', { method: 'POST', body: form })).json()) as { id: string; urls: { get: string } };
        fileIds.push(up.id);
        input[key] = up.urls.get;
      }
      const version = typeof job.params['version'] === 'string' ? job.params['version'] : undefined;
      if (version) delete input['version'];
      const res = await call(version ? '/predictions' : `/models/${job.model}/predictions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(version ? { version, input } : { input }),
      });
      const created = (await res.json()) as Prediction;
      return { id: created.id, fileIds };
    },

    async poll(handle: JobHandle): Promise<JobStatus> {
      const p = (await (await call(`/predictions/${handle.id}`)).json()) as Prediction;
      if (p.status === 'starting') return { state: 'queued' };
      if (p.status === 'processing') return { state: 'running' };
      if (p.status === 'canceled') return { state: 'canceled' };
      if (p.status === 'failed') {
        const error = String(p.error ?? 'prediction failed').slice(0, 300);
        return { state: 'failed', error, retryable: !MODERATION.test(error) };
      }
      const computeSec = p.metrics?.predict_time;
      return { state: 'succeeded', ...(computeSec !== undefined ? { computeSec } : {}), outputs: outputUrls(p.output).map((url, i) => ({ name: `output-${i}`, url })) };
    },

    async fetch(handle: JobHandle, status: JobStatus): Promise<FetchedOutput[]> {
      try {
        const out: FetchedOutput[] = [];
        for (const o of status.outputs ?? []) {
          if (!o.url) continue;
          // the output lives on a delivery host: no Authorization header goes there
          let res: Response;
          try {
            res = await doFetch(o.url);
          } catch (err) {
            throw new ProviderError(`network: ${err instanceof Error ? err.message : String(err)}`, { retryable: true, code: 'NETWORK' });
          }
          if (!res.ok) throw new ProviderError(`output download ${res.status}`, { retryable: res.status >= 500, status: res.status });
          const mime = res.headers.get('content-type') ?? undefined;
          out.push({ name: o.name, data: new Uint8Array(await res.arrayBuffer()), ...(mime ? { mime } : {}) });
        }
        if (out.length === 0) throw new ProviderError('the prediction succeeded with no output file', { retryable: false });
        return out;
      } finally {
        const ids = Array.isArray(handle['fileIds']) ? (handle['fileIds'] as string[]) : [];
        await Promise.all(ids.map((id) => call(`/files/${id}`, { method: 'DELETE' }).catch(() => undefined)));
      }
    },

    async cancel(handle: JobHandle): Promise<void> {
      await call(`/predictions/${handle.id}/cancel`, { method: 'POST' });
    },
  };
}
