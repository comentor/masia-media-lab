/**
 * sceneRenderAdd: put a render of one scene into the film, parked, next to what the scene plays.
 *
 * A render is a video file of a stretch of one scene (a single-scene render: the export's `--scene`). It goes in as two things at
 * once, in one draft version: a video artifact of the scene (the file, its hash and size) and a NEW parked video layer that plays
 * it over the same stretch. Nothing the scene plays is replaced or moved: the render is there to be looked at, and unparked only
 * by a person who wants it in the cut.
 */
import { z } from 'zod';
import type { Artifact, FilmSpec, Layer } from '../schema.ts';
import { checkDraft, clone, commit, parseArgs, refuse, type Change, type OpResult, type WriteOpts } from './result.ts';
import { findScene, isRefusal, sceneErrorsAdded } from './util.ts';

const ms = z.number().int().min(0);

export const SceneRenderAddArgs = z.object({
  sceneId: z.string().min(1),
  /** The video, relative to the film file (or a URL). */
  src: z.string().min(1),
  /** The stretch of the scene the video covers, ms inside the scene. */
  fromMs: ms,
  toMs: ms,
  /** A few words on how it was made: which layers, what size. */
  note: z.string().optional(),
  sha256: z.string().regex(/^[0-9a-f]{64}$/).optional(),
  bytes: z.number().int().min(0).optional(),
});

/** The id the next render of a scene gets: `render-<scene>`, then `render-<scene>-2`, ... (free among layers, shelf and artifacts). */
export function renderId(scene: { id: string; layers: readonly Pick<Layer, 'id'>[]; shelf: readonly { id: string }[]; artifacts?: readonly Pick<Artifact, 'id'>[] }): string {
  const taken = new Set([...scene.layers.map((l) => l.id), ...scene.shelf.map((r) => r.id), ...(scene.artifacts ?? []).map((a) => a.id)]);
  const base = `render-${scene.id}`;
  if (!taken.has(base)) return base;
  for (let k = 2; ; k++) if (!taken.has(`${base}-${k}`)) return `${base}-${k}`;
}

export function sceneRenderAdd(spec: FilmSpec, args: z.input<typeof SceneRenderAddArgs>, opts: WriteOpts): OpResult {
  const stale = checkDraft(spec, opts);
  if (stale) return stale;
  const a = parseArgs(SceneRenderAddArgs, args);
  if (!a.ok) return a;
  const scene = findScene(spec, a.value.sceneId);
  if (isRefusal(scene)) return scene;
  const { fromMs, toMs, src } = a.value;
  if (!(fromMs < toMs) || toMs > scene.durMs) {
    return refuse('WINDOW_OUT_OF_SCENE', `Window ${fromMs}..${toMs} ms does not fit scene ${scene.id} (0..${scene.durMs} ms, start before end).`, { sceneId: scene.id, fromMs, toMs, durMs: scene.durMs });
  }
  const id = renderId(scene);
  const layerId = id;
  const next = clone(spec);
  const s = next.scenes.find((x) => x.id === scene.id)!;
  const artifact: Artifact = {
    id,
    kind: 'video',
    title: `Render of ${scene.id}, ${fromMs / 1000}-${toMs / 1000} s`,
    src,
    ...(a.value.sha256 ? { sha256: a.value.sha256 } : {}),
    ...(a.value.bytes !== undefined ? { bytes: a.value.bytes } : {}),
    ...(a.value.note ? { note: a.value.note } : {}),
  };
  const layer: Layer = { id: layerId, kind: 'video', src, startMs: fromMs, endMs: toMs, z: 0, opacity: 1, fit: 'cover', parked: true };
  s.artifacts = [...(s.artifacts ?? []), artifact];
  s.layers.push(layer);
  const changes: Change[] = [
    { kind: 'artifact.attach', sceneId: scene.id, field: `artifacts.${id}`, to: artifact, note: `the render ${src}` },
    { kind: 'layer.add', sceneId: scene.id, layerId, to: { kind: 'video', startMs: fromMs, endMs: toMs, parked: true }, note: 'parked: the scene plays what it played' },
  ];
  const added = sceneErrorsAdded(spec, next, scene.id);
  if (added.length > 0) {
    return refuse('LAYER_ILLEGAL', `The render would leave scene ${scene.id} invalid: ${added.map((p) => p.message).join('; ')}.`, { problems: added.map((p) => ({ kind: p.kind, path: p.path, message: p.message })) });
  }
  return commit(spec, next, changes);
}
