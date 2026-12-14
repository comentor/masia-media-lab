/**
 * The keys of the hosted models: every adapter names a provider the Keys panel knows, a key saved there is the one a run sends, a run
 * without one says which key is missing and where it goes, and the whole round (save, a bench on recorded answers, delete) leaves the
 * key nowhere in the working tree. The answers come from a server in this process: nothing is sent to a provider and nothing is billed.
 */
import { randomInt } from 'node:crypto';
import { lstat, mkdtemp, readFile, readdir, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { encodePng } from '@masia-media-lab/gen';
import { KEY_NAMES, PROJECT_ROOT, deleteKey, keysFile, saveKey } from '@masia-media-lab/keys';
import { adapterIds, adapterOf } from '../src/adapter.ts';
import { benchMain } from '../src/bench-cli.ts';
import { beautyVideo } from '../src/hosted.ts';
import { grey8Png, readControlPack, writeControlPack, type PackInput } from '../src/pack.ts';
import { runPass } from '../src/pass.ts';
import { pipelineReady, whyNoPipeline } from './env.ts';
import { recorded, type RecordedAnswer } from './recorded.ts';
import { keysTestRoot } from '../../keys/test/where.ts';

// every child process this file's code starts (ffmpeg, mostly): its command line and the environment it was given, if one was
const children = vi.hoisted(() => [] as Array<{ file: string; args: string[]; env: unknown }>);
vi.mock('node:child_process', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:child_process')>();
  const note = (file: unknown, args: unknown, options: unknown): void => {
    children.push({ file: String(file), args: Array.isArray(args) ? args.map(String) : [], env: (options as { env?: unknown } | undefined)?.env });
  };
  const spawn = ((file: string, args: readonly string[], options: object) => {
    note(file, args, options);
    return real.spawn(file, args, options);
  }) as typeof real.spawn;
  const spawnSync = ((file: string, args: readonly string[], options: object) => {
    note(file, args, options);
    return real.spawnSync(file, args, options);
  }) as typeof real.spawnSync;
  return { ...real, spawn, spawnSync };
});

const W = 192;
const H = 112;
const N = 9;
// made up at each run, so the only copy in the working tree is the one a leak would write (this file holds just the pattern)
const KEY = `recorded-replicate-key-${randomInt(1000, 10000)}`;
const NAME = 'REPLICATE_API_TOKEN';

function packInput(): PackInput {
  const frames: Uint8Array[] = [];
  const masks: Uint8Array[] = [];
  for (let k = 0; k < N; k += 1) {
    const rgba = new Uint8Array(W * H * 4);
    const ids = new Uint8Array(W * H);
    for (let y = 0; y < H; y += 1) {
      for (let x = 0; x < W; x += 1) {
        const inside = (x - 50 - 4 * k) ** 2 + (y - 56) ** 2 <= 24 * 24;
        rgba.set(inside ? [230, 80, 60, 255] : [10, 10, 30, 255], (y * W + x) * 4);
        ids[y * W + x] = inside ? 1 : 0;
      }
    }
    frames.push(encodePng({ width: W, height: H, data: rgba }));
    masks.push(grey8Png(W, H, ids));
  }
  return { engine: 'disc-2d', fps: 16, width: W, height: H, written: frames.map((_, i) => i), frames, masks, legend: [{ id: 0, name: 'sky' }] };
}

/** Every file under `dir` (links not followed, node_modules and .git skipped) that holds `needle`. */
async function filesHolding(dir: string, needle: string): Promise<string[]> {
  const hits: string[] = [];
  const bytes = Buffer.from(needle);
  const walk = async (at: string): Promise<void> => {
    for (const entry of await readdir(at, { withFileTypes: true })) {
      const path = join(at, entry.name);
      if (entry.isDirectory()) {
        if (entry.name !== 'node_modules' && entry.name !== '.git') await walk(path);
      } else if (entry.isFile() && (await readFile(path)).includes(bytes)) hits.push(path);
    }
  };
  await walk(dir);
  return hits;
}

