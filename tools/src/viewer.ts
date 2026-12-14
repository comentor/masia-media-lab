/**
 * A layer's own viewer (`layer.viewer`): where a person looks around the layer's world instead of watching the film's camera.
 * A page (`three`: a published http(s) address, or a folder inside the film's folder) or a Blender scene with an optional
 * camera path in the film world's frame (km). See `@masia-media-lab/spec` viewers.ts.
 */
import { z } from 'zod';
import { FLIGHT_SCENES, FlightKeySchema, LayerViewerSchema, flightSeconds, layerViewerClear, layerViewerSet, type FlightKeys, type LayerViewer } from '@masia-media-lab/spec';
import { runWrite } from './common.ts';
import { Refusal, defineTool, expectedDraftVersionArg } from './define.ts';

const where = { scene: z.string().describe('Scene id'), layer: z.string().describe('Layer id') };

function said(v: LayerViewer): string {
  if (v.kind === 'blender') return `the Blender scene ${v.scene}${v.path ? ` flying ${v.path}` : ' flying its own flight'}`;
  return v.url !== undefined ? `the page ${v.url}` : `the folder ${v.dir} of the film`;
}

export const studioViewerSet = defineTool({
  name: 'studio_viewer_set',
  summary: "Gives a layer a viewer of its own: a published page, a folder of the film's, or a Blender scene with a camera path.",
  description:
    'Give a layer a viewer of its own. viewer: { kind: "three", url } (an http(s) page, opened in a new tab), { kind: "three", dir } (a folder inside the film\'s folder with an index.html, served sandboxed; no ".."), or { kind: "blender", scene } (a Blender scene a package renders, e.g. "island"; the editor renders the frame at the playhead). keys (Blender only, optional): its camera path in the film world\'s frame, km, +X east, +Y up, -Z north, lens (fovDeg) on the first key; kept as the data artifact view-<layer>. The engine\'s own path (params.path) is not touched.',
  write: true,
  schema: z.object({
    ...where,
    viewer: LayerViewerSchema.describe('The viewer: { kind: "three", url } | { kind: "three", dir } | { kind: "blender", scene, path? }'),
    keys: z.array(FlightKeySchema).optional().describe("A Blender viewer's camera path, km, at least two keys, times rising, lens (fovDeg) on the first key"),
    shiftY: z.number().min(-1).max(1).optional().describe('The vertical lens shift of the whole path (the film: -0.04)'),
    expectedDraftVersion: expectedDraftVersionArg,
  }),
  run: (args, run) => {
    let keys: FlightKeys | undefined;
    const viewer = args.viewer;
    if (args.keys !== undefined) {
      if (viewer.kind !== 'blender') throw new Refusal('Only a Blender viewer takes a camera path (keys); a three viewer is a page. Nothing was changed.', { code: 'BAD_ARGS' });
      if (args.keys.every((k) => k.fovDeg === undefined)) throw new Refusal('Name the lens: give the first key a fovDeg (the film: 58.7155). Nothing was changed.', { code: 'BAD_KEYS' });
      const scene = FLIGHT_SCENES.find((s) => s === viewer.scene);
      if (!scene) throw new Refusal(`The Blender scene ${viewer.scene} takes no camera path here (paths are of: ${FLIGHT_SCENES.join(', ')}). Nothing was changed.`, { code: 'BAD_ARGS' });
      keys = { version: 1, scene, interpolation: 'hermite', keys: args.keys, ...(args.shiftY !== undefined ? { shiftY: args.shiftY } : {}) };
    }
    return runWrite(
      run,
      args.expectedDraftVersion,
      (spec) => layerViewerSet(spec, { sceneId: args.scene, layerId: args.layer, viewer: args.viewer, ...(keys ? { keys } : {}) }, { expectedDraftVersion: spec.draft.version }),
      (_changes, after) => {
        const v = after.scenes.find((s) => s.id === args.scene)?.layers.find((l) => l.id === args.layer)?.viewer;
        return `${args.scene}/${args.layer} has a viewer: ${v ? said(v) : 'none'}${keys ? ` (${keys.keys.length} keys over ${flightSeconds(keys)} s)` : ''}.`;
      },
      `${args.scene}/${args.layer} already has that viewer.`,
    );
  },
});

export const studioViewerClear = defineTool({
  name: 'studio_viewer_clear',
  summary: 'Takes a layer\'s own viewer away (and the camera path artifact it brought, when nothing else names it).',
  description: "Take a layer's own viewer away. A Blender viewer's camera path (the data artifact view-<layer>) goes with it when nothing else names it. The engine's own viewer and camera path are not touched.",
  write: true,
  schema: z.object({ ...where, expectedDraftVersion: expectedDraftVersionArg }),
  run: (args, run) =>
    runWrite(
      run,
      args.expectedDraftVersion,
      (spec) => layerViewerClear(spec, { sceneId: args.scene, layerId: args.layer }, { expectedDraftVersion: spec.draft.version }),
      () => `${args.scene}/${args.layer} has no viewer of its own.`,
      `${args.scene}/${args.layer} has no viewer of its own already.`,
    ),
});

export const VIEWER_TOOLS = [studioViewerSet, studioViewerClear] as const;
