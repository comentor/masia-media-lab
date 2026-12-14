import { describe, expect, it } from 'vitest';
import {
  LayerSchema,
  LayerViewerSchema,
  PackageViewerSchema,
  artifactDetach,
  flightKeysFromSrc,
  hasErrors,
  isPlainRelativePath,
  isWebUrl,
  layerViewerClear,
  layerViewerSet,
  packageViewerOf,
  sampleFlightKeys,
  simplifyFlight,
  validate,
  type FlightFrames,
  type FlightKeys,
} from '../src/index.ts';
import { V1, edit, ok, refused, withCity, worldOf } from './helpers.ts';

/** Keys in the film world's frame (km), the frame of island/flights/film.json. */
const KM: FlightKeys = {
  version: 1,
  scene: 'island',
  interpolation: 'hermite',
  shiftY: -0.04,
  keys: [
    { at: 0, eye: [0, 6, 0], look: [0, 6, -1], fovDeg: 58.7155 },
    { at: 4, eye: [0, 5, -20], look: [0, 4.6, -21] },
  ],
};

describe('a package declares its viewer in its package.json', () => {
  it('reads a three viewer and a blender viewer, and nothing from a package that declares none', () => {
    expect(packageViewerOf({ name: 'x', mediaLab: { viewer: { kind: 'three', build: 'viewer/build.mjs', generators: ['island'], pages: 'island/' } } })).toEqual({
      kind: 'three', build: 'viewer/build.mjs', generators: ['island'], pages: 'island/',
    });
    expect(packageViewerOf({ mediaLab: { viewer: { kind: 'blender', scenes: ['island'], generators: ['island'], frame: 'src/frame.ts' } } })).toMatchObject({ kind: 'blender' });
    // a page that flies a Blender scene's world at full scale
    expect(packageViewerOf({ mediaLab: { viewer: { kind: 'three', build: 'b.mjs', generators: ['island'], explores: { island: 'world.html' } } } })).toMatchObject({ explores: { island: 'world.html' } });
    expect(packageViewerOf({ name: 'x' })).toBeUndefined();
    expect(packageViewerOf({ mediaLab: {} })).toBeUndefined();
    expect(packageViewerOf(null)).toBeUndefined();
  });

  it('says what is wrong with a bad declaration: an unknown kind, a build out of the package, an unknown field', () => {
    const bad = (viewer: unknown): string => {
      const r = packageViewerOf({ mediaLab: { viewer } });
      expect(r).toBeInstanceOf(Error);
      return (r as Error).message;
    };
    expect(bad({ kind: 'unity', build: 'b.mjs', generators: ['x'] })).toContain('mediaLab.viewer');
    expect(bad({ kind: 'three', build: '../other/build.mjs', generators: ['x'] })).toContain('build');
    expect(bad({ kind: 'three', build: '/abs/build.mjs', generators: ['x'] })).toContain('build');
    expect(bad({ kind: 'three', build: 'b.mjs', generators: [] })).toContain('generators');
    expect(bad({ kind: 'three', build: 'b.mjs', generators: ['x'], iframe: true })).toContain('mediaLab.viewer');
    expect(bad({ kind: 'three', build: 'b.mjs', generators: ['x'], explores: { island: '../world.html' } })).toContain('explores');
    expect(bad({ kind: 'three', build: 'b.mjs', generators: ['x'], explores: { island: 'https://example.com/w.html' } })).toContain('explores');
    expect(packageViewerOf({ mediaLab: 'yes' })).toBeInstanceOf(Error);
    expect(PackageViewerSchema.safeParse({ kind: 'blender', scenes: ['island'] }).success).toBe(false);
  });
});

