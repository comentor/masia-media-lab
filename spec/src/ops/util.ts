import type { FilmSpec, Layer, Scene } from '../schema.ts';
import { validate, type Problem } from '../validate.ts';
import { refuse, type Refusal } from './result.ts';

export function findScene(spec: FilmSpec, id: string): Scene | Refusal {
  const scene = spec.scenes.find((s) => s.id === id);
  return scene ?? refuse('SCENE_UNKNOWN', `There is no scene "${id}". Scenes: ${spec.scenes.map((s) => s.id).join(', ') || '(none)'}.`, { id });
}

export function findLayer(scene: Scene, layerId: string): Layer | Refusal {
  const layer = scene.layers.find((l) => l.id === layerId);
  return layer ?? refuse('LAYER_UNKNOWN', `Scene ${scene.id} has no layer "${layerId}". Layers: ${scene.layers.map((l) => l.id).join(', ') || '(none)'}.`, { sceneId: scene.id, layerId });
}

export const isRefusal = (v: unknown): v is Refusal => typeof v === 'object' && v !== null && (v as { ok?: unknown }).ok === false;

/**
 * End of everything already recorded in the scene: sentences, layers, the masia span, the transition and the starts of its effects.
 * A scene may not be shortened below this (the production tool refused with SCENE_DUR_BELOW_MATERIAL).
 */
export function materialEndMs(scene: Scene): number {
  let end = scene.transitionIn.kind === 'cut' ? 0 : scene.transitionIn.ms;
  for (const s of scene.sentences) end = Math.max(end, s.endMs);
  for (const l of scene.layers) end = Math.max(end, l.endMs);
  if (scene.masia) end = Math.max(end, scene.masia.endMs);
  // an effect starts inside its scene; where it rings out is its own business
  for (const fx of scene.sfx ?? []) end = Math.max(end, fx.startMs + 1);
  return end;
}

/** Next free scene id in the film's own style: s01, s02, ... (width grows past 99). */
export function nextSceneId(spec: Pick<FilmSpec, 'scenes'>): string {
  const taken = new Set(spec.scenes.map((s) => s.id));
  let max = 0;
  let width = 2;
  for (const s of spec.scenes) {
    const m = /^s(\d+)$/.exec(s.id);
    if (m) {
      max = Math.max(max, Number(m[1]));
      width = Math.max(width, m[1]!.length);
    }
  }
  let n = max + 1;
  for (;;) {
    const id = `s${String(n).padStart(width, '0')}`;
    if (!taken.has(id)) return id;
    n += 1;
  }
}

export function nextLayerId(scene: Pick<Scene, 'layers' | 'shelf'>, prefix: string): string {
  const taken = new Set([...scene.layers.map((l) => l.id), ...scene.shelf.map((r) => r.id)]);
  let n = 1;
  while (taken.has(`${prefix}${n}`)) n += 1;
  return `${prefix}${n}`;
}

/** The narration window of a scene: first sentence start to last sentence end. */
export function narrationWindow(scene: Scene): { startMs: number; endMs: number } | null {
  if (scene.sentences.length === 0) return null;
  return {
    startMs: Math.min(...scene.sentences.map((s) => s.startMs)),
    endMs: Math.max(...scene.sentences.map((s) => s.endMs)),
  };
}

/**
 * An id is an ADDRESS into scene `from` when it is `<from>.<rest>` or `<from>:<rest>` as a whole string
 * (sentence "s02.3", layer "s02:sky"). Such ids follow the scene when it is renamed or split off.
 * An id that merely contains the scene id somewhere ("notes-for-s02", "s020.x") is a mention and stays untouched.
 */
export function rewriteAddress(id: string, from: string, to: string): string {
  const sep = id[from.length];
  if (id.length > from.length + 1 && id.startsWith(from) && (sep === '.' || sep === ':')) return to + id.slice(from.length);
  return id;
}

/**
 * Error-severity problems in one scene that the edit introduced (problems the scene already had are not
 * blamed on the edit). The layer ops use it as a last gate so they never hand back a film that validate() rejects; the
 * other ops check their own preconditions instead (a transition longer than its scene, a scene shorter than its narration).
 */
export function sceneErrorsAdded(before: FilmSpec, after: FilmSpec, sceneId: string): Problem[] {
  const key = (p: Problem): string => `${p.kind}|${p.path}|${p.message}`;
  const had = new Set(validate(before).filter((p) => p.severity === 'error' && p.sceneId === sceneId).map(key));
  return validate(after).filter((p) => p.severity === 'error' && p.sceneId === sceneId && !had.has(key(p)));
}
