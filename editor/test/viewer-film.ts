/** A film whose layers have viewers, and a Blender renderer that renders nothing: for the Blender panel's tests. */
import { layerAdd, layerViewerSet, type FilmSpec, type FlightKeys } from '@masia-media-lab/spec';
import type { BlenderFrameRenderer, BlenderFrameRequest, FrameReadiness } from '../src/blender-frame';
import { film } from './helpers';

/** A 1x1 PNG. */
export const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

/** Keys in the film world's frame (km), lens on the first key, the film's lens shift. */
export const KM: FlightKeys = {
  version: 1, scene: 'island', interpolation: 'hermite', shiftY: -0.04,
  keys: [
    { at: 0, eye: [0, 6, 0], look: [0, 6, -1], fovDeg: 58.7155 },
    { at: 4, eye: [0, 5.5, -16], look: [0, 5.3, -17] },
  ],
};

/** The short film with, on s01: `isle` (island, from 1 s to 5 s) whose viewer is the Blender island with KM, `web` a folder page. */
export function withViewers(): FilmSpec {
  let spec = film();
  const step = (r: ReturnType<typeof layerAdd>): FilmSpec => {
    if (!r.ok) throw new Error(r.message);
    return r.spec;
  };
  spec = step(layerAdd(spec, { sceneId: 's01', layer: { id: 'isle', kind: 'procedural', generator: 'island', params: {}, startMs: 1_000, endMs: 5_000 } }, { expectedDraftVersion: spec.draft.version }));
  spec = step(layerAdd(spec, { sceneId: 's01', layer: { id: 'web', kind: 'procedural', generator: 'solid', params: {}, startMs: 0, endMs: 1_000 } }, { expectedDraftVersion: spec.draft.version }));
  spec = step(layerViewerSet(spec, { sceneId: 's01', layerId: 'isle', viewer: { kind: 'blender', scene: 'island' }, keys: KM }, { expectedDraftVersion: spec.draft.version }));
  spec = step(layerViewerSet(spec, { sceneId: 's01', layerId: 'web', viewer: { kind: 'three', dir: 'viewers/web' } }, { expectedDraftVersion: spec.draft.version }));
  return spec;
}

/** A renderer that renders nothing: it keeps the requests and answers a 1x1 picture, or says what is missing. */
export function fakeRenderer(): BlenderFrameRenderer & { calls: BlenderFrameRequest[]; ready: FrameReadiness } {
  const fake = {
    calls: [] as BlenderFrameRequest[],
    ready: { ok: true } as FrameReadiness,
    readiness: () => fake.ready,
    render: async (req: BlenderFrameRequest) => {
      fake.calls.push(req);
      return { png: new Uint8Array(PNG), seconds: 1.5, frame: Math.round(req.atS * 30) };
    },
  };
  return fake;
}
