import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { flightKeysFromSrc, flightSampler, flightSeconds, layerAdd, validate, type FilmSpec, type FlightKeys } from '@masia-media-lab/spec';
import { MAX_DESCRIPTION_CHARS, REGISTRY, editKeys, registerFlightWorld, registerSceneRenderer, type FlightWorld } from '../src/index.ts';
import { bench, film, type Bench } from './helpers';

/** The short film with a parked island layer `isle` on s01 for six seconds, so the film is at draft version 1. */
function withIsland(): FilmSpec {
  const one = layerAdd(film(), { sceneId: 's01', layer: { id: 'isle', kind: 'procedural', generator: 'island', params: {}, startMs: 0, endMs: 6_000, parked: true } }, { expectedDraftVersion: 0 });
  if (!one.ok) throw new Error(one.message);
  return one.spec;
}

/** A flat world with a 100 m hill at the origin: the clearance is the eye's height over the ground under it. */
const ground = (x: number, z: number): number => (Math.hypot(x, z) < 200 ? 100 : 0);
const OWN: FlightKeys = {
  version: 1,
  scene: 'island',
  interpolation: 'hermite',
  keys: [
    { at: 0, eye: [-1000, 200, 0], look: [0, 0, 0] },
    { at: 5, eye: [0, 300, 0], look: [500, 0, 0] },
    { at: 10, eye: [1000, 200, 0], look: [2000, 0, 0] },
  ],
};
const fakeWorld: FlightWorld = {
  minClearanceM: 60,
  floor: 'the ground under the eye',
  ownKeys: () => structuredClone(OWN),
  low: (_params, keys) => {
    const at = flightSampler(keys, 40);
    let low = { t: 0, eye: [0, 0, 0] as const as readonly [number, number, number], clearanceM: Infinity };
    for (let i = 0; i <= flightSeconds(keys) * 10; i++) {
      const { eye } = at(i / 10);
      const c = eye[1] - ground(eye[0], eye[2]);
      if (c < low.clearanceM) low = { t: i / 10, eye, clearanceM: c };
    }
    return low;
  },
  timing: () => 'A layer second s plays path second s.',
  marks: () => ({ marks: [{ name: 'summit', at: [0, 100, 0], note: 'the hill' }], notes: ['no lake'] }),
};

let b: Bench;
let undo: Array<() => void> = [];
beforeEach(async () => {
  b = await bench(withIsland());
});
afterEach(async () => {
  for (const u of undo) u();
  undo = [];
  await b.cleanup();
});

const isle = async () => (await b.spec()).scenes[0]!.layers.find((l) => l.id === 'isle')!;
const pathKeys = async (): Promise<FlightKeys | null> => {
  const s = (await b.spec()).scenes[0]!;
  const a = (s.artifacts ?? []).find((x) => x.id === 'path-isle');
  return a ? flightKeysFromSrc(a.src) : null;
};
const errors = async (): Promise<string[]> => validate(await b.spec()).filter((p) => p.severity === 'error').map((p) => p.message);

/** Preview, then apply with the preview's hash. */
async function applied(name: string, args: Record<string, unknown>): Promise<Record<string, unknown>> {
  const preview = await b.call(name, args);
  if (!preview.success) return preview;
  expect(preview['preview']).toBe(true);
  return b.call(name, { ...args, apply: true, planHash: preview['planHash'] });
}

describe('the flight tools', () => {
  it('are registered: two writes that preview, a read and a render, each described within the limit', () => {
    const tools = ['studio_flight_get', 'studio_flight_keys_set', 'studio_flight_reset', 'studio_scene_render'].map((n) => REGISTRY.get(n)!);
    expect(tools.map((t) => t.write)).toEqual([false, true, true, true]);
    for (const t of tools) expect(t.description.length).toBeLessThanOrEqual(MAX_DESCRIPTION_CHARS);
    expect(tools[1]!.description).toContain('apply: true');
  });

  it('refuse to read an engine flight they have no engine for, and to treat a caption as a 3D layer', async () => {
    expect(await b.call('studio_flight_get', { scene: 's01', layer: 'isle' })).toMatchObject({ success: false, code: 'ENGINE_MISSING' });
    undo.push(registerFlightWorld('island', fakeWorld));
    const other = (await b.spec()).scenes[0]!.layers.find((l) => l.id !== 'isle')!;
    expect(await b.call('studio_flight_get', { scene: 's01', layer: other.id })).toMatchObject({ success: false, code: 'NOT_FLIGHT' });
    expect(await b.call('studio_flight_get', { scene: 's09', layer: 'isle' })).toMatchObject({ success: false, code: 'SCENE_UNKNOWN' });
  });
});

