import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cachedAssetPath, type Asset } from '@masia-media-lab/blender/assets';
import { LAB_ASSETS_PATH } from '../src/lab-assets';
import { createEditorServer, type EditorServer } from '../src/server';
import { VIEWERS_PATH, worldExplorers } from '../src/viewers';
import { bench, type Bench } from './helpers';

/**
 * `/lab-assets/`: a large asset a workspace package lists, served by the editor from the lab's asset cache, fetched into it first
 * when it is not there (the World explorer reads the 52.8 MB world model this way). A folder of its own stands in for the lab: one
 * package listing one small file, an empty cache, and a fetch the test holds in its hand.
 */
const BYTES = Buffer.from(Array.from({ length: 300_000 }, (_, i) => (i * 7919) % 251));
const SHA = createHash('sha256').update(BYTES).digest('hex');
const ASSET: Asset = {
  id: 'thing',
  url: `https://media.masia.to/lab/pack/${SHA.slice(0, 12)}-thing.glb`,
  sha256: SHA,
  bytes: BYTES.byteLength,
  license: 'CC0-1.0',
  source: 'made by the test',
  note: '',
};
const KEY = `pack/${SHA.slice(0, 12)}-thing.glb`;

/** A fetch whose answer comes when the test says: a body it feeds by hand, or a failure. */
function heldFetch() {
  const calls: string[] = [];
  let answer: { ok: (r: Response) => void; no: (e: Error) => void } | null = null;
  let body: ReadableStreamDefaultController<Uint8Array> | null = null;
  const impl = ((url: string | URL | Request) => {
    calls.push(String(url));
    return new Promise<Response>((ok, no) => {
      answer = { ok, no };
    });
  }) as typeof fetch;
  return {
    impl,
    calls,
    /** Wait until the server has called it `n` times (it stats the cache first). */
    asked: async (n: number): Promise<void> => {
      for (let i = 0; i < 200 && calls.length < n; i++) await new Promise((ok) => setTimeout(ok, 10));
      expect(calls).toHaveLength(n);
    },
    respond: () => answer!.ok(new Response(new ReadableStream<Uint8Array>({ start: (c) => void (body = c) }), { status: 200, headers: { 'content-length': String(BYTES.byteLength) } })),
    push: (chunk: Uint8Array | null) => (chunk ? body!.enqueue(chunk) : body!.close()),
    fail: (err: Error) => answer!.no(err),
  };
}

describe('the lab assets the editor serves', () => {
  let b: Bench;
  let srv: EditorServer | undefined;
  let repo: string;
  let cache: string;

  beforeEach(async () => {
    b = await bench();
    repo = await mkdtemp(join(tmpdir(), 'lab-assets-'));
    cache = join(repo, '.cache');
    await writeFile(join(repo, 'pnpm-workspace.yaml'), 'packages:\n  - "pack"\n  - "bad"\n');
    for (const d of ['pack', 'bad']) await mkdir(join(repo, d));
    await writeFile(join(repo, 'pack', 'package.json'), JSON.stringify({ name: '@lab/pack' }));
    await writeFile(join(repo, 'pack', 'assets.json'), JSON.stringify([ASSET]));
    await writeFile(join(repo, 'bad', 'package.json'), JSON.stringify({ name: '@lab/bad' }));
    await writeFile(join(repo, 'bad', 'assets.json'), '[{"id":"no"}]');
  });
  afterEach(async () => {
    await srv?.close();
    srv = undefined;
    await b.cleanup();
    await rm(repo, { recursive: true, force: true });
  });

  const start = async (fetchImpl?: typeof fetch): Promise<void> => {
    srv = await createEditorServer({ store: b.store, agent: null, viewersRepo: repo, assetsCacheDir: cache, ...(fetchImpl ? { assetsFetch: fetchImpl } : {}) });
  };
  const get = (rest: string): Promise<Response> => fetch(`http://127.0.0.1:${srv!.port}${LAB_ASSETS_PATH}${rest}`);
  /** Ask until the answer is not 202 (the page asks every 400 ms; the test faster). */
  const until = async (pred: (r: Response) => boolean | Promise<boolean>): Promise<Response> => {
    for (let i = 0; i < 200; i++) {
      const r = await get(KEY);
      if (await pred(r)) return r;
      await r.arrayBuffer();
      await new Promise((ok) => setTimeout(ok, 20));
    }
    throw new Error('no answer of the kind asked for');
  };

  it('serves a cached asset with its length, without the network', async () => {
    const f = heldFetch();
    await start(f.impl);
    await mkdir(resolve(cachedAssetPath(ASSET, cache), '..'), { recursive: true });
    await writeFile(cachedAssetPath(ASSET, cache), BYTES);
    const r = await get(KEY);
    expect(r.status).toBe(200);
    expect(r.headers.get('content-type')).toBe('model/gltf-binary');
    expect(r.headers.get('content-length')).toBe(String(BYTES.byteLength));
    expect(Buffer.from(await r.arrayBuffer()).equals(BYTES)).toBe(true);
    expect(f.calls).toEqual([]);
  });

  it('fetches a missing asset into the cache once, saying how far it is, then serves it', async () => {
    const f = heldFetch();
    await start(f.impl);
    const first = await get(KEY);
    expect(first.status).toBe(202);
    expect(await first.json()).toEqual({ state: 'fetching', loaded: 0, total: BYTES.byteLength });
    // a second page asking meanwhile does not start a second download
    expect((await get(KEY)).status).toBe(202);
    await f.asked(1);
    f.respond();
    f.push(BYTES.subarray(0, 100_000));
    const half = await until(async (r) => r.status === 202 && ((await r.clone().json()) as { loaded: number }).loaded > 0);
    expect(await half.json()).toEqual({ state: 'fetching', loaded: 100_000, total: BYTES.byteLength });
    f.push(BYTES.subarray(100_000));
    f.push(null);
    const done = await until((r) => r.status !== 202);
    expect(done.status).toBe(200);
    expect(Buffer.from(await done.arrayBuffer()).equals(BYTES)).toBe(true);
    expect(f.calls).toEqual([ASSET.url]);
  });

  it('says once why a fetch failed, and tries again on the next request', async () => {
    const f = heldFetch();
    await start(f.impl);
    expect((await get(KEY)).status).toBe(202);
    await f.asked(1);
    f.fail(new TypeError('fetch failed'));
    const failed = await until((r) => r.status !== 202);
    expect(failed.status).toBe(502);
    const body = (await failed.json()) as { state: string; error: string };
    expect(body.state).toBe('failed');
    expect(body.error).toBe(`thing: GET ${ASSET.url} failed (fetch failed)`);
    expect((await get(KEY)).status).toBe(202);
    await f.asked(2);
  });

  it('answers 404 for a key no manifest lists, and 400 for a path that does not decode', async () => {
    await start(heldFetch().impl);
    expect((await get('pack/000000000000-thing.glb')).status).toBe(404);
    expect((await get('%2e%2e%2f%2e%2e%2fsecret.txt')).status).toBe(404);
    expect((await get('pack/%E0%A4%A')).status).toBe(400);
  });
});

describe('the world explorers the viewers declare', () => {
  it('in this lab: the island viewer explores the Blender scene island, for the layers the island generator draws', () => {
    const lab = resolve(__dirname, '..', '..');
    expect(worldExplorers(lab)).toEqual({ island: { href: `${VIEWERS_PATH}island/world.html`, generators: ['island'] } });
  });
});
