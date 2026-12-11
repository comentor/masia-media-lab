import { describe, expect, it } from 'vitest';
import { createLocalGpuProvider, fillWorkflow } from '../src/providers/localGpu.ts';
import { createReplicateProvider, outputUrls } from '../src/providers/replicate.ts';
import { Runner } from '../src/runner.ts';
import { LiveDisabledError, ProviderError, type ProviderJob } from '../src/types.ts';
import { cleanupTmp, noSleep, tmp, videoRequest } from './helpers.ts';

cleanupTmp();

interface Call {
  method: string;
  url: string;
  headers: Record<string, string>;
  body: unknown;
}

type Handler = (call: Call) => Response | undefined;

/** A fetch that answers from a list of handlers and remembers every call. No network. */
function fakeHttp(...handlers: Handler[]) {
  const calls: Call[] = [];
  const fn = (async (input: string | URL | Request, init?: RequestInit) => {
    const call: Call = { method: init?.method ?? 'GET', url: String(input), headers: { ...(init?.headers as Record<string, string> | undefined) }, body: init?.body };
    calls.push(call);
    for (const h of handlers) {
      const res = h(call);
      if (res) return res;
    }
    return new Response(`no route for ${call.method} ${call.url}`, { status: 404 });
  }) as typeof fetch;
  return { fn, calls };
}

const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } });
const on = (method: string, url: string | RegExp, make: (c: Call) => Response): Handler => (c) => (c.method === method && (typeof url === 'string' ? c.url === url : url.test(c.url)) ? make(c) : undefined);

const API = 'https://api.example.test/v1';
const job = (extra: Partial<ProviderJob> = {}): ProviderJob => ({
  id: 'j', kind: 'video', model: 'kwaivgi/kling-v3-video', prompt: 'a ridge', params: { mode: 'standard', duration: 5 }, seed: 7,
  files: { start_image: { sha256: 'a'.repeat(64), data: new Uint8Array([1, 2, 3]) } }, outputSeconds: 5, ...extra,
});

