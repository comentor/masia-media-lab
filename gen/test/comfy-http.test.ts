import { createHash } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startFakeComfy, type FakeComfy } from '../src/providers/fake-comfy.ts';
import { createLocalGpuProvider, mediaExtension } from '../src/providers/localGpu.ts';
import { decodePng } from '../src/png.ts';
import { Runner } from '../src/runner.ts';
import type { Provider } from '../src/types.ts';
import { cleanupTmp, noSleep, tmp } from './helpers.ts';

cleanupTmp();

/**
 * The comfy dialect over a real socket, against `startFakeComfy`: the requests are the ones the provider really sends (a
 * multipart upload, a JSON prompt, a history poll, a view per frame), so what a worker would receive is pinned here instead of
 * being read off a hand-written fetch stub. The fake worker was written from ComfyUI's API as the author knows it. Two live
 * ComfyUI runs have since accepted this provider's uploads and graph, and the second fetched its 81 frames back over `/view` with
 * this code; nothing here has been compared with a live worker beyond that.
 */
const sha = (b: Uint8Array): string => createHash('sha256').update(b).digest('hex');
const PNG_HEAD = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const MP4_HEAD = [0, 0, 0, 0x20, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d]; // ....ftypisom
const png = (...tail: number[]): Uint8Array => Uint8Array.from([...PNG_HEAD, ...tail]);
const mp4 = (...tail: number[]): Uint8Array => Uint8Array.from([...MP4_HEAD, ...tail]);

/** The graph shape the neural package uses, cut down to the nodes that matter for the wire. */
const workflow = {
  '1': { class_type: 'LoadImage', inputs: { image: '{{ref_image}}' } },
  '2': { class_type: 'LoadVideo', inputs: { file: '{{control_video}}' } },
  '3': { class_type: 'GetVideoComponents', inputs: { video: ['2', 0] } },
  '4': { class_type: 'Wan22FunControlToVideo', inputs: { ref_image: ['1', 0], control_video: ['3', 0], width: '{{width}}', height: '{{height}}', length: '{{length}}' } },
  '5': { class_type: 'KSampler', inputs: { seed: '{{seed}}', steps: '{{steps}}', cfg: '{{cfg}}', latent_image: ['4', 2] } },
  '9': { class_type: 'SaveImage', inputs: { images: ['5', 0], filename_prefix: '{{filename_prefix}}' } },
};
const params = { workflow, width: 64, height: 36, length: 5, steps: 20, cfg: 3.5, filename_prefix: 'lab/run' };

let comfy: FakeComfy;
let provider: Provider;
beforeAll(async () => {
  comfy = await startFakeComfy();
  provider = createLocalGpuProvider({ live: true, url: comfy.url, dialect: 'comfy' });
});
afterAll(() => comfy.close());

