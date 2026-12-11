import type { FilmSpec, Layer, Scene } from '../schema.ts';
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
 * End of everything already recorded in the scene: sentences, layers, the masia span and the transition.
 * A scene may not be shortened below this (the production tool refused with SCENE_DUR_BELOW_MATERIAL).
 */
export function materialEndMs(scene: Scene): number {
  let end = scene.transitionIn.kind === 'cut' ? 0 : scene.transitionIn.ms;
  for (const s of scene.sentences) end = Math.max(end, s.endMs);
  for (const l of scene.layers) end = Math.max(end, l.endMs);
  if (scene.masia) end = Math.max(end, scene.masia.endMs);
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