describe('studio_flight_get', () => {
  it("reads a layer without a path as its engine's own flight, with the marks, the key nearest each and the lowest point", async () => {
    undo.push(registerFlightWorld('island', fakeWorld));
    const r = await b.call('studio_flight_get', { scene: 's01', layer: 'isle' });
    expect(r).toMatchObject({ success: true, source: 'own', engine: 'island', seconds: 10, minClearanceM: 60, notes: ['no lake'] });
    expect(r['keys']).toEqual(OWN.keys.map((k, index) => ({ index, ...k })));
    expect(r['marks']).toEqual([{ name: 'summit', at: [0, 100, 0], note: 'the hill', nearestKey: { index: 1, at: 5, horizontalM: 0, aboveM: 200 } }]);
    // the eye passes over the hill's edge before it reaches the top: 193 m above the hill there, the least of the flight
    expect(r['lowest']).toEqual({ t: 4.2, eye: expect.any(Array), clearanceM: 193.14 });
    expect(String(r['message'])).toContain('own flight');
  });
});

describe('studio_flight_keys_set', () => {
  beforeEach(() => {
    undo.push(registerFlightWorld('island', fakeWorld));
  });

  it('previews a raised key and writes nothing; applied, the layer flies a path the film carries', async () => {
    const args = { scene: 's01', layer: 'isle', move: [{ index: 1, shiftEye: [0, 20, 0] }] };
    const preview = await b.call('studio_flight_keys_set', args);
    expect(preview).toMatchObject({ success: true, preview: true, draftVersion: 1, path: { keys: 3, seconds: 10 } });
    expect(await pathKeys()).toBeNull();
    const r = await b.call('studio_flight_keys_set', { ...args, apply: true, planHash: preview['planHash'] });
    expect(r).toMatchObject({ success: true, draftVersion: 2 });
    expect((await isle()).params).toEqual({ path: 'path-isle' });
    const keys = await pathKeys();
    expect(keys!.keys[1]!.eye).toEqual([0, 320, 0]);
    expect(keys!.keys.map((k) => k.at)).toEqual([0, 5, 10]);
    expect(await errors()).toEqual([]);
    // read back: the path now, and a second edit patches the path, not the engine's flight
    expect(await b.call('studio_flight_get', { scene: 's01', layer: 'isle' })).toMatchObject({ source: 'path', artifact: 'path-isle' });
    await applied('studio_flight_keys_set', { scene: 's01', layer: 'isle', move: [{ index: 1, shiftEye: [0, 5, 0] }] });
    expect((await pathKeys())!.keys[1]!.eye).toEqual([0, 325, 0]);
  });

  it('adds keys at their second and removes by the index of before the call', async () => {
    const r = await applied('studio_flight_keys_set', {
      scene: 's01', layer: 'isle',
      remove: [1],
      add: [{ at: 4, eye: [-300, 250, 300], look: [0, 100, 0] }, { at: 6, eye: [300, 250, 300], look: [0, 100, 0] }],
    });
    expect(r).toMatchObject({ success: true });
    expect((await pathKeys())!.keys.map((k) => k.at)).toEqual([0, 4, 6, 10]);
  });

  it('refuses keys whose times do not rise, a path into the hill, a mixed call and a key that is not there, and writes nothing', async () => {
    const at = (move: unknown) => b.call('studio_flight_keys_set', { scene: 's01', layer: 'isle', move });
    expect(await at([{ index: 1, at: 12 }])).toMatchObject({ success: false, code: 'BAD_KEYS' });
    const low = await at([{ index: 1, eye: [0, 120, 0] }]);
    expect(low).toMatchObject({ success: false, code: 'PATH_TOO_LOW', details: { minClearanceM: 60 } });
    expect(String(low['message'])).toContain('the ground under the eye');
    expect(await b.call('studio_flight_keys_set', { scene: 's01', layer: 'isle', keys: OWN.keys, remove: [0] })).toMatchObject({ success: false, code: 'BAD_ARGS' });
    expect(await at([{ index: 7, shiftEye: [0, 1, 0] }])).toMatchObject({ success: false, code: 'BAD_ARGS' });
    expect(await b.call('studio_flight_keys_set', { scene: 's01', layer: 'isle', keys: [OWN.keys[0]] })).toMatchObject({ success: false, code: 'BAD_KEYS' });
    expect(await b.version()).toBe(1);
  });

  it('writes the whole path when given keys, and says so when nothing changes', async () => {
    const keys = [OWN.keys[0], OWN.keys[2]];
    expect(await applied('studio_flight_keys_set', { scene: 's01', layer: 'isle', keys })).toMatchObject({ success: true, draftVersion: 2 });
    expect((await pathKeys())!.keys).toEqual(keys);
    const again = await b.call('studio_flight_keys_set', { scene: 's01', layer: 'isle', keys });
    expect(again).toMatchObject({ success: true, changes: [] });
  });

  it('refuses to write keys it can not check', async () => {
    for (const u of undo) u();
    undo = [];
    expect(await b.call('studio_flight_keys_set', { scene: 's01', layer: 'isle', keys: OWN.keys })).toMatchObject({ success: false, code: 'ENGINE_MISSING' });
  });
});

