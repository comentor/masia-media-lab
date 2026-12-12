import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createLocalGpuProvider } from '../src/providers/localGpu.ts';
import { createReplicateProvider } from '../src/providers/replicate.ts';
import { Runner, StageFailed, type RunnerOptions, type Stage } from '../src/runner.ts';
import { ProviderError, type Artifact, type CallOptions, type CostEstimate, type FetchedOutput, type JobHandle, type JobStatus, type Provider, type ProviderJob } from '../src/types.ts';
import { cleanupTmp, clipStage, noSleep, tmp, videoRequest } from './helpers.ts';

cleanupTmp();

/** The longest any of these may take. They need well under a second; the margin is for a machine that is busy with something else, and a run that is never given up on still shows as this timeout. */
const QUICK = 20_000;

type Kind = 'submit' | 'poll' | 'fetch' | 'cancel';

/**
 * A provider whose calls can hang. `hang[kind]` is how many calls of that kind never answer (the next ones do); a hung call ends
 * when its signal is aborted, unless `listens` is false: then it never ends, as with an adapter that does not look at the signal.
 */
class Hangs implements Provider {
  readonly id = 'fake';
  listens = true;
  hang: Record<Kind, number> = { submit: 0, poll: 0, fetch: 0, cancel: 0 };
  calls: Record<Kind, number> = { submit: 0, poll: 0, fetch: 0, cancel: 0 };
  signals: Record<Kind, Array<AbortSignal | undefined>> = { submit: [], poll: [], fetch: [], cancel: [] };

  estimate(_job: ProviderJob): CostEstimate {
    return { usd: 1, basis: 'test' };
  }

  private async gate(kind: Kind, opts: CallOptions | undefined): Promise<void> {
    this.calls[kind] += 1;
    this.signals[kind].push(opts?.signal);
    if (this.hang[kind] <= 0) return;
    this.hang[kind] -= 1;
    await new Promise<void>((_resolve, reject) => {
      if (this.listens) opts?.signal?.addEventListener('abort', () => reject(new Error(`${kind} aborted`)));
    });
  }

  async submit(_job: ProviderJob, opts?: CallOptions): Promise<JobHandle> {
    await this.gate('submit', opts);
    return { id: `job-${this.calls.submit}` };
  }
  async poll(_handle: JobHandle, opts?: CallOptions): Promise<JobStatus> {
    await this.gate('poll', opts);
    return { state: 'succeeded', costUsd: 1, outputs: [{ name: 'out' }] };
  }
  async fetch(handle: JobHandle, _status: JobStatus, opts?: CallOptions): Promise<FetchedOutput[]> {
    await this.gate('fetch', opts);
    return [{ name: 'clip.bin', data: new TextEncoder().encode(`clip of ${handle.id}`) }];
  }
  async cancel(_handle: JobHandle, opts?: CallOptions): Promise<void> {
    await this.gate('cancel', opts);
  }
}

const open = (dir: string, provider: Provider, extra: Partial<RunnerOptions> = {}) =>
  Runner.open({ dir, providers: { fake: provider }, capUsd: 10, sleep: noSleep, pollIntervalMs: 0, backoffMs: 0, maxAttempts: 1, ...extra });

const failure = async (p: Promise<unknown>): Promise<StageFailed> => {
  try {
    await p;
  } catch (err) {
    expect(err).toBeInstanceOf(StageFailed);
    return err as StageFailed;
  }
  throw new Error('expected the run to fail');
};
const readState = async (dir: string) => JSON.parse(await readFile(join(dir, 'state.json'), 'utf8')) as { inflight?: Record<string, unknown> };