describe('the comfy dialect against a fake worker over HTTP', () => {
  it('stores each input under the extension of its bytes, so a video is a .mp4 the loader can list', () => {
    expect(mediaExtension(png(1))).toBe('.png');
    expect(mediaExtension(mp4(1))).toBe('.mp4');
    expect(mediaExtension(Uint8Array.from([0xff, 0xd8, 0xff, 0xe0]))).toBe('.jpg');
    expect(mediaExtension(Uint8Array.from([0x1a, 0x45, 0xdf, 0xa3, 0]))).toBe('.webm');
    // bytes that say nothing: the artifact's own name, then the old default
    expect(mediaExtension(Uint8Array.from([1, 2, 3]), 'clip.MOV')).toBe('.mov');
    expect(mediaExtension(Uint8Array.from([1, 2, 3]), 'noext')).toBe('.png');
    expect(mediaExtension(Uint8Array.from([1, 2, 3]))).toBe('.png');
  });

  it('uploads, queues, polls and fetches: the requests, in order, and every frame of the sequence', async () => {
    const ref = png(1, 2, 3);
    const control = mp4(9, 9, 9, 9);
    const before = comfy.requests.length;
    const handle = await provider.submit({
      id: 'wire', kind: 'video', model: 'wan2.2-fun-control-5b', prompt: 'a city of spheres', params, seed: 7,
      files: { ref_image: { sha256: sha(ref), data: ref }, control_video: { sha256: sha(control), data: control, name: 'control.mp4' } },
    });
    expect(handle.id).toMatch(/^p\d+$/);

    // two uploads, both through /upload/image, each named by the first 16 hex of its hash and the extension of its bytes
    const uploads = comfy.uploads.slice(-2);
    expect(uploads.map((u) => u.filename)).toEqual([`${sha(ref).slice(0, 16)}.png`, `${sha(control).slice(0, 16)}.mp4`]);
    expect(uploads.map((u) => u.bytes)).toEqual([ref.length, control.length]);
    expect(uploads.every((u) => u.fields['overwrite'] === 'true')).toBe(true);
    expect(comfy.requests.slice(before)).toEqual(['POST /upload/image', 'POST /upload/image', 'POST /prompt']);

    // the graph that arrived: placeholders replaced, numbers still numbers, the loaders naming the uploaded files, links untouched
    const graph = comfy.prompts.at(-1)!.graph;
    expect(graph['1']!.inputs['image']).toBe(`${sha(ref).slice(0, 16)}.png`);
    expect(graph['2']!.inputs['file']).toBe(`${sha(control).slice(0, 16)}.mp4`);
    expect(graph['3']!.inputs['video']).toEqual(['2', 0]);
    expect(graph['4']!.inputs).toMatchObject({ width: 64, height: 36, length: 5, ref_image: ['1', 0], control_video: ['3', 0] });
    expect(graph['5']!.inputs).toMatchObject({ seed: 7, steps: 20, cfg: 3.5, latent_image: ['4', 2] });
    expect(graph['9']!.inputs['filename_prefix']).toBe('lab/run');

    expect((await provider.poll(handle)).state).toBe('running'); // {} from /history: not finished
    const done = await provider.poll(handle);
    expect(done.state).toBe('succeeded');
    expect(done.outputs).toHaveLength(5);
    expect(done.outputs?.[0]?.url).toBe('/view?filename=run_00001_.png&subfolder=lab&type=output');

    const frames = await provider.fetch(handle, done);
    expect(frames).toHaveLength(5);
    expect(frames.map((f) => f.name)).toEqual([1, 2, 3, 4, 5].map((n) => `9-run_${String(n).padStart(5, '0')}_.png`));
    expect(frames.every((f) => f.mime === 'image/png')).toBe(true);
    expect(decodePng(frames[0]!.data)).toMatchObject({ width: 64, height: 36 });
  });

  it('puts a sequence in frame order whatever order the history lists it in and however the names are padded', async () => {
    const ref = png(5);
    const expected = Array.from({ length: 12 }, (_, i) => i + 1);
    const orders = [
      { listing: 'reversed', padNames: true },
      { listing: 'shuffled', padNames: true },
      { listing: 'reversed', padNames: false },
      { listing: 'shuffled', padNames: false },
    ] as const;
    for (const order of orders) {
      // the frames differ from each other, so the order of the bytes says which frame is where
      const out = await startFakeComfy({ ...order, frames: () => Array.from({ length: 12 }, (_, i) => png(i)) });
      try {
        const p = createLocalGpuProvider({ live: true, url: out.url, dialect: 'comfy' });
        const handle = await p.submit({ id: 'order', kind: 'video', model: 'm', params: { workflow, width: 1, height: 1, length: 12, steps: 1, cfg: 1, filename_prefix: 'o' }, seed: 1, files: { ref_image: { sha256: sha(ref), data: ref }, control_video: { sha256: 'c', data: mp4(1) } } });
        await p.poll(handle);
        const done = await p.poll(handle);
        const listed = (done.outputs ?? []).map((o) => o.name);
        const numberOf = (name: string): number => Number(/_(\d+)_\.png$/.exec(name)![1]);
        expect(listed.map(numberOf), JSON.stringify(order)).toEqual(expected);
        if (order.padNames === false) {
          expect(listed[1]).toBe('9-o_2_.png'); // 2 after 1 and before 10: the listing is numeric, not alphabetical
          expect(listed.some((n) => n === '9-o_10_.png')).toBe(true);
        }
        const frames = await p.fetch(handle, done);
        expect(frames.map((f) => numberOf(f.name)), JSON.stringify(order)).toEqual(expected);
        expect(frames.map((f) => Buffer.from(f.data).toString('hex')), JSON.stringify(order)).toEqual(Array.from({ length: 12 }, (_, i) => Buffer.from(png(i)).toString('hex')));
      } finally {
        await out.close();
      }
    }
  });

  it('lists out of order for real: the fake\'s history is not in frame order unless asked to be', async () => {
    const out = await startFakeComfy({ listing: 'shuffled', padNames: false, pollsUntilDone: 0, frames: () => Array.from({ length: 12 }, (_, i) => png(i)) });
    try {
      const form = new FormData();
      form.set('image', new File([png(1)], 'r.png'));
      expect((await fetch(`${out.url}/upload/image`, { method: 'POST', body: form })).status).toBe(200);
      const queued = (await (await fetch(`${out.url}/prompt`, { method: 'POST', body: JSON.stringify({ prompt: { '1': { class_type: 'LoadImage', inputs: { image: 'r.png' } }, '9': { class_type: 'SaveImage', inputs: { images: ['1', 0], filename_prefix: 'o' } } } }) })).json()) as { prompt_id: string };
      const history = (await (await fetch(`${out.url}/history/${queued.prompt_id}`)).json()) as Record<string, { outputs: Record<string, { images: { filename: string }[] }> }>;
      const names = history[queued.prompt_id]!.outputs['9']!.images.map((i) => i.filename);
      expect(names).toHaveLength(12);
      expect(names).not.toEqual([...names].sort((a, b) => a.localeCompare(b, 'en', { numeric: true })));
      expect(names).not.toEqual([...names].sort());
    } finally {
      await out.close();
    }
  });

  it('leaves out a loader\'s preview of an uploaded file: it echoes an input, it is not a result, and a run that saved nothing is still one', async () => {
    const ref = png(4);
    const control = mp4(4, 4);
    const files = { ref_image: { sha256: sha(ref), data: ref }, control_video: { sha256: sha(control), data: control, name: 'control.mp4' } };
    const withPreviews = await startFakeComfy({ loaderPreviews: true, pollsUntilDone: 0 });
    try {
      const p = createLocalGpuProvider({ live: true, url: withPreviews.url, dialect: 'comfy' });
      const handle = await p.submit({ id: 'previews', kind: 'video', model: 'm', params, seed: 1, files });
      // the history does list the two loaders' previews next to the saved frames, typed "input"
      const history = (await (await fetch(`${withPreviews.url}/history/${handle.id}`)).json()) as Record<string, { outputs: Record<string, { images: { type: string }[] }> }>;
      const outputs = history[handle.id]!.outputs;
      expect(Object.keys(outputs).sort()).toEqual(['1', '2', '9']);
      expect(outputs['1']!.images.map((i) => i.type)).toEqual(['input']);
      expect(outputs['2']!.images.map((i) => i.type)).toEqual(['input']);
      // and the client takes the five frames only
      const done = await p.poll(handle);
      expect(done.state).toBe('succeeded');
      expect(done.outputs).toHaveLength(5);
      expect(done.outputs!.every((o) => o.name.startsWith('9-') && (o.url ?? '').includes('type=output'))).toBe(true);
      const frames = await p.fetch(handle, done);
      expect(frames.map((f) => f.name)).toEqual([1, 2, 3, 4, 5].map((n) => `9-run_${String(n).padStart(5, '0')}_.png`));
    } finally {
      await withPreviews.close();
    }
    // a run that saved nothing but lists a preview is a run that saved nothing
    const nothing = await startFakeComfy({ loaderPreviews: true, frames: () => [], pollsUntilDone: 0 });
    try {
      const p = createLocalGpuProvider({ live: true, url: nothing.url, dialect: 'comfy' });
      const handle = await p.submit({ id: 'previews-only', kind: 'video', model: 'm', params, seed: 1, files });
      expect(await p.poll(handle)).toMatchObject({ state: 'failed', retryable: false, error: expect.stringMatching(/no output/) });
    } finally {
      await nothing.close();
    }
  });

  it('a graph the worker refuses is a final failure that names the node, and a loader that names a file nobody uploaded is one', async () => {
    const unfilled = { '5': { class_type: 'KSampler', inputs: { seed: '{{seed}}', steps: '{{not_filled}}' } }, '9': { class_type: 'SaveImage', inputs: { images: ['5', 0], filename_prefix: 'x' } } };
    await expect(provider.submit({ id: 'bad', kind: 'video', model: 'm', params: { workflow: unfilled }, seed: 1, files: {} })).rejects.toThrow(/not_filled/); // fillWorkflow, before any request
    const stray = { '1': { class_type: 'LoadVideo', inputs: { file: 'never-uploaded.mp4' } }, '9': { class_type: 'SaveImage', inputs: { images: ['1', 0], filename_prefix: 'x' } } };
    const err = await provider.submit({ id: 'stray', kind: 'video', model: 'm', params: { workflow: stray }, seed: 1, files: {} }).catch((e: unknown) => e as Error & { retryable: boolean; status: number });
    expect(err).toMatchObject({ retryable: false, status: 400 });
    expect(err.message).toMatch(/value_not_in_list/);
    expect(err.message).toMatch(/never-uploaded\.mp4/);
  });

  it('a run the worker reports as interrupted is a cancel and not a failure, and it is not retried', async () => {
    const stopped = await startFakeComfy({ interrupted: true, pollsUntilDone: 0 });
    try {
      const p = createLocalGpuProvider({ live: true, url: stopped.url, dialect: 'comfy' });
      const handle = await p.submit({ id: 'stop', kind: 'video', model: 'm', params: { workflow: { '9': { class_type: 'SaveImage', inputs: { images: ['9', 0], filename_prefix: 'x' } } } }, seed: 1, files: {} });
      const result = await p.poll(handle);
      expect(result).toMatchObject({ state: 'canceled', retryable: false, error: expect.stringMatching(/execution_interrupted/) });
      expect(result.outputs ?? []).toHaveLength(0);
    } finally {
      await stopped.close();
    }
  });

  it('a run the worker reports as failed is a failure, a finished run with nothing saved is one too, and cancel interrupts and clears', async () => {
    const broken = await startFakeComfy({ failWith: 'out of memory', pollsUntilDone: 0 });
    try {
      const p = createLocalGpuProvider({ live: true, url: broken.url, dialect: 'comfy' });
      const handle = await p.submit({ id: 'oom', kind: 'video', model: 'm', params: { workflow: { '9': { class_type: 'SaveImage', inputs: { images: ['9', 0], filename_prefix: 'x' } } } }, seed: 1, files: {} });
      expect(await p.poll(handle)).toMatchObject({ state: 'failed', retryable: false });
      await p.cancel!(handle);
      expect(broken.interrupts).toBe(1);
      expect(broken.queueClears).toBe(1);
    } finally {
      await broken.close();
    }
    const empty = await startFakeComfy({ frames: () => [], pollsUntilDone: 0 });
    try {
      const p = createLocalGpuProvider({ live: true, url: empty.url, dialect: 'comfy' });
      const handle = await p.submit({ id: 'none', kind: 'video', model: 'm', params: { workflow: { '9': { class_type: 'SaveImage', inputs: { images: ['9', 0], filename_prefix: 'x' } } } }, seed: 1, files: {} });
      expect(await p.poll(handle)).toMatchObject({ state: 'failed', retryable: false, error: expect.stringMatching(/no output/) });
    } finally {
      await empty.close();
    }
  });
});