describe('replicate adapter', () => {
  it('does nothing without --live: no token read, no request', async () => {
    const http = fakeHttp();
    const p = createReplicateProvider({ live: false, fetch: http.fn, token: 'x' });
    await expect(p.submit(job())).rejects.toBeInstanceOf(LiveDisabledError);
    expect(http.calls).toHaveLength(0);
    expect(p.estimate(job()).usd).toBe(0.84); // pricing needs no token
  });

  it('says so when live but the token is missing', async () => {
    const saved = process.env['REPLICATE_API_TOKEN'];
    delete process.env['REPLICATE_API_TOKEN'];
    try {
      const p = createReplicateProvider({ live: true, fetch: fakeHttp().fn });
      await expect(p.submit(job())).rejects.toMatchObject({ code: 'NO_TOKEN', retryable: false });
    } finally {
      if (saved !== undefined) process.env['REPLICATE_API_TOKEN'] = saved;
    }
  });

  it('uploads inputs, creates the prediction, polls, downloads without the token, deletes the uploads', async () => {
    let polls = 0;
    const http = fakeHttp(
      on('POST', `${API}/files`, () => json({ id: 'f1', urls: { get: 'https://files.example.test/f1' } }, 201)),
      on('POST', `${API}/models/kwaivgi/kling-v3-video/predictions`, () => json({ id: 'p1', status: 'starting' }, 201)),
      on('GET', `${API}/predictions/p1`, () => (++polls === 1 ? json({ id: 'p1', status: 'processing' }) : json({ id: 'p1', status: 'succeeded', output: 'https://delivery.example.test/out.mp4', metrics: { predict_time: 12.5 } }))),
      on('GET', 'https://delivery.example.test/out.mp4', () => new Response(new Uint8Array([9, 8, 7]), { headers: { 'content-type': 'video/mp4' } })),
      on('DELETE', `${API}/files/f1`, () => new Response(null, { status: 204 })),
    );
    const p = createReplicateProvider({ live: true, token: 'test-token', baseUrl: API, fetch: http.fn });
    const handle = await p.submit(job());
    expect(handle.id).toBe('p1');
    expect((await p.poll(handle)).state).toBe('running');
    const status = await p.poll(handle);
    expect(status).toMatchObject({ state: 'succeeded', computeSec: 12.5 });
    const [out] = await p.fetch(handle, status);
    expect(Array.from(out!.data)).toEqual([9, 8, 7]);
    expect(out!.mime).toBe('video/mp4');

    const create = http.calls.find((c) => c.url.endsWith('/predictions') && c.method === 'POST')!;
    expect(JSON.parse(create.body as string)).toEqual({ input: { mode: 'standard', duration: 5, prompt: 'a ridge', seed: 7, start_image: 'https://files.example.test/f1' } });
    const api = http.calls.filter((c) => c.url.startsWith(API));
    expect(api.every((c) => c.headers['Authorization'] === 'Bearer test-token')).toBe(true);
    const download = http.calls.find((c) => c.url.startsWith('https://delivery'))!;
    expect(download.headers['Authorization']).toBeUndefined(); // the delivery host never sees the token
    expect(http.calls.some((c) => c.method === 'DELETE' && c.url.endsWith('/files/f1'))).toBe(true);
  });

  it('classifies failures: 402 is a stop, 429 and 5xx are retries, moderation is final', async () => {
    const status = async (code: number) => {
      const p = createReplicateProvider({ live: true, token: 't', baseUrl: API, fetch: fakeHttp(() => new Response('nope', { status: code })).fn });
      return p.submit(job({ files: {} })).catch((e: unknown) => e as ProviderError);
    };
    expect(await status(402)).toMatchObject({ retryable: false, code: 'NO_CREDIT', status: 402 });
    expect(await status(429)).toMatchObject({ retryable: true });
    expect(await status(503)).toMatchObject({ retryable: true });
    expect(await status(422)).toMatchObject({ retryable: false });

    const failing = (error: string) => createReplicateProvider({ live: true, token: 't', baseUrl: API, fetch: fakeHttp(on('GET', `${API}/predictions/p`, () => json({ id: 'p', status: 'failed', error }))).fn }).poll({ id: 'p' });
    expect(await failing('E005: input flagged as sensitive content')).toMatchObject({ state: 'failed', retryable: false });
    expect(await failing('CUDA out of memory')).toMatchObject({ state: 'failed', retryable: true });
  });

  it('turns a network error into a retryable one', async () => {
    const p = createReplicateProvider({ live: true, token: 't', baseUrl: API, fetch: (async () => { throw new TypeError('socket hang up'); }) as typeof fetch });
    await expect(p.submit(job({ files: {} }))).rejects.toMatchObject({ retryable: true, code: 'NETWORK' });
  });

  it('reads the output field in the shapes models use', () => {
    expect(outputUrls('https://x/a.mp4')).toEqual(['https://x/a.mp4']);
    expect(outputUrls(['https://x/a.png', 'https://x/b.png'])).toEqual(['https://x/a.png', 'https://x/b.png']);
    expect(outputUrls({ video: 'https://x/v.mp4' })).toEqual(['https://x/v.mp4']);
    expect(outputUrls(null)).toEqual([]);
  });

  it('runs through the stage runner: priced from the table, logged with compute time', async () => {
    const http = fakeHttp(
      on('POST', `${API}/files`, () => json({ id: 'f1', urls: { get: 'https://files.example.test/f1' } })),
      on('POST', /\/predictions$/, () => json({ id: 'p1', status: 'starting' })),
      on('GET', `${API}/predictions/p1`, () => json({ id: 'p1', status: 'succeeded', output: ['https://delivery.example.test/out.mp4'], metrics: { predict_time: 185 } })),
      on('GET', 'https://delivery.example.test/out.mp4', () => new Response(new Uint8Array([1, 1, 2, 3]))),
      on('DELETE', /\/files\//, () => new Response(null, { status: 204 })),
    );
    const provider = createReplicateProvider({ live: true, token: 't', baseUrl: API, fetch: http.fn });
    const runner = await Runner.open({ dir: await tmp(), providers: { replicate: provider }, capUsd: 1, sleep: noSleep, pollIntervalMs: 0 });
    const anchor = await runner.cache.put('a.png', new Uint8Array([5, 5, 5]));
    await runner.run([{
      id: 'take',
      async run(ctx) {
        const [clip] = await ctx.generate(videoRequest('t1', { provider: 'replicate', model: 'kwaivgi/kling-v3-video', params: { mode: 'standard', duration: 5 }, inputs: { start_image: anchor } }));
        return { clip: clip! };
      },
    }]);
    expect(runner.log.totalUsd).toBe(0.84);
    expect(runner.log.entries[0]).toMatchObject({ provider: 'replicate', status: 'succeeded', computeSec: 185, costUsd: 0.84 });
    // a second job at $0.84 would cross the $1 cap: refused before any request leaves
    const before = http.calls.length;
    await expect(runner.run([{ id: 'take2', async run(ctx) { await ctx.generate(videoRequest('t2', { provider: 'replicate', model: 'kwaivgi/kling-v3-video', params: { mode: 'standard', duration: 5 }, seed: 99 })); return {}; } }])).rejects.toThrow(/cap/);
    expect(http.calls).toHaveLength(before);
  });
});

describe('local GPU worker adapter', () => {
  const URL_ = 'http://worker.example.test';

  it('stays off without --live, and asks for the address when live', async () => {
    const http = fakeHttp();
    await expect(createLocalGpuProvider({ live: false, url: URL_, fetch: http.fn }).submit(job())).rejects.toBeInstanceOf(LiveDisabledError);
    const saved = process.env['LOCAL_GPU_URL'];
    delete process.env['LOCAL_GPU_URL'];
    try {
      await expect(createLocalGpuProvider({ live: true, fetch: http.fn }).submit(job())).rejects.toMatchObject({ code: 'NO_URL' });
    } finally {
      if (saved !== undefined) process.env['LOCAL_GPU_URL'] = saved;
    }
    expect(http.calls).toHaveLength(0);
  });

  it('costs nothing in cash unless the request quotes a price', () => {
    const p = createLocalGpuProvider({ live: false });
    expect(p.estimate(job({ model: 'local/rife-4.25' })).usd).toBe(0);
    expect(p.estimate(job({ model: 'local/rife-4.25', estimateUsd: 0.02 })).usd).toBe(0.02);
  });

  it('jobs dialect: multipart submit, poll, fetch, cancel', async () => {
    let polls = 0;
    const http = fakeHttp(
      on('POST', `${URL_}/jobs`, () => json({ id: 'w1' })),
      on('GET', `${URL_}/jobs/w1`, () => (++polls === 1 ? json({ state: 'running', progress: 0.4 }) : json({ state: 'succeeded', computeSec: 31, outputs: [{ name: 'clip.mp4', url: '/jobs/w1/clip.mp4' }] }))),
      on('GET', `${URL_}/jobs/w1/clip.mp4`, () => new Response(new Uint8Array([4, 2]))),
      on('POST', `${URL_}/jobs/w1/cancel`, () => new Response(null, { status: 204 })),
    );
    const p = createLocalGpuProvider({ live: true, url: `${URL_}/`, fetch: http.fn });
    const handle = await p.submit(job({ model: 'local/rife-4.25', kind: 'interpolate', params: { taus: [0.1, 0.2] } }));
    const form = http.calls[0]!.body as FormData;
    expect(form).toBeInstanceOf(FormData);
    expect(JSON.parse(form.get('job') as string)).toMatchObject({ task: 'local/rife-4.25', kind: 'interpolate', params: { taus: [0.1, 0.2] }, seed: 7 });
    expect(form.get('start_image')).toBeInstanceOf(Blob);
    expect((await p.poll(handle)).state).toBe('running');
    const done = await p.poll(handle);
    expect(done).toMatchObject({ state: 'succeeded', computeSec: 31 });
    const [out] = await p.fetch(handle, done);
    expect(Array.from(out!.data)).toEqual([4, 2]);
    await p.cancel!(handle);
    expect(http.calls.at(-1)).toMatchObject({ method: 'POST', url: `${URL_}/jobs/w1/cancel` });
  });

  it('treats a worker that is down as retryable', async () => {
    const p = createLocalGpuProvider({ live: true, url: URL_, fetch: (async () => { throw new TypeError('connect ECONNREFUSED'); }) as typeof fetch });
    await expect(p.submit(job())).rejects.toMatchObject({ retryable: true, code: 'NETWORK' });
  });

  it('comfy dialect: uploads inputs, fills the workflow, reads the history, interrupts on cancel', async () => {
    let polls = 0;
    const http = fakeHttp(
      on('POST', `${URL_}/upload/image`, () => json({ name: 'in.png', subfolder: '' })),
      on('POST', `${URL_}/prompt`, () => json({ prompt_id: 'c1' })),
      on('GET', `${URL_}/history/c1`, () => (++polls === 1 ? json({}) : json({ c1: { status: { status_str: 'success' }, outputs: { '9': { images: [{ filename: 'out_00001.png', subfolder: 'run', type: 'output' }] } } } }))),
      on('GET', /\/view\?/, () => new Response(new Uint8Array([6]))),
      on('POST', `${URL_}/interrupt`, () => new Response(null, { status: 200 })),
      on('POST', `${URL_}/queue`, () => new Response(null, { status: 200 })),
    );
    const p = createLocalGpuProvider({ live: true, url: URL_, dialect: 'comfy', fetch: http.fn });
    const workflow = { '1': { class_type: 'LoadImage', inputs: { image: '{{start_image}}' } }, '2': { class_type: 'Sampler', inputs: { seed: '{{seed}}', text: '{{prompt}}', steps: '{{steps}}' } } };
    const handle = await p.submit(job({ model: 'local/wan-2.2', params: { workflow, steps: 20 } }));
    expect(handle.id).toBe('c1');
    const sent = JSON.parse(http.calls.find((c) => c.url.endsWith('/prompt'))!.body as string).prompt;
    expect(sent['1'].inputs.image).toBe('in.png');
    expect(sent['2'].inputs).toEqual({ seed: 7, text: 'a ridge', steps: 20 }); // numbers stay numbers
    expect((await p.poll(handle)).state).toBe('running'); // not in the history yet
    const done = await p.poll(handle);
    expect(done.state).toBe('succeeded');
    expect(done.outputs?.[0]?.url).toBe('/view?filename=out_00001.png&subfolder=run&type=output');
    expect(Array.from((await p.fetch(handle, done))[0]!.data)).toEqual([6]);
    await p.cancel!(handle);
    expect(http.calls.slice(-2).map((c) => `${c.method} ${c.url}`)).toEqual([`POST ${URL_}/interrupt`, `POST ${URL_}/queue`]);
    expect(JSON.parse(http.calls.at(-1)!.body as string)).toEqual({ clear: true });
  });

  it('comfy dialect: a graph error is a final failure; a job with no workflow is refused', async () => {
    const http = fakeHttp(on('GET', `${URL_}/history/c1`, () => json({ c1: { status: { status_str: 'error', messages: [['execution_error', { node_id: '3' }]] } } })));
    const p = createLocalGpuProvider({ live: true, url: URL_, dialect: 'comfy', fetch: http.fn });
    expect(await p.poll({ id: 'c1' })).toMatchObject({ state: 'failed', retryable: false });
    await expect(p.submit(job({ files: {}, params: {} }))).rejects.toThrow(/workflow/);
  });

  it('fills a workflow template and says which placeholder has no value', () => {
    expect(fillWorkflow({ a: ['{{x}}', 'keep {{x}}'], b: { c: '{{y}}' }, d: 5 }, { x: 1, y: [1, 2] })).toEqual({ a: [1, 'keep {{x}}'], b: { c: [1, 2] }, d: 5 });
    expect(() => fillWorkflow({ a: '{{missing}}' }, {})).toThrow(/missing/);
  });
});