describe('a request to a provider that never answers', () => {
  it('ends a hung poll at the job timeout, aborts its signal and cancels the job (a provider that listens)', async () => {
    const provider = new Hangs();
    provider.hang.poll = 99;
    const runner = await open(await tmp(), provider, { jobTimeoutMs: 150, requestTimeoutMs: 60_000 });
    const err = await failure(runner.run([clipStage('a')]));
    expect(err.message).toContain('timed out after 150 ms');
    expect(provider.signals.poll[0]?.aborted).toBe(true);
    expect(provider.calls.cancel).toBe(1);
    expect(runner.log.totalUsd).toBe(1); // nobody saw how it ended: the estimate
    expect(runner.cap.inFlightUsd).toBe(0);
  }, QUICK);

  it('stops waiting for a provider that ignores the signal, too', async () => {
    const provider = new Hangs();
    provider.listens = false;
    provider.hang.poll = 99;
    const runner = await open(await tmp(), provider, { jobTimeoutMs: 150, requestTimeoutMs: 60_000 });
    const err = await failure(runner.run([clipStage('a')]));
    expect(err.message).toContain('timed out after 150 ms');
    expect(provider.calls.cancel).toBe(1);
  }, QUICK);

  it('asks again after a poll that hung for the request timeout, and does not submit the job a second time', async () => {
    const provider = new Hangs();
    provider.hang.poll = 1;
    const runner = await open(await tmp(), provider, { jobTimeoutMs: 60_000, requestTimeoutMs: 60 });
    await runner.run([clipStage('a')]);
    expect(provider.calls.poll).toBe(2);
    expect(provider.calls.submit).toBe(1);
    expect(provider.signals.poll[0]?.aborted).toBe(true);
    expect(provider.signals.poll[1]?.aborted).toBe(false); // the signal of a call that answered is left alone
    expect(runner.log.totalUsd).toBe(1);
  }, QUICK);

  it('loses the job when every poll hangs for the request timeout, in as many tries as maxPollErrors', async () => {
    const provider = new Hangs();
    provider.hang.poll = 99;
    const runner = await open(await tmp(), provider, { jobTimeoutMs: 60_000, requestTimeoutMs: 30, maxPollErrors: 3 });
    const err = await failure(runner.run([clipStage('a')]));
    expect(err.message).toContain('lost track of job job-1');
    expect(err.message).toContain('3 polls in a row failed');
    expect(provider.calls.poll).toBe(3);
    expect(provider.calls.cancel).toBe(1);
  }, QUICK);

  it('ends a hung submit at the request timeout and does not submit again (the job may exist)', async () => {
    const provider = new Hangs();
    provider.hang.submit = 99;
    const dir = await tmp();
    const runner = await open(dir, provider, { requestTimeoutMs: 60, maxAttempts: 3 });
    const err = await failure(runner.run([clipStage('a')]));
    expect(err.cause).toMatchObject({ code: 'REQUEST_TIMEOUT', retryable: false });
    expect(err.message).toContain('may have started a job this run cannot see');
    expect(provider.calls.submit).toBe(1);
    expect(provider.signals.submit[0]?.aborted).toBe(true);
    expect((await readState(dir)).inflight).toBeUndefined();
    expect(runner.cap.inFlightUsd).toBe(0);
  }, QUICK);

  it('ends a hung download at the request timeout and downloads again, paying once', async () => {
    const provider = new Hangs();
    provider.hang.fetch = 1;
    const runner = await open(await tmp(), provider, { requestTimeoutMs: 60, maxAttempts: 2 });
    await runner.run([clipStage('a')]);
    expect(provider.calls.fetch).toBe(2);
    expect(provider.calls.submit).toBe(1);
    expect(runner.log.totalUsd).toBe(1);
  }, QUICK);

  it('does not wait for a cancel that hangs: the job is reported as not cancelled and its handle is kept', async () => {
    const provider = new Hangs();
    provider.hang.poll = 99;
    provider.hang.cancel = 99;
    const dir = await tmp();
    const runner = await open(dir, provider, { jobTimeoutMs: 100, requestTimeoutMs: 60 });
    const err = await failure(runner.run([clipStage('a')]));
    expect(err.message).toContain('could not be cancelled');
    expect(Object.keys((await readState(dir)).inflight ?? {})).toHaveLength(1);
  }, QUICK);
});

