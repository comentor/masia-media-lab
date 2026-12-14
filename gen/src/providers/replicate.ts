import { estimateFromTable } from '../prices.ts';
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

export interface ReplicateOptions {
  /** Nothing is sent unless this is true. The CLI sets it from `--live`. */
  live: boolean;
  /** Defaults to env REPLICATE_API_TOKEN (read only when `live`); the CLI passes the saved one when the environment has none. */
  token?: string;
  baseUrl?: string;
  /** Injected in tests; defaults to global fetch. */
  fetch?: typeof fetch;
}

/** `aborted` is the API's word for a prediction that was terminated before it started running. */
type PredictionStatus = 'starting' | 'processing' | 'succeeded' | 'failed' | 'canceled' | 'aborted';

interface Prediction {
  id: string;
  status: PredictionStatus;
  output?: unknown;
  error?: string | null;
  metrics?: { predict_time?: number };
}

const KNOWN_STATUS: ReadonlySet<string> = new Set<PredictionStatus>(['starting', 'processing', 'succeeded', 'failed', 'canceled', 'aborted']);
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
    if (!t) throw new ProviderError("REPLICATE_API_TOKEN is not set: set it in the environment, or save it in the editor's Keys panel (keys/README.md)", { retryable: false, code: 'NO_TOKEN' });
    return t;
  };

  const call = async (path: string, init: RequestInit = {}, signal?: AbortSignal): Promise<Response> => {
    const headers = { Authorization: `Bearer ${token()}`, ...(init.headers as Record<string, string> | undefined) };
    let res: Response;
    try {
      res = await doFetch(path.startsWith('http') ? path : `${baseUrl}${path}`, { ...init, headers, ...(signal ? { signal } : {}) });
    } catch (err) {
      throw new ProviderError(`network: ${err instanceof Error ? err.message : String(err)}`, { retryable: true, code: 'NETWORK' });
    }
    if (!res.ok) {
      const detail = (await res.text().catch(() => '')).slice(0, 300);
      throw new ProviderError(`replicate ${res.status}: ${detail}`, { retryable: res.status === 429 || res.status >= 500, status: res.status, code: res.status === 402 ? 'NO_CREDIT' : undefined });
    }
    return res;
  };

  /**
   * The answer's body as JSON. A body that is cut off by the request's own abort is a network failure; one that is not JSON (a
   * gateway's page on a 200) is `BAD_RESPONSE`, retryable unless a retry could start a second job.
   */
  const readJson = async <T>(res: Response, what: string, retryable: boolean): Promise<T> => {
    let text: string;
    try {
      text = await res.text();
    } catch (err) {
      throw new ProviderError(`network: ${err instanceof Error ? err.message : String(err)}`, { retryable: true, code: 'NETWORK' });
    }
    try {
      return JSON.parse(text) as T;
    } catch {
      throw new ProviderError(`replicate: the answer to ${what} is not JSON (${JSON.stringify(text.slice(0, 80))})`, { retryable, code: 'BAD_RESPONSE' });
    }
  };

  return {
    id: 'replicate',

    estimate(job: ProviderJob): CostEstimate {
      return estimateFromTable(job);
    },

    async submit(job: ProviderJob, opts?: CallOptions): Promise<JobHandle> {
      token(); // refuse before touching anything when live is off
      const input: Record<string, unknown> = { ...job.params };
      if (job.prompt !== undefined) input['prompt'] = job.prompt;
      if (job.seed !== null && job.params['seed'] === undefined) input['seed'] = job.seed;
      const fileIds: string[] = [];
      for (const [key, file] of Object.entries(job.files)) {
        const form = new FormData();
        form.append('content', new Blob([new Uint8Array(file.data)]), `${key}-${file.sha256.slice(0, 8)}`);
        const up = await readJson<{ id?: string; urls?: { get?: string } }>(await call('/files', { method: 'POST', body: form }, opts?.signal), 'a file upload', false);
        if (typeof up?.id !== 'string' || typeof up.urls?.get !== 'string') throw new ProviderError('replicate: the file upload answered without an id and a url', { retryable: false, code: 'BAD_RESPONSE' });
        fileIds.push(up.id);
        input[key] = up.urls.get;
      }
      const version = typeof job.params['version'] === 'string' ? job.params['version'] : undefined;
      if (version) delete input['version'];
      const res = await call(version ? '/predictions' : `/models/${job.model}/predictions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(version ? { version, input } : { input }),
      }, opts?.signal);
      // the job exists now, so a body that cannot be read is no reason to create another
      const created = await readJson<Partial<Prediction>>(res, 'creating the prediction', false);
      if (typeof created?.id !== 'string' || created.id === '') throw new ProviderError('replicate: the prediction was created but the answer has no id', { retryable: false, code: 'BAD_RESPONSE' });
      return { id: created.id, fileIds };
    },

    async poll(handle: JobHandle, opts?: CallOptions): Promise<JobStatus> {
      const p = await readJson<Prediction | null>(await call(`/predictions/${handle.id}`, {}, opts?.signal), `polling ${handle.id}`, true);
      // a body that is not a prediction is not "succeeded": it is an answer to ask again about
      if (!p || typeof p !== 'object' || !KNOWN_STATUS.has(p.status)) {
        throw new ProviderError(`replicate: the answer to polling ${handle.id} has no known status (${JSON.stringify(String((p as { status?: unknown } | null)?.status))})`, { retryable: true, code: 'BAD_RESPONSE' });
      }
      if (p.status === 'starting') return { state: 'queued' };
      if (p.status === 'processing') return { state: 'running' };
      if (p.status === 'canceled') return { state: 'canceled' };
      if (p.status === 'aborted') return { state: 'canceled', error: 'the prediction was aborted before it started running' };
      if (p.status === 'failed') {
        const error = String(p.error ?? 'prediction failed').slice(0, 300);
        return { state: 'failed', error, retryable: !MODERATION.test(error) };
      }
      const computeSec = p.metrics?.predict_time;
      return { state: 'succeeded', ...(computeSec !== undefined ? { computeSec } : {}), outputs: outputUrls(p.output).map((url, i) => ({ name: `output-${i}`, url })) };
    },

    async fetch(handle: JobHandle, status: JobStatus, opts?: CallOptions): Promise<FetchedOutput[]> {
      try {
        const out: FetchedOutput[] = [];
        for (const o of status.outputs ?? []) {
          if (!o.url) continue;
          // the output lives on a delivery host: no Authorization header goes there
          let res: Response;
          try {
            res = await doFetch(o.url, opts?.signal ? { signal: opts.signal } : undefined);
          } catch (err) {
            throw new ProviderError(`network: ${err instanceof Error ? err.message : String(err)}`, { retryable: true, code: 'NETWORK' });
          }
          if (!res.ok) throw new ProviderError(`output download ${res.status}`, { retryable: res.status >= 500, status: res.status });
          const mime = res.headers.get('content-type') ?? undefined;
          let data: Uint8Array;
          try {
            data = new Uint8Array(await res.arrayBuffer());
          } catch (err) {
            throw new ProviderError(`network: ${err instanceof Error ? err.message : String(err)}`, { retryable: true, code: 'NETWORK' });
          }
          out.push({ name: o.name, data, ...(mime ? { mime } : {}) });
        }
        if (out.length === 0) throw new ProviderError('the prediction succeeded with no output file', { retryable: false });
        return out;
      } finally {
        const ids = Array.isArray(handle['fileIds']) ? (handle['fileIds'] as string[]) : [];
        // clean-up of the uploads is not bounded by the download's signal: a download that was given up on still deletes its files
        await Promise.all(ids.map((id) => call(`/files/${id}`, { method: 'DELETE' }).catch(() => undefined)));
      }
    },

    async cancel(handle: JobHandle, opts?: CallOptions): Promise<void> {
      await call(`/predictions/${handle.id}/cancel`, { method: 'POST' }, opts?.signal);
    },
  };
}
