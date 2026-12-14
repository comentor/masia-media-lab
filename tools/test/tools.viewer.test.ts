import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { flightKeysFromSrc, layerAdd, validate, type FilmSpec } from '@masia-media-lab/spec';
import { MAX_DESCRIPTION_CHARS, REGISTRY } from '../src/index.ts';
import { bench, film, type Bench } from './helpers';

/** The short film with one island layer, `isle`, on s01 for six seconds, so the film is at draft version 1. */
function withIsland(): FilmSpec {
  const out = layerAdd(film(), { sceneId: 's01', layer: { id: 'isle', kind: 'procedural', generator: 'island', params: {}, startMs: 0, endMs: 6_000 } }, { expectedDraftVersion: 0 });
  if (!out.ok) throw new Error(out.message);
  return out.spec;
}

let b: Bench;
beforeEach(async () => {
  b = await bench(withIsland());
});
afterEach(async () => {
  await b.cleanup();
});

const isle = async () => (await b.spec()).scenes[0]!.layers.find((l) => l.id === 'isle')!;
/** Keys in the film world's frame (km): the film's first second, lens on the first key. */
const KM = [
  { at: 0, eye: [0, 6, 0], look: [0, 6, -1], fovDeg: 58.7155 },
  { at: 1, eye: [0, 5.99, -4.05], look: [0, 5.99, -5.05] },
];

describe('studio_viewer_set / studio_viewer_clear', () => {
  it('are registered write tools with descriptions inside the limit', () => {
    for (const name of ['studio_viewer_set', 'studio_viewer_clear']) {
      const tool = REGISTRY.get(name);
      expect(tool?.write, name).toBe(true);
      expect(tool!.description.length, name).toBeLessThanOrEqual(MAX_DESCRIPTION_CHARS);
    }
  });

  it('give a layer a published page, a folder of the film, or a Blender scene, and take it away', async () => {
    const page = await b.call('studio_viewer_set', { scene: 's01', layer: 'isle', viewer: { kind: 'three', url: 'https://example.org/island/' } });
    expect(page).toMatchObject({ success: true, draftVersion: 2 });
    expect(page.message).toContain('the page https://example.org/island/');
    expect((await isle()).viewer).toEqual({ kind: 'three', url: 'https://example.org/island/' });
    await b.call('studio_viewer_set', { scene: 's01', layer: 'isle', viewer: { kind: 'three', dir: 'viewers/isle' } });
    expect((await isle()).viewer).toEqual({ kind: 'three', dir: 'viewers/isle' });
    const cleared = await b.call('studio_viewer_clear', { scene: 's01', layer: 'isle' });
    expect(cleared).toMatchObject({ success: true });
    expect((await isle()).viewer).toBeUndefined();
    expect((await b.call('studio_viewer_clear', { scene: 's01', layer: 'isle' })).message).toContain('already');
  });

  it('keeps a Blender camera path (km) as a data artifact the viewer names, and leaves the engine path alone', async () => {
    const r = await b.call('studio_viewer_set', { scene: 's01', layer: 'isle', viewer: { kind: 'blender', scene: 'island' }, keys: KM, shiftY: -0.04 });
    expect(r).toMatchObject({ success: true });
    expect(r.message).toContain('the Blender scene island flying view-isle (2 keys over 1 s)');
    const layer = await isle();
    expect(layer.viewer).toEqual({ kind: 'blender', scene: 'island', path: 'view-isle' });
    expect(layer.params).toEqual({});
    const spec = await b.spec();
    const keys = flightKeysFromSrc(spec.scenes[0]!.artifacts!.find((a) => a.id === 'view-isle')!.src)!;
    expect(keys).toMatchObject({ scene: 'island', shiftY: -0.04, keys: KM });
    expect(validate(spec).filter((p) => p.severity === 'error')).toEqual([]);
    await b.call('studio_viewer_clear', { scene: 's01', layer: 'isle' });
    expect((await b.spec()).scenes[0]!.artifacts?.some((a) => a.id === 'view-isle') ?? false).toBe(false);
  });

  it('refuses an address that is not http(s), a folder out of the film, keys for a page or keys without a lens', async () => {
    const refused = async (args: Record<string, unknown>): Promise<string> => {
      const r = await b.call('studio_viewer_set', { scene: 's01', layer: 'isle', ...args });
      expect(r.success, JSON.stringify(args)).toBe(false);
      return r.message;
    };
    await refused({ viewer: { kind: 'three', url: 'javascript:alert(1)' } });
    await refused({ viewer: { kind: 'three', url: 'file:///C:/film/index.html' } });
    await refused({ viewer: { kind: 'three', dir: '../../elsewhere' } });
    await refused({ viewer: { kind: 'three', dir: 'C:\\film' } });
    expect(await refused({ viewer: { kind: 'three', url: 'https://example.org/' }, keys: KM })).toContain('Only a Blender viewer');
    expect(await refused({ viewer: { kind: 'blender', scene: 'island' }, keys: KM.map(({ fovDeg: _, ...k }) => k) })).toContain('Name the lens');
    expect((await isle()).viewer).toBeUndefined();
    expect((await b.spec()).draft.version).toBe(1);
  });
});
