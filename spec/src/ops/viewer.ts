/**
 * layerViewerSet / layerViewerClear: say where a person can look around a layer's world (`viewer`, see ../viewers.ts), or stop.
 *
 * A Blender viewer may bring its camera path along (`keys`): flight keys in the film world's frame (km, the frame of
 * island/flights/film.json and of the Blender scene), kept as a scene artifact of kind `data` whose `src` is the keys (a `data:`
 * URL, so the film file carries them) and named by `viewer.path`. This is a different path from an engine layer's `params.path`
 * (`flight.ts`), which the three.js engine flies in its own metres: the attachment says the frame. One op, one draft version;
 * the scene gate judges the result. Clearing drops the artifact this op made, when nothing else names it.
 */
import { z } from 'zod';
import { FlightKeysSchema, flightKeysArtifact, flightSeconds } from '../flight-path.ts';
import { LayerSchema, type Artifact, type FilmSpec } from '../schema.ts';
import { LayerViewerSchema, type LayerViewer } from '../viewers.ts';
import { artifactUsers } from './artifacts.ts';
import { checkDraft, clone, commit, parseArgs, refuse, type Change, type OpResult, type WriteOpts } from './result.ts';
import { findLayer, findScene, isRefusal, sceneErrorsAdded } from './util.ts';

/** The id of the artifact that holds the camera path of a layer's Blender viewer. */
export const viewerPathArtifactId = (layerId: string): string => `view-${layerId}`;

export const LayerViewerSetArgs = z.object({
  sceneId: z.string().min(1),
  layerId: LayerSchema.shape.id,
  viewer: LayerViewerSchema,
  /** A Blender viewer's camera path, kept as the artifact `view-<layer>` that `viewer.path` then names. */
  keys: FlightKeysSchema.optional(),
});

export const LayerViewerClearArgs = z.object({
  sceneId: z.string().min(1),
  layerId: LayerSchema.shape.id,
});

export function layerViewerSet(spec: FilmSpec, args: z.input<typeof LayerViewerSetArgs>, opts: WriteOpts): OpResult {
  const stale = checkDraft(spec, opts);
  if (stale) return stale;
  const a = parseArgs(LayerViewerSetArgs, args);
  if (!a.ok) return a;
  const scene = findScene(spec, a.value.sceneId);
  if (isRefusal(scene)) return scene;
  const layer = findLayer(scene, a.value.layerId);
  if (isRefusal(layer)) return layer;
  let viewer: LayerViewer = a.value.viewer;
  const keys = a.value.keys;
  if (keys && viewer.kind !== 'blender') return refuse('BAD_ARGS', 'Only a Blender viewer takes a camera path (keys); a three viewer is a page.', { sceneId: scene.id, layerId: layer.id });
  if (keys && keys.keys.length < 2) return refuse('BAD_ARGS', 'A camera path needs at least two keys.', { sceneId: scene.id, layerId: layer.id });

  const next = clone(spec);
  const s = next.scenes.find((x) => x.id === scene.id)!;
  const l = s.layers.find((x) => x.id === layer.id)!;
  const changes: Change[] = [];
  const where = { sceneId: scene.id, layerId: layer.id } as const;
  const id = viewerPathArtifactId(layer.id);

  if (keys && viewer.kind === 'blender') {
    const artifact: Artifact = {
      id,
      kind: 'data',
      title: `Blender camera path of ${layer.id}`,
      ...flightKeysArtifact(keys),
      note: `flight keys in the film world's frame (km): ${keys.keys.length} keys over ${flightSeconds(keys)} s`,
    };
    const list = s.artifacts ?? [];
    const at = list.findIndex((x) => x.id === id);
    const before = at >= 0 ? list[at] : undefined;
    if (!before || JSON.stringify(before) !== JSON.stringify(artifact)) {
      if (at >= 0) list[at] = artifact;
      else list.push(artifact);
      s.artifacts = list;
      changes.push({ kind: 'artifact.attach', sceneId: scene.id, field: `artifacts.${id}`, ...(before ? { from: before } : {}), to: artifact, note: `${before ? 'replaced' : 'attached'} the Blender camera path of ${layer.id} (${keys.keys.length} keys)` });
    }
    viewer = { ...viewer, path: id };
  }
  if (JSON.stringify(layer.viewer) !== JSON.stringify(viewer)) {
    l.viewer = viewer;
    changes.push({ kind: 'layer.set', ...where, field: 'viewer', ...(layer.viewer ? { from: layer.viewer } : {}), to: viewer });
  }
  dropOwnPath(s, layer.id, viewer.kind === 'blender' ? viewer.path : undefined, next, changes);

  const added = sceneErrorsAdded(spec, next, scene.id);
  if (added.length > 0) {
    return refuse('LAYER_ILLEGAL', `That viewer would leave scene ${scene.id} invalid: ${added.map((p) => p.message).join('; ')}.`, { problems: added.map((p) => ({ kind: p.kind, path: p.path, message: p.message })) });
  }
  return commit(spec, next, changes);
}

export function layerViewerClear(spec: FilmSpec, args: z.input<typeof LayerViewerClearArgs>, opts: WriteOpts): OpResult {
  const stale = checkDraft(spec, opts);
  if (stale) return stale;
  const a = parseArgs(LayerViewerClearArgs, args);
  if (!a.ok) return a;
  const scene = findScene(spec, a.value.sceneId);
  if (isRefusal(scene)) return scene;
  const layer = findLayer(scene, a.value.layerId);
  if (isRefusal(layer)) return layer;
  const next = clone(spec);
  const s = next.scenes.find((x) => x.id === scene.id)!;
  const l = s.layers.find((x) => x.id === layer.id)!;
  const changes: Change[] = [];
  if (l.viewer) {
    changes.push({ kind: 'layer.set', sceneId: scene.id, layerId: layer.id, field: 'viewer', from: l.viewer, note: `${layer.id} has no viewer of its own again` });
    delete l.viewer;
  }
  dropOwnPath(s, layer.id, undefined, next, changes);
  return commit(spec, next, changes);
}

/** Drop the path artifact this op made for the layer when the layer's viewer no longer names it and nothing else does. */
function dropOwnPath(s: FilmSpec['scenes'][number], layerId: string, keep: string | undefined, film: FilmSpec, changes: Change[]): void {
  const id = viewerPathArtifactId(layerId);
  if (keep === id) return;
  const own = (s.artifacts ?? []).find((x) => x.id === id);
  if (!own || artifactUsers(s, id, film).length > 0) return;
  s.artifacts = (s.artifacts ?? []).filter((x) => x.id !== id);
  if (s.artifacts.length === 0) delete s.artifacts;
  changes.push({ kind: 'artifact.detach', sceneId: s.id, field: `artifacts.${id}`, from: own, note: `dropped the Blender camera path of ${layerId}` });
}