describe('a layer viewer', () => {
  it('is a published page (http or https), a folder inside the film folder, or a Blender scene', () => {
    expect(LayerViewerSchema.parse({ kind: 'three', url: 'https://example.org/island/' })).toEqual({ kind: 'three', url: 'https://example.org/island/' });
    expect(LayerViewerSchema.parse({ kind: 'three', dir: 'viewers/island' })).toEqual({ kind: 'three', dir: 'viewers/island' });
    expect(LayerViewerSchema.parse({ kind: 'blender', scene: 'island', path: 'view-isle' })).toEqual({ kind: 'blender', scene: 'island', path: 'view-isle' });
    expect(LayerSchema.shape.viewer.parse({ kind: 'blender', scene: 'island' })).toEqual({ kind: 'blender', scene: 'island' });
  });

  it('refuses any other address: javascript:, data:, file:, a user name in it, or no scheme', () => {
    for (const url of ['javascript:alert(1)', 'data:text/html,<p>x</p>', 'file:///C:/film/index.html', 'https://user:pw@example.org/', '//example.org/x', 'example.org', 'ftp://example.org/']) {
      expect(isWebUrl(url), url).toBe(false);
      expect(LayerViewerSchema.safeParse({ kind: 'three', url }).success, url).toBe(false);
    }
    expect(isWebUrl('http://127.0.0.1:5180/')).toBe(true);
  });

  it('refuses a folder that leaves the film folder: "..", an absolute path, a drive, a backslash, a hidden name', () => {
    for (const dir of ['..', '../x', 'a/../../x', 'a/./b', '/etc', 'C:/film', 'C:\\film', 'a\\..\\b', '.git', 'a//b', '', `${'a/'.repeat(120)}b`]) {
      expect(isPlainRelativePath(dir), dir).toBe(false);
      expect(LayerViewerSchema.safeParse({ kind: 'three', dir }).success, dir).toBe(false);
    }
    expect(isPlainRelativePath('viewers/island-v2/')).toBe(true);
  });

  it('a three viewer has exactly one of url and dir; no field it does not know', () => {
    expect(LayerViewerSchema.safeParse({ kind: 'three' }).success).toBe(false);
    expect(LayerViewerSchema.safeParse({ kind: 'three', url: 'https://example.org/', dir: 'v' }).success).toBe(false);
    expect(LayerViewerSchema.safeParse({ kind: 'three', url: 'https://example.org/', frame: true }).success).toBe(false);
    expect(LayerViewerSchema.safeParse({ kind: 'blender', scene: 'Island' }).success).toBe(false);
  });
});

