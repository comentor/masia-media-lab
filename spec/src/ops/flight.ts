/**
 * flightPathSet: give a 3D engine layer (`island`, `city`) a camera path, or take it away.
 *
 * The path is flight keys (`../flight-path.ts`) kept as a scene artifact of kind `data` whose `src` is the keys themselves (a
 * `data:` URL, so the film file carries its path), and the layer's `path` param names it. One op, one draft version: the artifact
 * and the param change together, and the scene gate judges the result. Whether the eye stays out of the ground (or out of the
 * city) is the engine's to judge: the tools ask the engine before they call this. Taking the path away clears the param and
 * drops the artifact this op made, when nothing else names it.
 */
import { z } from 'zod';
import { FLIGHT_SCENES, FlightKeysSchema, flightKeysArtifact, flightKeysFromSrc, flightSeconds, type FlightKeys, type FlightScene } from '../flight-path.ts';
import { LayerSchema, type Artifact, type FilmSpec, type Layer, type Scene } from '../schema.ts';
import { artifactUsers } from './artifacts.ts';
import { checkDraft, clone, commit, parseArgs, refuse, type Change, type OpResult, type WriteOpts } from './result.ts';
import { findLayer, findScene, isRefusal, sceneErrorsAdded } from './util.ts';

/** Whether a layer is one a camera path can fly: a procedural layer of an engine in `FLIGHT_SCENES`. */
export const isFlightLayer = (l: Pick<Layer, 'kind' | 'generator'>): l is Layer & { generator: FlightScene } =>
  l.kind === 'procedural' && (FLIGHT_SCENES as readonly string[]).includes(l.generator ?? '');

/** The id of the artifact that holds a layer's camera path. */
export const flightPathArtifactId = (layerId: string): string => `path-${layerId}`;

export const FlightPathSetArgs = z.object({
  sceneId: z.string().min(1),
  layerId: LayerSchema.shape.id,
  /** The keys to fly; null takes the path away (the engine's own flight again). */
  keys: FlightKeysSchema.nullable(),
});

/** The artifact id a layer's `path` param names, or '' (none). */
export const layerPathId = (layer: Pick<Layer, 'params'>): string => (typeof layer.params?.path === 'string' ? layer.params.path : '');

/**
 * A layer's camera path as it stands: the artifact its `path` param names, and the keys when the artifact carries them in its
 * `src` (a data URL; `keys: null` for a file, which a caller reads itself). Undefined when the layer has no path.
 */
export function layerFlightPath(scene: Pick<Scene, 'artifacts'>, layer: Pick<Layer, 'params'>): { artifact: Artifact | undefined; keys: FlightKeys | null } | undefined {
  const id = layerPathId(layer);
  if (id === '') return undefined;
  const artifact = (scene.artifacts ?? []).find((a) => a.id === id);
  return { artifact, keys: artifact ? flightKeysFromSrc(artifact.src) : null };
}

export function flightPathSet(spec: FilmSpec, args: z.input<typeof FlightPathSetArgs>, opts: WriteOpts): OpResult {
  const stale = checkDraft(spec, opts);
  if (stale) return stale;
  const a = parseArgs(FlightPathSetArgs, args);
  if (!a.ok) return a;
  const scene = findScene(spec, a.value.sceneId);
  if (isRefusal(scene)) return scene;
  const layer = findLayer(scene, a.value.layerId);
  if (isRefusal(layer)) return layer;
  if (!isFlightLayer(layer)) {
    const what = layer.kind === 'procedural' ? `"${layer.generator}"` : layer.kind;
    return refuse('NOT_FLIGHT', `Layer ${layer.id} is a ${what} layer; only an ${FLIGHT_SCENES.join(' or ')} layer flies a camera path.`, { sceneId: scene.id, layerId: layer.id });
  }
  const keys = a.value.keys;
  if (keys && keys.scene !== layer.generator) {
    return refuse('BAD_ARGS', `These keys are a path of the ${keys.scene}, but layer ${layer.id} is the ${layer.generator}.`, { sceneId: scene.id, layerId: layer.id });
  }

  const next = clone(spec);
  const s = next.scenes.find((x) => x.id === scene.id)!;
  const l = s.layers.find((x) => x.id === layer.id)!;
  const id = flightPathArtifactId(layer.id);
  const current = layerPathId(layer);
  const changes: Change[] = [];
  const where = { sceneId: scene.id, layerId: layer.id } as const;

  if (keys) {
    const artifact: Artifact = {
      id,
      kind: 'data',
      title: `Camera path of ${layer.id}`,
      ...flightKeysArtifact(keys),
      note: `flight keys of the ${layer.generator}: ${keys.keys.length} keys over ${flightSeconds(keys)} s`,
    };
    const list = s.artifacts ?? [];
    const at = list.findIndex((x) => x.id === id);
    const before = at >= 0 ? list[at] : undefined;
    if (!before || JSON.stringify(before) !== JSON.stringify(artifact)) {
      if (at >= 0) list[at] = artifact;
      else list.push(artifact);
      s.artifacts = list;
      changes.push({ kind: 'artifact.attach', sceneId: scene.id, field: `artifacts.${id}`, ...(before ? { from: before } : {}), to: artifact, note: `${before ? 'replaced' : 'attached'} the camera path of ${layer.id} (${keys.keys.length} keys)` });
    }
    if (current !== id) {
      l.params = { ...(l.params ?? {}), path: id };
      changes.push({ kind: 'layer.set', ...where, field: 'params.path', ...(current !== '' ? { from: current } : {}), to: id });
    }
  } else {
    if (l.params && 'path' in l.params) {
      const { path: _path, ...rest } = l.params;
      l.params = rest;
      if (current !== '') changes.push({ kind: 'layer.set', ...where, field: 'params.path', from: current, note: `${layer.id} flies the ${layer.generator}'s own flight again` });
    }
    const own = (s.artifacts ?? []).find((x) => x.id === id);
    if (own && artifactUsers(s, id, next).length === 0) {
      s.artifacts = (s.artifacts ?? []).filter((x) => x.id !== id);
      if (s.artifacts.length === 0) delete s.artifacts;
      changes.push({ kind: 'artifact.detach', sceneId: scene.id, field: `artifacts.${id}`, from: own, note: `dropped the camera path of ${layer.id}` });
    }
  }

  const added = sceneErrorsAdded(spec, next, scene.id);
  if (added.length > 0) {
    return refuse('LAYER_ILLEGAL', `That path would leave scene ${scene.id} invalid: ${added.map((p) => p.message).join('; ')}.`, { problems: added.map((p) => ({ kind: p.kind, path: p.path, message: p.message })) });
  }
  return commit(spec, next, changes);
}