let root: string;
let pack: string;
let saved: Record<string, string | undefined>;
beforeAll(async () => {
  root = await mkdtemp(join(keysTestRoot(), 'mml-neural-keys-'));
  pack = join(root, 'pack');
  await writeControlPack(pack, packInput());
  saved = { MML_KEYS_FILE: process.env['MML_KEYS_FILE'], [NAME]: process.env[NAME] };
  process.env['MML_KEYS_FILE'] = join(root, 'config', 'keys.json');
  delete process.env[NAME];
});
afterAll(async () => {
  for (const [k, v] of Object.entries(saved)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  await rm(root, { recursive: true, force: true });
});
afterEach(async () => {
  await rm(keysFile(), { force: true });
});

describe('the keys of the adapters', () => {
  it('every adapter that needs a key names a provider of the Keys panel', async () => {
    for (const id of await adapterIds()) {
      for (const name of (await adapterOf(id)).describe().needsEnv) expect(KEY_NAMES, `${id} needs ${name}`).toContain(name);
    }
  });

  it('a hosted model with no key says which one is missing and both places it can go, before anything is sent', async () => {
    const service = await recorded({});
    try {
      const err = await runPass({ pack, adapter: 'replicate', adapterConfig: { url: service.url, pollMs: 5 }, out: join(root, 'nokey'), seed: 1, video: false }).then(() => null, (e: unknown) => e as Error);
      expect(err?.message).toBe(`replicate: no key: set ${NAME} in the environment, or save it in the editor's Keys panel (pnpm dev, then ⋯ → Keys), which keeps it in ${keysFile()}`);
      expect(service.asked).toEqual([]);
    } finally {
      await service.close();
    }
  });
});

describe.skipIf(!pipelineReady(await whyNoPipeline()))('a key saved, a bench on recorded answers, the key deleted', () => {
  // the bench output goes inside the working tree (a git-ignored .work folder), so the search below would find a key written there
  const work = join(PROJECT_ROOT, 'neural', '.work', `keys-cycle-${process.pid}`);
  afterAll(async () => {
    await rm(work, { recursive: true, force: true });
  });

  it('sends the saved key, and leaves it in no file of the working tree, the bench output and the logs included', async () => {
    const file = keysFile();
    await saveKey(file, NAME, KEY);
    expect((await stat(file)).isFile()).toBe(true);

    const clip = await beautyVideo(await readControlPack(pack), 16, join(root, 'clip24.mp4'), 24);
    const answers: Record<string, RecordedAnswer[]> = {};
    const service = await recorded(answers);
    const base = service.url.replace(/\/v1$/, '');
    // a prediction answers with the clip's address, as a provider gives a link to its storage: fetched without the key
    Object.assign(answers, {
      'POST /v1/predictions': [{ status: 201, json: { id: 'p-1', status: 'starting' } }, { status: 201, json: { id: 'p-2', status: 'starting' } }],
      'GET /v1/predictions/p-1': [{ status: 200, json: { id: 'p-1', status: 'succeeded', output: `${base}/out/p.mp4`, metrics: { predict_time: 3 } } }],
      'GET /v1/predictions/p-2': [{ status: 200, json: { id: 'p-2', status: 'succeeded', output: `${base}/out/p.mp4`, metrics: { predict_time: 2 } } }],
      'GET /out/p.mp4': [{ status: 200, body: clip }],
    });
    const lines: string[] = [];
    children.length = 0;
    try {
      const code = await benchMain(
        ['--pack', pack, '--adapter', 'replicate', '--scene', 'disc', '--out', join(work, 'bench'), '--prompt', 'a disc', '--seed', '3', '--set', `url=${base}`, '--set', 'inlineMax=100000000', '--poll-ms', '5'],
        (line) => lines.push(line),
        (line) => lines.push(line),
      );
      expect(code, lines.join('\n')).toBe(0);
      // handed to the adapter, not put into the environment, a command line or a child's own environment
      expect(Object.values(process.env)).not.toContain(KEY);
      expect(children.length, 'the bench starts ffmpeg').toBeGreaterThan(0);
      for (const child of children) {
        expect(child.args.join(' ')).not.toContain(KEY);
        expect(JSON.stringify(child.env ?? {})).not.toContain(KEY);
      }
      const api = service.asked.filter((a) => a.what.includes(' /v1/'));
      expect(api.map((a) => a.what)).toEqual(['POST /v1/predictions', 'GET /v1/predictions/p-1', 'POST /v1/predictions', 'GET /v1/predictions/p-2']);
      expect(api.every((a) => a.auth === `Bearer ${KEY}`)).toBe(true);
      expect(service.asked.filter((a) => a.what === 'GET /out/p.mp4').map((a) => a.auth)).toEqual([undefined, undefined]);
    } finally {
      await service.close();
    }

    expect(await deleteKey(file, NAME)).toBe(true);
    await expect(lstat(file)).rejects.toThrow();
    expect(lines.join('\n')).not.toContain(KEY);
    expect(await filesHolding(root, KEY)).toEqual([]);
    expect((await readdir(join(work, 'bench'))).length).toBeGreaterThan(0);
    expect(await filesHolding(PROJECT_ROOT, KEY)).toEqual([]);
  });
});