/** An HTTP fake: routes by method and URL, and a route may answer with `hang` (never, until the request's signal aborts). */
interface Seen {
  method: string;
  url: string;
  signal: AbortSignal | undefined;
}
type Route = (seen: Seen) => Response | 'hang' | undefined;

function http(...routes: Route[]) {
  const calls: Seen[] = [];
  const fn = (async (input: string | URL | Request, init?: RequestInit) => {
    const seen: Seen = { method: init?.method ?? 'GET', url: String(input), signal: init?.signal ?? undefined };
    calls.push(seen);
    for (const route of routes) {
      const answer = route(seen);
      if (answer === 'hang') {
        return new Promise<Response>((_resolve, reject) => {
          seen.signal?.addEventListener('abort', () => reject(new DOMException('This operation was aborted', 'AbortError')));
        });
      }
      if (answer) return answer;
    }
    return new Response(`no route for ${seen.method} ${seen.url}`, { status: 404 });
  }) as typeof fetch;
  return { fn, calls };
}

const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } });
const when = (method: string, url: string | RegExp, answer: () => Response | 'hang'): Route => (s) => (s.method === method && (typeof url === 'string' ? s.url === url : url.test(s.url)) ? answer() : undefined);

const API = 'https://api.example.test/v1';
const POLL = `${API}/predictions/p1`;
const created = when('POST', /\/predictions$/, () => json({ id: 'p1', status: 'starting' }));
const delivered = [
  when('GET', 'https://delivery.example.test/out.mp4', () => new Response(new Uint8Array([1, 2, 3]))),
  when('POST', `${API}/predictions/p1/cancel`, () => json({ id: 'p1', status: 'canceled' })),
];
const succeeded = () => json({ id: 'p1', status: 'succeeded', output: ['https://delivery.example.test/out.mp4'] });

/** A stage that makes one Replicate clip: $0.84 from the price table. */
const replicateStage: Stage = {
  id: 'take',
  async run(ctx) {
    const [clip] = await ctx.generate(videoRequest('t1', { provider: 'replicate', model: 'kwaivgi/kling-v3-video', params: { mode: 'standard', duration: 5 } }));
    return { clip: clip as Artifact };
  },
};
const openReplicate = async (fn: typeof fetch, extra: Partial<RunnerOptions> = {}) =>
  Runner.open({ dir: await tmp(), providers: { replicate: createReplicateProvider({ live: true, token: 't', baseUrl: API, fetch: fn }) }, capUsd: 10, sleep: noSleep, pollIntervalMs: 0, backoffMs: 0, maxAttempts: 1, ...extra });

