import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ASSET_BASE_URL, assetsManifestSchema, fetchAsset, readManifest, type Asset } from '../src/assets.ts';

const bytes = Buffer.from('a small stand-in for a large file\n');
const sha = createHash('sha256').update(bytes).digest('hex');
const asset = (over: Partial<Asset> = {}): Asset => ({
  id: 'thing', url: `${ASSET_BASE_URL}blender/${sha.slice(0, 12)}-thing.bin`, sha256: sha, bytes: bytes.length,
  license: 'MIT', source: 'test', note: '', ...over,
});

let dir: string;
let local: string;
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'mml-assets-'));
  local = join(dir, 'bucket');
  await mkdir(join(local, 'lab', 'blender'), { recursive: true });
  await writeFile(join(local, 'lab', 'blender', `${sha.slice(0, 12)}-thing.bin`), bytes);
});
afterAll(() => rm(dir, { recursive: true, force: true }));

describe('assets manifest', () => {
  it('accepts the package manifest, every file at its sha-named url', async () => {
    const list = await readManifest();
    expect(list.length).toBeGreaterThan(0);
    for (const a of list) expect(a.url.startsWith(`${ASSET_BASE_URL}blender/${a.sha256.slice(0, 12)}-`)).toBe(true);
    expect(list.find((a) => a.id === 'island-world')?.license).toMatch(/Copernicus/);
  });

  it('refuses entries it could not check or place', () => {
    const ok = (l: unknown) => assetsManifestSchema.safeParse(l).success;
    expect(ok([asset()])).toBe(true);
    expect(ok([asset(), asset()])).toBe(false);                                         // one id twice
    expect(ok([asset({ sha256: sha.toUpperCase() })])).toBe(false);
    expect(ok([asset({ url: `https://elsewhere.example/${sha.slice(0, 12)}-thing.bin` })])).toBe(false);
    expect(ok([asset({ url: `${ASSET_BASE_URL}blender/000000000000-thing.bin` })])).toBe(false); // the url names another file
    expect(ok([asset({ bytes: 0 })])).toBe(false);
    expect(ok([{ ...asset(), extra: 1 }])).toBe(false);
  });
});

describe('fetchAsset (no network: MML_ASSETS_DIR layout and an injected fetch)', () => {
  it('copies from the local bucket folder, checks the hash, then serves the cache', async () => {
    const cacheDir = join(dir, 'cache1');
    const lines: string[] = [];
    const p = await fetchAsset(asset(), { cacheDir, localDir: local, log: (l) => lines.push(l) });
    expect(await readFile(p)).toEqual(bytes);
    await fetchAsset(asset(), { cacheDir, localDir: local, log: (l) => lines.push(l) });
    expect(lines).toEqual([expect.stringMatching(/^fetched thing/), 'ok      thing (cached)']);
  });

  it('fails on a hash mismatch and leaves nothing behind', async () => {
    const cacheDir = join(dir, 'cache2');
    const wrong = asset({ sha256: 'f'.repeat(12) + sha.slice(12), url: `${ASSET_BASE_URL}blender/ffffffffffff-thing.bin` });
    await mkdir(join(local, 'lab', 'blender'), { recursive: true });
    await writeFile(join(local, 'lab', 'blender', 'ffffffffffff-thing.bin'), bytes);
    await expect(fetchAsset(wrong, { cacheDir, localDir: local })).rejects.toThrow(/sha256 .* expects/);
    expect(existsSync(join(cacheDir, 'blender', 'ffffffffffff-thing.bin'))).toBe(false);
    expect(existsSync(join(cacheDir, 'blender', 'ffffffffffff-thing.bin.part'))).toBe(false);
  });

  it('replaces a damaged cached copy', async () => {
    const cacheDir = join(dir, 'cache3');
    const p = await fetchAsset(asset(), { cacheDir, localDir: local });
    await writeFile(p, 'damaged');
    await fetchAsset(asset(), { cacheDir, localDir: local });
    expect(await readFile(p)).toEqual(bytes);
  });

  it('downloads from the url when no local folder is given', async () => {
    const cacheDir = join(dir, 'cache4');
    const urls: string[] = [];
    const fake = (async (u: string) => {
      urls.push(u);
      return new Response(bytes);
    }) as unknown as typeof fetch;
    await fetchAsset(asset(), { cacheDir, localDir: '', fetchImpl: fake });
    expect(urls).toEqual([asset().url]);
    const bad = (async () => new Response('nope', { status: 404 })) as unknown as typeof fetch;
    await expect(fetchAsset(asset({ id: 'other' }), { cacheDir: join(dir, 'cache5'), localDir: '', fetchImpl: bad })).rejects.toThrow(/answered 404/);
  });

  it('reports the bytes written as a download arrives, and names the cause when there is no network', async () => {
    const cacheDir = join(dir, 'cache7');
    const half = bytes.length >> 1;
    const chunked = (async () =>
      new Response(
        new ReadableStream({
          start(c) {
            c.enqueue(new Uint8Array(bytes.subarray(0, half)));
            c.enqueue(new Uint8Array(bytes.subarray(half)));
            c.close();
          },
        }),
      )) as unknown as typeof fetch;
    const seen: [number, number][] = [];
    const p = await fetchAsset(asset(), { cacheDir, localDir: '', fetchImpl: chunked, progress: (l, t) => seen.push([l, t]) });
    expect(seen).toEqual([[half, bytes.length], [bytes.length, bytes.length]]);
    expect(await readFile(p)).toEqual(bytes);
    const offline = (async () => {
      throw new TypeError('fetch failed', { cause: new Error('getaddrinfo ENOTFOUND media.masia.to') });
    }) as unknown as typeof fetch;
    await expect(fetchAsset(asset({ id: 'away' }), { cacheDir: join(dir, 'cache8'), localDir: '', fetchImpl: offline })).rejects.toThrow(/away: GET .* failed \(fetch failed: getaddrinfo ENOTFOUND/);
  });

  it('says so when MML_ASSETS_DIR lacks the file', async () => {
    await expect(fetchAsset(asset({ id: 'x' }), { cacheDir: join(dir, 'cache6'), localDir: join(dir, 'empty') })).rejects.toThrow(/MML_ASSETS_DIR is set but/);
  });
});
