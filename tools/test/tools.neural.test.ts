import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { z } from 'zod';
import type { Artifact, NeuralPass, NeuralRun } from '../../neural/src/contract.ts';
import { JsonFileStore } from '../src/json-file-store.ts';
import { sceneParamsHash, type ArtifactSchema, type NeuralPassSchema } from '@masia-media-lab/spec';
import type { NeuralRunSchema } from '../src/neural.ts';
import { REGISTRY, callTool, type ToolResult } from '../src/index.ts';
import { film, seedScene } from './helpers';

// The tools take the film schema's records, and the neural package re-exports the same types: the three must say the same, or this file
// does not compile.
type DeepReadonly<T> = T extends readonly (infer U)[] ? readonly DeepReadonly<U>[] : T extends object ? { readonly [K in keyof T]: DeepReadonly<T[K]> } : T;
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
const contractHolds: [
  Same<DeepReadonly<z.infer<typeof ArtifactSchema>>, DeepReadonly<Artifact>>,
  Same<DeepReadonly<z.infer<typeof NeuralRunSchema>>, DeepReadonly<NeuralRun>>,
  Same<DeepReadonly<z.infer<typeof NeuralPassSchema>>, DeepReadonly<NeuralPass>>,
] = [true, true, true];

const registry = REGISTRY;

let dir: string;
let store: JsonFileStore;
const call = async (name: string, args: Record<string, unknown> = {}): Promise<ToolResult> => (await callTool(registry, name, args, { store, actor: 'test' })).result;
/** Preview, then apply with the preview's hash: what a careful caller does. */
const write = async (name: string, args: Record<string, unknown>): Promise<ToolResult> => {
  const preview = await call(name, args);
  if (preview.success !== true || preview['preview'] !== true) return preview;
  return call(name, { ...args, apply: true, planHash: preview['planHash'] });
};
const scene = async (id: string): Promise<Record<string, unknown> & { layers: { id: string; kind: string; src?: string; startMs: number; endMs: number }[] }> =>
  (await store.read()).spec.scenes.find((s) => s.id === id) as never;
const version = async (): Promise<number> => (await store.read()).version;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'mml-neural-tools-'));
  store = new JsonFileStore(join(dir, 'film.json'));
  await store.reset(film());
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const PACK = { id: 'city-pack', kind: 'data', title: 'The miniature flight, frames 0 to 80', src: 'packs/city-s1', sha256: 'a'.repeat(64) };
const run = (id: string, failed = 0, over: Partial<NeuralRun> = {}): NeuralRun => ({
  id,
  model: 'fake',
  seed: 7,
  video: `runs/${id}/output.mp4`,
  gates: {
    shape: { status: failed === 0 ? 'PASS' : 'FAIL', frames: 17, bar: 0.65, ownMargin: 0.1, failedFrames: failed, failedFramesRelative: failed, worstCorrelation: 0.71, worstFrame: 3, medianCorrelation: 0.86, reads: 'masks' },
    sky: { framesRead: 17, medianShare: 0.01, worstShare: 0.04, worstFrame: 9, framesOver: 0 },
    flicker: { status: 'SKIP', windows: 0, flickeringWindows: 0, strongestLevels: 0, pops: 0 },
  },
  ...over,
});
const attach = (): Promise<ToolResult> => write('studio_neural_attach', { scene: 's01', pass: 'p1', adapter: 'fake', controlPack: PACK });

describe('the schemas and the contract', () => {
  it('say the same (checked by the compiler)', () => {
    expect(contractHolds).toEqual([true, true, true]);
  });
});

describe('studio_neural_attach', () => {
  it('previews, then writes the artifact and the pass with the preview\'s hash', async () => {
    const preview = await call('studio_neural_attach', { scene: 's01', pass: 'p1', adapter: 'fake', controlPack: PACK });
    expect(preview).toMatchObject({ success: true, preview: true });
    expect(preview['changes']).toHaveLength(2);
    expect(await version()).toBe(0);
    expect(await call('studio_neural_attach', { scene: 's01', pass: 'p1', adapter: 'fake', controlPack: PACK, apply: true })).toMatchObject({ success: false, code: 'PLAN_REQUIRED' });
    const done = await call('studio_neural_attach', { scene: 's01', pass: 'p1', adapter: 'fake', controlPack: PACK, apply: true, planHash: preview['planHash'] });
    expect(done).toMatchObject({ success: true, draftVersion: 1 });
    const s = await scene('s01');
    expect(s['artifacts']).toEqual([PACK]);
    expect(s['neural']).toEqual([{ id: 'p1', adapter: 'fake', controlPack: 'city-pack', runs: [] }]);
  });

  it('takes an artifact the scene has by its id, and refuses what does not fit', async () => {
    await attach();
    expect(await write('studio_neural_attach', { scene: 's01', pass: 'p2', adapter: 'comfy-wan', controlPack: 'city-pack' })).toMatchObject({ success: true, draftVersion: 2 });
    expect(((await scene('s01'))['artifacts'] as unknown[]).length).toBe(1);
    expect(await call('studio_neural_attach', { scene: 's01', pass: 'p1', adapter: 'fake', controlPack: 'city-pack' })).toMatchObject({ success: false, code: 'ID_TAKEN' });
    expect(await call('studio_neural_attach', { scene: 's01', pass: 'p3', adapter: 'fake', controlPack: 'nope' })).toMatchObject({ success: false, code: 'BAD_ARGS' });
    expect(await call('studio_neural_attach', { scene: 's01', pass: 'p3', adapter: 'fake', controlPack: { ...PACK, src: 'elsewhere' } })).toMatchObject({ success: false, code: 'ID_TAKEN' });
    expect(await call('studio_neural_attach', { scene: 'zz', pass: 'p3', adapter: 'fake', controlPack: PACK })).toMatchObject({ success: false, code: 'SCENE_UNKNOWN' });
    expect(await call('studio_neural_attach', { scene: 's01', pass: 'Not An Id', adapter: 'fake', controlPack: PACK })).toMatchObject({ success: false });
    expect(await version()).toBe(2);
  });
});