describe('a ComfyUI job through the runner: cap, cache and log', () => {
  it('costs nothing, is submitted once, comes back from the cache the second time, and the log says so', async () => {
    const dir = await tmp();
    const server = await startFakeComfy({ pollsUntilDone: 1 });
    try {
      const providers = { 'local-gpu': createLocalGpuProvider({ live: true, url: server.url, dialect: 'comfy' }) };
      const open = () => Runner.open({ dir, providers, capUsd: 0.01, sleep: noSleep, pollIntervalMs: 0, backoffMs: 0 });
      const runner = await open();
      const ref = await runner.cache.put('ref.png', png(7, 7));
      const control = await runner.cache.put('control.mp4', mp4(7, 7));
      const stage = {
        id: 'restyle',
        async run(ctx: Parameters<Parameters<Runner['run']>[0][number]['run']>[0]) {
          const outs = await ctx.generate({ id: 'restyle-1', provider: 'local-gpu', kind: 'video', model: 'wan2.2-fun-control-5b', prompt: 'p', seed: 3, params, inputs: { ref_image: ref, control_video: control } });
          return Object.fromEntries(outs.map((a, i) => [`f${String(i).padStart(3, '0')}`, a]));
        },
      };
      const first = await runner.run([stage]);
      expect(first.ok).toBe(true);
      expect(first.totalUsd).toBe(0); // local: no cash cost, so a $0.01 cap is never the problem
      expect(first.stages[0]).toMatchObject({ status: 'ran', paidJobs: 1, cacheHits: 0, costUsd: 0 });
      expect(Object.keys(runner.outputsOf('restyle'))).toHaveLength(5);
      expect(server.prompts).toHaveLength(1);

      // a new runner on the same directory: the stage is resumed from state; another stage asking for the same job is a cache hit, not a second prompt
      const again = await open();
      const second = await again.run([stage, { ...stage, id: 'restyle-again' }]);
      expect(second.stages.map((s) => s.status)).toEqual(['resumed', 'ran']);
      expect(second.stages[1]).toMatchObject({ paidJobs: 0, cacheHits: 1 });
      expect(server.prompts).toHaveLength(1);
      const log = again.log.entries.map((e) => e.status);
      expect(log).toEqual(['succeeded', 'cache-hit']);
      expect(again.log.entries[0]).toMatchObject({ provider: 'local-gpu', model: 'wan2.2-fun-control-5b', seed: 3, costUsd: 0 });
      expect(again.log.entries[0]!.outputs).toHaveLength(5);
    } finally {
      await server.close();
    }
  });
});