describe('layerViewerSet / layerViewerClear', () => {
  it('gives a layer a page to look at, in one draft version, and takes it away', () => {
    const r = ok(layerViewerSet(withCity(), { sceneId: 's01', layerId: 'world', viewer: { kind: 'three', url: 'https://example.org/city/' } }, V1));
    expect(r.spec.draft.version).toBe(2);
    expect(worldOf(r.spec).viewer).toEqual({ kind: 'three', url: 'https://example.org/city/' });
    expect(r.changes.map((c) => [c.kind, c.field])).toEqual([['layer.set', 'viewer']]);
    expect(ok(layerViewerSet(r.spec, { sceneId: 's01', layerId: 'world', viewer: { kind: 'three', url: 'https://example.org/city/' } }, { expectedDraftVersion: 2 })).changes).toEqual([]);
    const off = ok(layerViewerClear(r.spec, { sceneId: 's01', layerId: 'world' }, { expectedDraftVersion: 2 }));
    expect(worldOf(off.spec).viewer).toBeUndefined();
    expect(ok(layerViewerClear(off.spec, { sceneId: 's01', layerId: 'world' }, { expectedDraftVersion: 3 })).changes).toEqual([]);
  });

  it('keeps a Blender viewer\'s camera path in the film as a data artifact the viewer names, apart from the engine\'s own path', () => {
    const r = ok(layerViewerSet(withCity(), { sceneId: 's01', layerId: 'world', viewer: { kind: 'blender', scene: 'island' }, keys: KM }, V1));
    expect(worldOf(r.spec).viewer).toEqual({ kind: 'blender', scene: 'island', path: 'view-world' });
    expect(worldOf(r.spec).params ?? {}).not.toHaveProperty('path');
    const art = r.spec.scenes[0]!.artifacts!.find((a) => a.id === 'view-world')!;
    expect(art).toMatchObject({ kind: 'data', note: "flight keys in the film world's frame (km): 2 keys over 4 s" });
    expect(flightKeysFromSrc(art.src)).toEqual(KM);
    expect(hasErrors(validate(r.spec))).toBe(false);
    // the artifact is in use while the viewer names it
    refused(artifactDetach(r.spec, { sceneId: 's01', artifactId: 'view-world' }, { expectedDraftVersion: 2 }), 'ARTIFACT_IN_USE');
    // clearing drops it with the viewer; a page viewer instead drops it too
    const off = ok(layerViewerClear(r.spec, { sceneId: 's01', layerId: 'world' }, { expectedDraftVersion: 2 }));
    expect(off.spec.scenes[0]!.artifacts).toBeUndefined();
    expect(off.changes.map((c) => c.kind)).toEqual(['layer.set', 'artifact.detach']);
    const page = ok(layerViewerSet(r.spec, { sceneId: 's01', layerId: 'world', viewer: { kind: 'three', dir: 'viewers/city' } }, { expectedDraftVersion: 2 }));
    expect(page.spec.scenes[0]!.artifacts).toBeUndefined();
  });

  it('refuses keys for a page, a path artifact the scene does not have, a bad viewer, and a stale draft', () => {
    const spec = withCity();
    refused(layerViewerSet(spec, { sceneId: 's01', layerId: 'world', viewer: { kind: 'three', url: 'https://example.org/' }, keys: KM }, V1), 'BAD_ARGS');
    refused(layerViewerSet(spec, { sceneId: 's01', layerId: 'world', viewer: { kind: 'blender', scene: 'island', path: 'nope' } }, V1), 'LAYER_ILLEGAL');
    refused(layerViewerSet(spec, { sceneId: 's01', layerId: 'world', viewer: { kind: 'three', dir: '../outside' } }, V1), 'BAD_ARGS');
    refused(layerViewerSet(spec, { sceneId: 's01', layerId: 'world', viewer: { kind: 'three', url: 'javascript:alert(1)' } }, V1), 'BAD_ARGS');
    refused(layerViewerSet(spec, { sceneId: 's01', layerId: 'nope', viewer: { kind: 'blender', scene: 'island' } }, V1), 'LAYER_UNKNOWN');
    refused(layerViewerSet(spec, { sceneId: 's01', layerId: 'world', viewer: { kind: 'blender', scene: 'island' } }, { expectedDraftVersion: 0 }), 'STALE_DRAFT');
  });

  it('validate flags a viewer path that names no artifact, or one that is not data', () => {
    const spec = edit(withCity(), (d) => {
      d.scenes[0]!.layers.find((l) => l.id === 'world')!.viewer = { kind: 'blender', scene: 'island', path: 'gone' };
    });
    expect(validate(spec).filter((p) => p.path.endsWith('viewer.path')).map((p) => p.kind)).toEqual(['artifact-unknown']);
  });
});

describe('keys keep one lens shift for the whole path', () => {
  it('frames that share a shift keep it as keys, and every frame sampled from the keys gets it back', () => {
    const frames: FlightFrames = {
      version: 1, scene: 'island', fps: 30,
      frames: Array.from({ length: 31 }, (_, i) => ({ t: i / 30, eye: [0, 6, -i * 0.1] as [number, number, number], look: [0, 6, -i * 0.1 - 1] as [number, number, number], fovDeg: 58.7155, shiftY: -0.04 })),
    };
    const keys = simplifyFlight(frames);
    expect(keys.shiftY).toBe(-0.04);
    expect(sampleFlightKeys(keys, 30, 58.7155).frames.every((f) => f.shiftY === -0.04)).toBe(true);
    const mixed = { ...frames, frames: frames.frames.map((f, i) => (i === 3 ? { ...f, shiftY: 0 } : f)) };
    expect(simplifyFlight(mixed).shiftY).toBeUndefined();
  });
});