describe('studio_neural_run_add', () => {
  it('adds a run\'s record and refuses a second one of the same id', async () => {
    await attach();
    expect(await write('studio_neural_run_add', { scene: 's01', pass: 'p1', run: run('fake-s7') })).toMatchObject({ success: true, draftVersion: 2 });
    expect((await scene('s01'))['neural']).toMatchObject([{ id: 'p1', runs: [run('fake-s7')] }]);
    expect(await call('studio_neural_run_add', { scene: 's01', pass: 'p1', run: run('fake-s7') })).toMatchObject({ success: false, code: 'ID_TAKEN' });
    expect(await call('studio_neural_run_add', { scene: 's01', pass: 'p9', run: run('fake-s8') })).toMatchObject({ success: false, code: 'BAD_ARGS' });
  });

  it('refuses a record whose status does not agree with its numbers', async () => {
    await attach();
    const liar = run('liar', 0);
    const shape = { ...liar.gates.shape, failedFrames: 4, failedFramesRelative: 2 };
    const r = await call('studio_neural_run_add', { scene: 's01', pass: 'p1', run: { ...liar, gates: { ...liar.gates, shape } } });
    expect(r.success).toBe(false);
    expect(r.message).toMatch(/status says PASS but 2 frames/);
    const half = { ...liar.gates.shape, ownMargin: null };
    expect((await call('studio_neural_run_add', { scene: 's01', pass: 'p1', run: { ...liar, gates: { ...liar.gates, shape: half } } })).message).toMatch(/both set or both null/);
    expect(await version()).toBe(1);
  });
});

describe('studio_neural_pick', () => {
  beforeEach(async () => {
    await attach();
    await write('studio_neural_run_add', { scene: 's01', pass: 'p1', run: run('a') });
    await write('studio_neural_run_add', { scene: 's01', pass: 'p1', run: run('b') });
    await write('studio_neural_run_add', { scene: 's01', pass: 'p1', run: run('bad', 5) });
  });

  it('makes the picked run the scene\'s video layer, over the whole scene', async () => {
    const r = await write('studio_neural_pick', { scene: 's01', pass: 'p1', run: 'a' });
    expect(r).toMatchObject({ success: true, draftVersion: 5 });
    const s = await scene('s01');
    expect(s.layers.at(-1)).toMatchObject({ id: 'neural-p1', kind: 'video', src: 'runs/a/output.mp4', startMs: 0, endMs: seedScene('s01').durMs });
    expect((s['neural'] as NeuralPass[])[0]!.pick).toBe('a');
  });

  it('points the same layer at the next pick, and writes nothing when the pick is already that', async () => {
    await write('studio_neural_pick', { scene: 's01', pass: 'p1', run: 'a' });
    await write('studio_neural_pick', { scene: 's01', pass: 'p1', run: 'b', startMs: 1000 });
    const s = await scene('s01');
    expect(s.layers.filter((l) => l.id === 'neural-p1')).toEqual([expect.objectContaining({ src: 'runs/b/output.mp4', startMs: 1000 })]);
    expect((s['neural'] as NeuralPass[])[0]!.pick).toBe('b');
    const v = await version();
    expect(await call('studio_neural_pick', { scene: 's01', pass: 'p1', run: 'b', startMs: 1000 })).toMatchObject({ success: true, changes: [] });
    expect(await version()).toBe(v);
  });

  it('refuses a run that failed the shape gate unless it is accepted, a layer that is not a video, and a window outside the scene', async () => {
    expect(await call('studio_neural_pick', { scene: 's01', pass: 'p1', run: 'bad' })).toMatchObject({ success: false, code: 'BAD_ARGS', details: { failedFrames: 5 } });
    expect(await write('studio_neural_pick', { scene: 's01', pass: 'p1', run: 'bad', acceptFailed: true })).toMatchObject({ success: true });
    expect(await call('studio_neural_pick', { scene: 's01', pass: 'p1', run: 'a', layerId: 'sky' })).toMatchObject({ success: false, code: 'NOT_VIDEO' });
    expect(await call('studio_neural_pick', { scene: 's01', pass: 'p1', run: 'zz' })).toMatchObject({ success: false, code: 'BAD_ARGS' });
    expect(await call('studio_neural_pick', { scene: 's01', pass: 'p1', run: 'a', layerId: 'other', endMs: seedScene('s01').durMs + 1 })).toMatchObject({ success: false, code: 'WINDOW_OUT_OF_SCENE' });
  });

  it('keeps the pass through an edit of another tool', async () => {
    await write('studio_neural_pick', { scene: 's01', pass: 'p1', run: 'a' });
    expect(await call('studio_scene_set', { scene: 's01', title: 'Renamed' })).toMatchObject({ success: true });
    const s = await scene('s01');
    expect(s['title']).toBe('Renamed');
    expect((s['neural'] as NeuralPass[])[0]).toMatchObject({ id: 'p1', pick: 'a' });
    expect(s['artifacts']).toEqual([PACK]);
  });
});