describe('the replicate adapter polling', () => {
  it('passes the abort signal to its request, and a request that is aborted is a retryable network failure', async () => {
    const net = http(when('GET', POLL, () => 'hang'));
    const provider = createReplicateProvider({ live: true, token: 't', baseUrl: API, fetch: net.fn });
    const abort = new AbortController();
    const polling = provider.poll({ id: 'p1' }, { signal: abort.signal }).catch((e: unknown) => e as ProviderError);
    abort.abort();
    expect(await polling).toMatchObject({ retryable: true, code: 'NETWORK' });
    expect(net.calls[0]?.signal).toBe(abort.signal);
  }, QUICK);

  it('ends a poll that hangs at the job timeout through the runner, and cancels the prediction', async () => {
    const net = http(created, when('GET', POLL, () => 'hang'), ...delivered);
    const runner = await openReplicate(net.fn, { jobTimeoutMs: 150, requestTimeoutMs: 60_000 });
    const err = await failure(runner.run([replicateStage]));
    expect(err.message).toContain('timed out after 150 ms');
    expect(net.calls.find((c) => c.method === 'GET' && c.url === POLL)?.signal?.aborted).toBe(true);
    expect(net.calls.some((c) => c.method === 'POST' && c.url.endsWith('/cancel'))).toBe(true);
    expect(runner.log.totalUsd).toBe(0.84);
  }, QUICK);

  it('asks again after a 5xx and goes on with the same prediction', async () => {
    let n = 0;
    const net = http(created, when('GET', POLL, () => (++n <= 2 ? new Response('bad gateway', { status: 502 }) : succeeded())), ...delivered);
    const runner = await openReplicate(net.fn);
    await runner.run([replicateStage]);
    expect(n).toBe(3);
    expect(net.calls.filter((c) => c.method === 'POST' && /\/predictions$/.test(c.url))).toHaveLength(1); // one prediction, however often it was asked
    expect(runner.log.totalUsd).toBe(0.84);
  }, QUICK);

  it('loses track of a prediction whose polls keep failing with 5xx, cancels it and books the estimate', async () => {
    const net = http(created, when('GET', POLL, () => new Response('bad gateway', { status: 502 })), ...delivered);
    const runner = await openReplicate(net.fn, { maxPollErrors: 3 });
    const err = await failure(runner.run([replicateStage]));
    expect(err.message).toContain('lost track of job p1');
    expect(err.message).toContain('replicate 502');
    expect(err.message).toContain('3 polls in a row failed');
    expect(net.calls.filter((c) => c.url === POLL)).toHaveLength(3);
    expect(net.calls.some((c) => c.url.endsWith('/cancel'))).toBe(true);
    expect(net.calls.filter((c) => c.method === 'POST' && /\/predictions$/.test(c.url))).toHaveLength(1);
    expect(runner.log.totalUsd).toBe(0.84);
  }, QUICK);

  it('asks again after an answer that is not JSON, instead of losing a job that is running', async () => {
    let n = 0;
    const net = http(created, when('GET', POLL, () => (++n === 1 ? new Response('<html>502 from the proxy</html>', { status: 200 }) : succeeded())), ...delivered);
    const runner = await openReplicate(net.fn);
    await runner.run([replicateStage]);
    expect(n).toBe(2);
    expect(runner.log.totalUsd).toBe(0.84);
    expect(runner.log.entries.at(-1)).toMatchObject({ status: 'succeeded' });
  }, QUICK);

  it('does not read an answer without a known status as a finished prediction', async () => {
    for (const body of [{}, null, [], 'done', { id: 'p1' }, { id: 'p1', status: 'paused' }]) {
      const net = http(when('GET', POLL, () => json(body)));
      const provider = createReplicateProvider({ live: true, token: 't', baseUrl: API, fetch: net.fn });
      await expect(provider.poll({ id: 'p1' }), JSON.stringify(body)).rejects.toMatchObject({ code: 'BAD_RESPONSE', retryable: true });
    }
  });

  it('reads a prediction that was aborted as one that ended, not as an answer to ask again about', async () => {
    const net = http(when('GET', POLL, () => json({ id: 'p1', status: 'aborted' })));
    const provider = createReplicateProvider({ live: true, token: 't', baseUrl: API, fetch: net.fn });
    const status = await provider.poll({ id: 'p1' });
    expect(status).toMatchObject({ state: 'canceled', error: expect.stringContaining('aborted') });
    expect(status.costUsd).toBeUndefined();
  });

  it('stops the run at once for a prediction that was aborted: one poll, nothing cancelled, nothing billed, nothing left in flight', async () => {
    const net = http(created, when('GET', POLL, () => json({ id: 'p1', status: 'aborted' })), ...delivered);
    const dir = await tmp();
    const runner = await Runner.open({ dir, providers: { replicate: createReplicateProvider({ live: true, token: 't', baseUrl: API, fetch: net.fn }) }, capUsd: 10, sleep: noSleep, pollIntervalMs: 0, backoffMs: 0, maxAttempts: 1 });
    const err = await failure(runner.run([replicateStage]));
    expect(err.message).toContain('aborted');
    expect(err.message).not.toContain('lost track');
    expect(net.calls.filter((c) => c.url === POLL)).toHaveLength(1); // not asked about again until the poll limit
    expect(net.calls.some((c) => c.url.endsWith('/cancel'))).toBe(false); // it had ended; nothing to cancel
    expect(runner.log.totalUsd).toBe(0); // it never started, so the estimate is not booked for it
    expect((await readState(dir)).inflight).toBeUndefined();
  }, QUICK);

  it('says the prediction cannot be read when every answer is malformed, and cancels it', async () => {
    const net = http(created, when('GET', POLL, () => json({ id: 'p1' })), ...delivered);
    const runner = await openReplicate(net.fn, { maxPollErrors: 2 });
    const err = await failure(runner.run([replicateStage]));
    expect(err.message).toContain('lost track of job p1');
    expect(err.message).toContain('no known status');
    expect(net.calls.some((c) => c.url.endsWith('/cancel'))).toBe(true);
  }, QUICK);

  it('does not create a second prediction when the answer to creating the first cannot be read', async () => {
    const net = http(when('POST', /\/predictions$/, () => new Response('created, but here is a page', { status: 201 })));
    const runner = await openReplicate(net.fn, { maxAttempts: 3 });
    const err = await failure(runner.run([replicateStage]));
    expect(err.cause).toMatchObject({ code: 'BAD_RESPONSE', retryable: false });
    expect(net.calls.filter((c) => c.method === 'POST')).toHaveLength(1);
  }, QUICK);
});

