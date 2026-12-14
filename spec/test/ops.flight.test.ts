import { describe, expect, it } from 'vitest';
import { flightKeysFromSrc, flightPathSet, hasErrors, layerFlightPath, renderId, sceneRenderAdd, validate, type FlightKeys } from '../src/index.ts';
import { V1, edit, ok, refused, withCity, worldOf } from './helpers.ts';

const KEYS: FlightKeys = {
  version: 1,
  scene: 'city',
  interpolation: 'hermite',
  keys: [
    { at: 0, eye: [0, 80, 400], look: [0, 0, 0] },
    { at: 6, eye: [0, 900, 2400], look: [0, 0, 0], ease: 'inOutSine' },
  ],
};

describe('flightPathSet', () => {
  it('keeps the keys in the film as a data artifact the layer names, in one draft version', () => {
    const r = ok(flightPathSet(withCity(), { sceneId: 's01', layerId: 'world', keys: KEYS }, V1));
    expect(r.spec.draft.version).toBe(2);
    expect(worldOf(r.spec).params).toEqual({ path: 'path-world' });
    const artifact = r.spec.scenes[0]!.artifacts!.find((a) => a.id === 'path-world')!;
    expect(artifact).toMatchObject({ kind: 'data', title: 'Camera path of world', note: 'flight keys of the city: 2 keys over 6 s' });
    expect(artifact.src.startsWith('data:application/json,')).toBe(true);
    expect(flightKeysFromSrc(artifact.src)).toEqual(KEYS);
    expect(layerFlightPath(r.spec.scenes[0]!, worldOf(r.spec))).toEqual({ artifact, keys: KEYS });
    expect(r.changes.map((c) => [c.kind, c.field])).toEqual([['artifact.attach', 'artifacts.path-world'], ['layer.set', 'params.path']]);
    expect(hasErrors(validate(r.spec))).toBe(false);
  });

  it('replaces the keys in place on a second call, and changes nothing for the same keys', () => {
    const one = ok(flightPathSet(withCity(), { sceneId: 's01', layerId: 'world', keys: KEYS }, V1)).spec;
    const moved = { ...KEYS, keys: [KEYS.keys[0]!, { ...KEYS.keys[1]!, eye: [0, 950, 2400] as [number, number, number] }] };
    const two = ok(flightPathSet(one, { sceneId: 's01', layerId: 'world', keys: moved }, { expectedDraftVersion: 2 }));
    expect(two.changes.map((c) => c.kind)).toEqual(['artifact.attach']);
    expect(two.spec.scenes[0]!.artifacts!.filter((a) => a.id === 'path-world')).toHaveLength(1);
    expect(flightKeysFromSrc(two.spec.scenes[0]!.artifacts!.find((a) => a.id === 'path-world')!.src)).toEqual(moved);
    const same = ok(flightPathSet(one, { sceneId: 's01', layerId: 'world', keys: KEYS }, { expectedDraftVersion: 2 }));
    expect(same.changes).toEqual([]);
    expect(same.spec).toBe(one);
  });

  it('takes the path away: the param goes, and the artifact with it when nothing else names it', () => {
    const one = ok(flightPathSet(withCity(), { sceneId: 's01', layerId: 'world', keys: KEYS }, V1)).spec;
    const off = ok(flightPathSet(one, { sceneId: 's01', layerId: 'world', keys: null }, { expectedDraftVersion: 2 }));
    expect(worldOf(off.spec).params).toEqual({});
    expect(off.spec.scenes[0]!.artifacts).toBeUndefined();
    expect(off.changes.map((c) => c.kind)).toEqual(['layer.set', 'artifact.detach']);
    expect(layerFlightPath(off.spec.scenes[0]!, worldOf(off.spec))).toBeUndefined();
    // nothing to take away
    expect(ok(flightPathSet(withCity(), { sceneId: 's01', layerId: 'world', keys: null }, V1)).changes).toEqual([]);
  });

  it('refuses a layer that flies no path, keys of the other engine, and a stale draft', () => {
    const spec = withCity();
    refused(flightPathSet(spec, { sceneId: 's01', layerId: 'title', keys: KEYS }, V1), 'NOT_FLIGHT');
    refused(flightPathSet(spec, { sceneId: 's01', layerId: 'world', keys: { ...KEYS, scene: 'island' } }, V1), 'BAD_ARGS');
    refused(flightPathSet(spec, { sceneId: 's01', layerId: 'world', keys: { ...KEYS, keys: [KEYS.keys[0]!] } }, V1), 'BAD_ARGS');
    refused(flightPathSet(spec, { sceneId: 's01', layerId: 'world', keys: KEYS }, { expectedDraftVersion: 0 }), 'STALE_DRAFT');
  });
});

describe('sceneRenderAdd', () => {
  it('adds a parked video layer and a video artifact over the stretch, and leaves the layers the scene plays', () => {
    const spec = withCity();
    const r = ok(sceneRenderAdd(spec, { sceneId: 's01', src: 'renders/s01-engine-0a1b2c3d.mp4', fromMs: 500, toMs: 2500, bytes: 10, note: 'engine' }, V1));
    const scene = r.spec.scenes[0]!;
    expect(scene.layers.slice(0, -1)).toEqual(spec.scenes[0]!.layers);
    expect(scene.layers.at(-1)).toEqual({ id: 'render-s01', kind: 'video', src: 'renders/s01-engine-0a1b2c3d.mp4', startMs: 500, endMs: 2500, z: 0, opacity: 1, fit: 'cover', parked: true });
    expect(scene.artifacts).toEqual([{ id: 'render-s01', kind: 'video', title: 'Render of s01, 0.5-2.5 s', src: 'renders/s01-engine-0a1b2c3d.mp4', bytes: 10, note: 'engine' }]);
    expect(r.spec.draft.version).toBe(2);
    expect(hasErrors(validate(r.spec))).toBe(false);
    expect(renderId(scene)).toBe('render-s01-2');
  });

  it('refuses a stretch outside the scene', () => {
    refused(sceneRenderAdd(withCity(), { sceneId: 's01', src: 'x.mp4', fromMs: 0, toMs: 999_999 }, V1), 'WINDOW_OUT_OF_SCENE');
    refused(sceneRenderAdd(withCity(), { sceneId: 's01', src: 'x.mp4', fromMs: 10, toMs: 10 }, V1), 'WINDOW_OUT_OF_SCENE');
  });

  it('takes the next free id when a layer already has it', () => {
    const spec = edit(withCity(), (d) => {
      d.scenes[0]!.layers[0]!.id = 'render-s01';
    });
    expect(ok(sceneRenderAdd(spec, { sceneId: 's01', src: 'x.mp4', fromMs: 0, toMs: 100 }, V1)).spec.scenes[0]!.layers.at(-1)!.id).toBe('render-s01-2');
  });
});