describe('studio_neural_get', () => {
  it('reads the passes, their runs and the layer that shows the pick', async () => {
    expect(await call('studio_neural_get')).toMatchObject({ success: true, scenes: [] });
    await attach();
    await write('studio_neural_run_add', { scene: 's01', pass: 'p1', run: run('a') });
    await write('studio_neural_pick', { scene: 's01', pass: 'p1', run: 'a' });
    const r = await call('studio_neural_get');
    expect(r.message).toMatch(/^1 neural pass with 1 run on 1 scene/);
    const now = sceneParamsHash((await store.read()).spec.scenes[0]!);
    expect(r['scenes']).toEqual([{ id: 's01', artifacts: [PACK], paramsHash: now, neural: [{ id: 'p1', adapter: 'fake', controlPack: 'city-pack', runs: [run('a')], pick: 'a', shownBy: 'neural-p1' }] }]);
    expect(await call('studio_neural_get', { scene: 's02' })).toMatchObject({ success: true, scenes: [{ id: 's02', artifacts: [], neural: [] }] });
    expect(await call('studio_neural_get', { scene: 'zz' })).toMatchObject({ success: false, code: 'SCENE_UNKNOWN' });
  });

  it('gives back what steered each run and which params the pack was rendered from, as they were written', async () => {
    const packRendered = { paramsHash: 'f00d'.repeat(4), draftVersion: 0 };
    expect(await write('studio_neural_attach', { scene: 's01', pass: 'p1', adapter: 'fake', controlPack: PACK, packRendered })).toMatchObject({ success: true });
    const edges = run('edges', 0, { control: 'edges' });
    const bare = run('bare', 0, { control: 'none' });
    expect(await write('studio_neural_run_add', { scene: 's01', pass: 'p1', run: edges })).toMatchObject({ success: true });
    const added = await write('studio_neural_run_add', { scene: 's01', pass: 'p1', run: bare });
    expect(added.message).toMatch(/control none/);
    expect(await write('studio_neural_run_add', { scene: 's01', pass: 'p1', run: run('plain') })).toMatchObject({ success: true });
    const pass = { id: 'p1', adapter: 'fake', controlPack: 'city-pack', packRendered, runs: [edges, bare, run('plain')] };
    expect((await scene('s01'))['neural']).toEqual([pass]);
    const now = sceneParamsHash((await store.read()).spec.scenes[0]!);
    // The pack was rendered from other params than the scene's now: the pass is stale.
    expect((await call('studio_neural_get', { scene: 's01' }))['scenes']).toEqual([{ id: 's01', artifacts: [PACK], paramsHash: now, neural: [{ ...pass, stale: true }] }]);
    expect('control' in (pass.runs[2] as object)).toBe(false);
    // Empty is refused; a pass without packRendered stays without it.
    expect(await call('studio_neural_run_add', { scene: 's01', pass: 'p1', run: run('blank', 0, { control: '' }) })).toMatchObject({ success: false });
    expect(await call('studio_neural_attach', { scene: 's01', pass: 'p2', adapter: 'fake', controlPack: 'city-pack', packRendered: { paramsHash: '' } })).toMatchObject({ success: false });
    await write('studio_neural_attach', { scene: 's01', pass: 'p2', adapter: 'fake', controlPack: 'city-pack' });
    expect(((await scene('s01'))['neural'] as NeuralPass[])[1]).toEqual({ id: 'p2', adapter: 'fake', controlPack: 'city-pack', runs: [] });
    // A pack rendered from the params the scene has now is not stale; a pass that does not say is not called either.
    await write('studio_neural_attach', { scene: 's01', pass: 'p3', adapter: 'fake', controlPack: 'city-pack', packRendered: { paramsHash: now } });
    const read = (await call('studio_neural_get', { scene: 's01' }))['scenes'] as { neural: Record<string, unknown>[] }[];
    expect(read[0]!.neural.map((p) => [p['id'], p['stale']])).toEqual([['p1', true], ['p2', undefined], ['p3', false]]);
  });
});