describe('the local GPU adapter polling', () => {
  const URL_ = 'http://worker.example.test';
  const worker = (net: ReturnType<typeof http>, dialect: 'jobs' | 'comfy' = 'jobs') => createLocalGpuProvider({ live: true, url: URL_, dialect, fetch: net.fn });

  it('passes the abort signal to its request, and a request that is aborted is a retryable failure', async () => {
    const net = http(when('GET', `${URL_}/jobs/w1`, () => 'hang'));
    const abort = new AbortController();
    const polling = worker(net).poll({ id: 'w1' }, { signal: abort.signal }).catch((e: unknown) => e as ProviderError);
    abort.abort();
    expect(await polling).toMatchObject({ retryable: true, code: 'NETWORK' });
    expect(net.calls[0]?.signal).toBe(abort.signal);
  }, QUICK);

  it('retries a 5xx, and reads neither a body that is not JSON nor a state it does not know as an answer', async () => {
    const poll = (answer: () => Response) => worker(http(when('GET', `${URL_}/jobs/w1`, answer))).poll({ id: 'w1' }).catch((e: unknown) => e as ProviderError);
    expect(await poll(() => new Response('overloaded', { status: 503 }))).toMatchObject({ retryable: true, status: 503 });
    expect(await poll(() => new Response('<html>', { status: 200 }))).toMatchObject({ retryable: true, code: 'BAD_RESPONSE' });
    expect(await poll(() => json({ progress: 0.5 }))).toMatchObject({ retryable: true, code: 'BAD_RESPONSE' }); // no state: not "running"
    expect(await poll(() => json(null))).toMatchObject({ retryable: true, code: 'BAD_RESPONSE' });
    expect(await poll(() => json({ state: 'running' }))).toMatchObject({ state: 'running' });
  });

  it('comfy dialect: a history that is not an object is an answer to ask again about', async () => {
    const poll = (body: unknown) => worker(http(when('GET', `${URL_}/history/c1`, () => json(body))), 'comfy').poll({ id: 'c1' }).catch((e: unknown) => e as ProviderError);
    for (const body of [null, [], 'busy']) expect(await poll(body), JSON.stringify(body)).toMatchObject({ retryable: true, code: 'BAD_RESPONSE' });
    expect(await poll({})).toMatchObject({ state: 'running' });
  });

  it('does not create a second job when the answer to creating the first cannot be read', async () => {
    const net = http(when('POST', `${URL_}/jobs`, () => new Response('queued', { status: 200 })));
    const err = await worker(net).submit({ id: 'j', kind: 'interpolate', model: 'local/rife-4.25', params: {}, seed: null, files: {} }).catch((e: unknown) => e as ProviderError);
    expect(err).toMatchObject({ code: 'BAD_RESPONSE', retryable: false });
  });
});
