import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CostCap } from '../src/budget.ts';
import { CacheCorrupt, ContentCache } from '../src/cache.ts';
import { isFakeClip, packFakeClip, unpackFakeClip } from '../src/frames.ts';
import { canonical, keyOf, roundUsd, sha256 } from '../src/hash.ts';
import { GenerationLog } from '../src/log.ts';
import { decodePng, encodePng, splitPngStream } from '../src/png.ts';
import { UnknownPrice, billedSeconds, estimateFromTable } from '../src/prices.ts';
import { ridgeFrame } from '../src/synthetic.ts';
import { CostCapExceeded } from '../src/types.ts';
import { Runner } from '../src/runner.ts';
import { cleanupTmp, tmp } from './helpers.ts';

cleanupTmp();

describe('canonical hashing', () => {
  it('ignores key order and undefined members, keeps array order', () => {
    expect(canonical({ b: 1, a: [2, 1], c: undefined })).toBe('{"a":[2,1],"b":1}');
    expect(keyOf({ x: 1, y: 2 })).toBe(keyOf({ y: 2, x: 1 }));
    expect(keyOf({ x: [1, 2] })).not.toBe(keyOf({ x: [2, 1] }));
  });

  it('refuses numbers that have no JSON form', () => {
    expect(() => canonical({ seed: Number.NaN })).toThrow();
    expect(() => canonical(Number.POSITIVE_INFINITY)).toThrow();
  });

  it('hashes bytes with sha256', () => {
    expect(sha256('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    expect(sha256(new TextEncoder().encode('abc'))).toBe(sha256('abc'));
  });

  it('sums money without float noise', () => {
    expect(roundUsd(0.1 + 0.2)).toBe(0.3);
    expect(roundUsd(0.168 * 5)).toBe(0.84);
  });
});

describe('content cache', () => {
  it('stores bytes under their hash and reads them back', async () => {
    const cache = new ContentCache(join(await tmp(), 'c'));
    const a = await cache.put('a.bin', new Uint8Array([1, 2, 3]));
    expect(a).toEqual({ name: 'a.bin', sha256: sha256(new Uint8Array([1, 2, 3])), bytes: 3 });
    expect(await cache.has(a.sha256)).toBe(true);
    expect(Array.from(await cache.get(a.sha256))).toEqual([1, 2, 3]);
    const same = await cache.put('other-name.bin', new Uint8Array([1, 2, 3]));
    expect(same.sha256).toBe(a.sha256); // one blob, whatever it is called
  });

  it('notices a blob that no longer matches its name', async () => {
    const dir = join(await tmp(), 'c');
    const cache = new ContentCache(dir);
    const a = await cache.put('a.bin', new Uint8Array([1, 2, 3]));
    await writeFile(join(dir, 'objects', a.sha256.slice(0, 2), a.sha256.slice(2)), new Uint8Array([9, 9, 9]));
    await expect(cache.get(a.sha256)).rejects.toBeInstanceOf(CacheCorrupt);
  });

  it('answers a job lookup only while every output blob is still there', async () => {
    const dir = join(await tmp(), 'c');
    const cache = new ContentCache(dir);
    const a = await cache.put('a.bin', new Uint8Array([7]));
    await cache.record('k1', [a]);
    expect(await cache.lookup('k1')).toEqual([a]);
    expect(await cache.lookup('nope')).toBeNull();
    await rm(join(dir, 'objects', a.sha256.slice(0, 2)), { recursive: true });
    expect(await cache.lookup('k1')).toBeNull();
    await cache.record('k2', [a]);
    await cache.forget('k2');
    expect(await cache.lookup('k2')).toBeNull();
  });
});

describe('cost cap', () => {
  it('counts spent plus in-flight against the cap', () => {
    const cap = new CostCap(3, 1);
    const a = cap.reserve('a', 1);
    cap.reserve('b', 1);
    expect(cap.inFlightUsd).toBe(2);
    expect(() => cap.reserve('c', 0.5)).toThrow(CostCapExceeded);
    cap.settle(a, 0); // a failed for free: its dollar is available again
    expect(cap.spentUsd).toBe(1);
    expect(cap.reserve('c', 1).usd).toBe(1);
  });

  it('refuses an amount that is not a finite, non-negative number, and stays what it was', () => {
    const cap = new CostCap(5);
    for (const bad of [Number.NaN, -1, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) expect(() => cap.reserve('x', bad), String(bad)).toThrow(RangeError);
    expect(cap.inFlightUsd).toBe(0);
    expect(cap.reserve('fits', 5).usd).toBe(5); // a refused amount neither poisoned the sum nor raised the limit
    expect(() => cap.reserve('more', 0.01)).toThrow(CostCapExceeded);
  });

  it('will not start with a cap or a spent total that is not a number', () => {
    expect(() => new CostCap(Number.NaN)).toThrow(RangeError);
    expect(() => new CostCap(-1)).toThrow(RangeError);
    expect(() => new CostCap(5, Number.NaN)).toThrow(RangeError);
    expect(new CostCap(0).capUsd).toBe(0);
  });

  it('books the reserved amount when a job settles at an amount that is not a number', () => {
    const cap = new CostCap(5);
    cap.settle(cap.reserve('a', 2), Number.NaN);
    expect(cap.spentUsd).toBe(2);
    expect(cap.inFlightUsd).toBe(0);
    expect(() => cap.reserve('b', 3.01)).toThrow(CostCapExceeded);
  });

  it('says what it refused and why', () => {
    const cap = new CostCap(1);
    try {
      cap.reserve('big', 1.5);
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(CostCapExceeded);
      expect((err as Error).message).toContain('big');
      expect((err as Error).message).toContain('job not started');
    }
  });
});

describe('generation log file', () => {
  it('survives a restart and recomputes the total from its entries', async () => {
    const file = join(await tmp(), 'log', 'generation-log.json');
    const log = await GenerationLog.open(file, 'about', 5);
    const entry = (id: string, costUsd: number) => ({ id, stage: 's', provider: 'p', model: 'm', kind: 'video', status: 'succeeded' as const, attempt: 1, seed: null, params: {}, inputs: {}, outputs: [], estimatedUsd: costUsd, costUsd, durationMs: 1, jobKey: 'k', at: new Date().toISOString() });
    await log.append(entry('a', 0.1));
    await log.append(entry('b', 0.2));
    expect(log.totalUsd).toBe(0.3);
    const again = await GenerationLog.open(file, 'ignored', 9);
    expect(again.entries).toHaveLength(2);
    expect(again.totalUsd).toBe(0.3);
    expect(JSON.parse(await readFile(file, 'utf8')).about).toBe('about');
  });
});

describe('a generation log whose write failed', () => {
  const entry = (id: string, costUsd: number) => ({ id, stage: 's', provider: 'p', model: 'm', kind: 'video', status: 'succeeded' as const, attempt: 1, seed: null, params: {}, inputs: {}, outputs: [], estimatedUsd: costUsd, costUsd, durationMs: 1, jobKey: 'k', at: 'now' });

  it('fails that append only: the next one is written, with the entry the failed one left behind', async () => {
    const file = join(await tmp(), 'generation-log.json');
    const log = await GenerationLog.open(file, 'about', 5);
    await log.append(entry('a', 0.1));
    await mkdir(`${file}.tmp`); // the temp file's name is taken by a folder, so this write cannot happen
    await expect(log.append(entry('b', 0.2))).rejects.toThrow();
    await rm(`${file}.tmp`, { recursive: true });
    await log.append(entry('c', 0.3));
    const saved = JSON.parse(await readFile(file, 'utf8')) as { entries: Array<{ id: string }>; totalUsd: number };
    expect(saved.entries.map((e) => e.id)).toEqual(['a', 'b', 'c']);
    expect(saved.totalUsd).toBe(0.6);
  });

  it('keeps appends that were queued behind a failing one going', async () => {
    const file = join(await tmp(), 'generation-log.json');
    const log = await GenerationLog.open(file, 'about', 5);
    await mkdir(`${file}.tmp`);
    const first = log.append(entry('a', 0.1));
    const second = log.append(entry('b', 0.2));
    await expect(first).rejects.toThrow();
    await expect(second).rejects.toThrow();
    await rm(`${file}.tmp`, { recursive: true });
    await log.append(entry('c', 0.3));
    expect(JSON.parse(await readFile(file, 'utf8')).entries).toHaveLength(3);
  });
});

describe('a generation log that cannot be read', () => {
  /** The log holds the money already spent. Starting from an empty one would reset the cap, and overwrite the file. */
  const refuses = async (file: string, text: string | null) => {
    if (text !== null) await writeFile(file, text);
    await expect(GenerationLog.open(file, 'about', 5)).rejects.toThrow(/generation log/);
  };

  it('starts fresh only when there is no file', async () => {
    const log = await GenerationLog.open(join(await tmp(), 'generation-log.json'), 'about', 5);
    expect(log.totalUsd).toBe(0);
    expect(log.entries).toHaveLength(0);
  });

  it('is not replaced by an empty one when it is half written or not JSON, and the file is left as it is', async () => {
    const file = join(await tmp(), 'generation-log.json');
    await refuses(file, '{"about": "x", "entries": [{"id": "a"');
    expect(await readFile(file, 'utf8')).toBe('{"about": "x", "entries": [{"id": "a"');
  });

  it('is not replaced when it is JSON of another shape', async () => {
    const dir = await tmp();
    for (const [i, text] of ['null', '[]', '{}', '{"entries": 3}', '{"entries": [{"id": "a"}]}'].entries()) await refuses(join(dir, `log-${i}.json`), text);
  });

  it('is not replaced when it cannot be read for another reason than being absent', async () => {
    const file = join(await tmp(), 'generation-log.json');
    await mkdir(file); // reading a directory fails with EISDIR on every platform
    await refuses(file, null);
  });

  it('stops a runner from opening, so the cap cannot be reset by a damaged log', async () => {
    const dir = await tmp();
    await writeFile(join(dir, 'generation-log.json'), '{"entries": [');
    await expect(Runner.open({ dir, providers: {}, capUsd: 5 })).rejects.toThrow(/generation log/);
  });

  it('counts the money of its entries, not the total it says it holds', async () => {
    const file = join(await tmp(), 'generation-log.json');
    const entry = (id: string, costUsd: number) => ({ id, stage: 's', provider: 'p', model: 'm', kind: 'video', status: 'succeeded', attempt: 1, seed: null, params: {}, inputs: {}, outputs: [], estimatedUsd: costUsd, costUsd, durationMs: 1, jobKey: 'k', at: 'now' });
    await writeFile(file, JSON.stringify({ about: 'a', capUsd: 5, totalUsd: 0, entries: [entry('a', 1.5), entry('b', 2)] }));
    expect((await GenerationLog.open(file, 'a', 5)).totalUsd).toBe(3.5);
  });
});

describe('price table', () => {
  it('prices hosted video by the second of output', () => {
    expect(estimateFromTable({ model: 'kwaivgi/kling-v3-video', params: { mode: 'standard' }, outputSeconds: 5 }).usd).toBe(0.84);
    expect(estimateFromTable({ model: 'kwaivgi/kling-v3-video', params: { mode: 'pro' }, outputSeconds: 5 }).usd).toBe(1.12);
    expect(estimateFromTable({ model: 'bytedance/seedance-1.5-pro', params: {}, outputSeconds: 5 }).usd).toBe(0.13);
    expect(estimateFromTable({ model: 'wan-video/wan-2.7-i2v', params: { duration: 5 } }).usd).toBe(0.5);
  });

  it('bills whole seconds inside the model\'s range', () => {
    expect(billedSeconds('kwaivgi/kling-v3-video', 4.2)).toBe(5);
    expect(billedSeconds('kwaivgi/kling-v3-video', 1)).toBe(3);
    expect(billedSeconds('kwaivgi/kling-v3-video', 40)).toBe(15);
    expect(billedSeconds('kwaivgi/kling-v3-video', 5)).toBe(5);
  });

  it('reads a duration given as a string of seconds, and refuses one it cannot read', () => {
    const model = 'kwaivgi/kling-v3-video';
    for (const duration of ['5', '5s', ' 5 s ']) expect(estimateFromTable({ model, params: { duration } }).usd, duration).toBe(0.84);
    for (const duration of ['five', '', '5 seconds', '-5', 'NaN']) expect(() => estimateFromTable({ model, params: { duration } }), duration).toThrow(/duration/);
    expect(() => estimateFromTable({ model, params: { duration: Number.NaN } })).toThrow(/duration/);
    expect(() => estimateFromTable({ model, params: {}, outputSeconds: Number.NaN })).toThrow(/seconds/);
    expect(estimateFromTable({ model, params: {} }).usd).toBe(0.504); // no duration at all: the model's minimum, as before
  });

  it('prices images and mattes flat, a local model at nothing, and refuses a model it does not know', () => {
    expect(estimateFromTable({ model: 'google/nano-banana-pro', params: {} }).usd).toBe(0.15);
    expect(estimateFromTable({ model: 'local/rife-4.25', params: {} }).usd).toBe(0);
    expect(() => estimateFromTable({ model: 'acme/unknown', params: {} })).toThrow(UnknownPrice);
    expect(estimateFromTable({ model: 'acme/unknown', params: {}, estimateUsd: 0.4 }).usd).toBe(0.4);
  });
});

describe('PNG codec', () => {
  it('round-trips pixels exactly', () => {
    const img = ridgeFrame({ width: 97, height: 53, seed: 5, noise: 12 });
    const back = decodePng(encodePng(img));
    expect(back.width).toBe(97);
    expect(back.height).toBe(53);
    expect(Buffer.compare(Buffer.from(back.data), Buffer.from(img.data))).toBe(0);
  });

  it('encodes the same bytes every time', () => {
    const img = ridgeFrame({ width: 64, height: 36, seed: 1 });
    expect(sha256(encodePng(img))).toBe(sha256(encodePng(img)));
  });

  it('splits back-to-back files, as ffmpeg writes them to a pipe', () => {
    const frames = [1, 2, 3].map((seed) => encodePng(ridgeFrame({ width: 40, height: 30, seed })));
    const stream = new Uint8Array(frames.reduce((n, f) => n + f.length, 0));
    let at = 0;
    for (const f of frames) { stream.set(f, at); at += f.length; }
    const parts = splitPngStream(stream);
    expect(parts).toHaveLength(3);
    parts.forEach((p, i) => expect(sha256(p)).toBe(sha256(frames[i] as Uint8Array)));
  });

  it('rejects something that is not a PNG', () => {
    expect(() => decodePng(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9]))).toThrow();
  });

  it('packs frames into the offline clip container and back', () => {
    const frames = [1, 2].map((seed) => ridgeFrame({ width: 32, height: 18, seed }));
    const clip = packFakeClip(frames);
    expect(isFakeClip(clip)).toBe(true);
    expect(isFakeClip(new Uint8Array([0, 0, 0, 0, 0, 0, 0, 0, 0]))).toBe(false);
    const back = unpackFakeClip(clip);
    expect(back).toHaveLength(2);
    expect(Buffer.compare(Buffer.from(back[1]!.data), Buffer.from(frames[1]!.data))).toBe(0);
  });
});
