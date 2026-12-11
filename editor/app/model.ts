/** Pure helpers the components share; no React in here, so they are unit-tested in node. */
import { resolveTime, sceneSpans, totalDurationMs, type FilmSpec, type Layer, type Scene, type Sentence } from '@masia-media-lab/spec';

export { sceneSpans, totalDurationMs };

export const seconds = (ms: number): string => `${(ms / 1000).toFixed(ms >= 100_000 ? 0 : 1)} s`;

export function clock(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

/** Move `ids[from]` to index `to`; returns the new order (the input is not touched). */
export function moveId(ids: readonly string[], from: number, to: number): string[] {
  const next = [...ids];
  const [moved] = next.splice(from, 1);
  if (moved === undefined) return next;
  next.splice(to, 0, moved);
  return next;
}

/** Layers on screen at scene-local time `localMs`, bottom to top. */
export function activeLayers(scene: Scene, localMs: number): Layer[] {
  return scene.layers.filter((l) => localMs >= l.startMs && localMs < l.endMs);
}

export function activeSentence(scene: Scene, localMs: number): Sentence | undefined {
  return scene.sentences.find((s) => localMs >= s.startMs && localMs < s.endMs);
}

export interface Moment {
  scene: Scene;
  localMs: number;
  inPause: boolean;
}

/** The scene and scene-local time at film time `tMs`; null outside the film. */
export function momentAt(spec: FilmSpec, tMs: number): Moment | null {
  const at = resolveTime(spec, tMs);
  if (!at) return null;
  const scene = spec.scenes.find((s) => s.id === at.sceneId);
  return scene ? { scene, localMs: at.localMs, inPause: at.inPause } : null;
}

/** Film time of the start of scene `id`, or null when it is parked (the film does not play it). */
export function startOf(spec: FilmSpec, id: string): number | null {
  return sceneSpans(spec).find((s) => s.sceneId === id)?.startMs ?? null;
}

export function pickLang(text: Record<string, string>, languages: readonly string[]): string {
  for (const lang of languages) if (text[lang] !== undefined) return text[lang] as string;
  return Object.values(text)[0] ?? '';
}

export function basenameOf(src: string | undefined): string {
  if (!src) return '';
  return src.split(/[\\/]/).pop() ?? src;
}