describe('studio_flight_reset', () => {
  it("takes the path off and drops its artifact; the layer flies the engine's flight again", async () => {
    undo.push(registerFlightWorld('island', fakeWorld));
    await applied('studio_flight_keys_set', { scene: 's01', layer: 'isle', move: [{ index: 1, shiftEye: [0, 20, 0] }] });
    expect(await b.call('studio_flight_reset', { scene: 's01', layer: 'isle' })).toMatchObject({ success: true, preview: true });
    expect(await applied('studio_flight_reset', { scene: 's01', layer: 'isle' })).toMatchObject({ success: true, draftVersion: 3 });
    expect((await isle()).params).toEqual({});
    expect(await pathKeys()).toBeNull();
    expect((await b.spec()).scenes[0]!.artifacts ?? []).toEqual([]);
    expect(await b.call('studio_flight_reset', { scene: 's01', layer: 'isle' })).toMatchObject({ success: true, changes: [] });
    expect(await errors()).toEqual([]);
  });
});

describe('studio_scene_render', () => {
  it('refuses without a renderer, and refuses a stretch outside the scene', async () => {
    expect(await b.call('studio_scene_render', { scene: 's01' })).toMatchObject({ success: false, code: 'RENDER_MISSING' });
    expect(await b.call('studio_scene_render', { scene: 's01', fromS: 9999 })).toMatchObject({ success: false, code: 'WINDOW_OUT_OF_SCENE' });
  });

  it('adds the video as a new parked video layer and artifact, and leaves what the scene plays alone', async () => {
    const seen: unknown[] = [];
    undo.push(
      registerSceneRenderer(async (req) => {
        seen.push({ scene: req.scene, fromS: req.fromS, toS: req.toS, layers: req.layers, scale: req.scale });
        await mkdir(dirname(req.out), { recursive: true });
        await writeFile(req.out, 'not really a video');
        return { frames: 30, width: 192, height: 108, seconds: 1.234 };
      }),
    );
    const before = (await b.spec()).scenes[0]!;
    const r = await b.call('studio_scene_render', { scene: 's01', fromS: 1, toS: 2, scale: 0.1 });
    expect(r).toMatchObject({ success: true, draftVersion: 2, seconds: 1.23, durationS: 1, frames: 30, layer: 'render-s01', artifact: 'render-s01' });
    expect(String(r['file'])).toMatch(/^renders\/s01-engine-[0-9a-f]{8}\.mp4$/);
    expect(seen).toEqual([{ scene: 's01', fromS: 1, toS: 2, layers: 'engine', scale: 0.1 }]);
    const after = (await b.spec()).scenes[0]!;
    expect(after.layers.slice(0, before.layers.length)).toEqual(before.layers);
    expect(after.layers.at(-1)).toEqual({ id: 'render-s01', kind: 'video', src: r['file'], startMs: 1000, endMs: 2000, z: 0, opacity: 1, fit: 'cover', parked: true });
    expect(after.artifacts?.at(-1)).toMatchObject({ id: 'render-s01', kind: 'video', src: r['file'], bytes: 18 });
    expect(await errors()).toEqual([]);
    // a second render is a second layer, not a replacement
    const two = await b.call('studio_scene_render', { scene: 's01', fromS: 0, toS: 1, scale: 0.1 });
    expect(two).toMatchObject({ success: true, layer: 'render-s01-2' });
  });

  it('answers a failed render as a refusal and writes nothing', async () => {
    undo.push(registerSceneRenderer(async () => Promise.reject(new Error('no browser'))));
    expect(await b.call('studio_scene_render', { scene: 's01', toS: 1 })).toMatchObject({ success: false, code: 'RENDER_FAILED' });
    expect(await b.version()).toBe(1);
  });
});

describe('editKeys', () => {
  it('moves, then removes, then adds by second; indexes are those before the call', () => {
    const out = editKeys(OWN.keys, { move: [{ index: 0, shiftLook: [0, 10, 0], ease: 'inOutSine' }], remove: [2], add: [{ at: 7, eye: [1, 2, 3], look: [4, 5, 6] }] });
    expect(out.map((k) => k.at)).toEqual([0, 5, 7]);
    expect(out[0]).toEqual({ at: 0, eye: [-1000, 200, 0], look: [0, 10, 0], ease: 'inOutSine' });
    expect(() => editKeys(OWN.keys, {})).toThrow(/Nothing to do/);
    expect(() => editKeys(OWN.keys, { move: [{ index: 1, at: 2 }], remove: [1] })).toThrow(/named twice/);
  });
});
