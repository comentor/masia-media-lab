import type { FilmSpec, Layer, Scene } from '../types.ts';

/** A scene placed on the film clock. Parked scenes are not on it. */
export interface TimedScene {
  scene: Scene;
  /** Index among the scenes that play (parked ones removed). */
  index: number;
  startMs: number;
  /** Scene content ends here: start + durMs. */
  endMs: number;
  /** The pause after the scene ends here: end + pauseMs. The next scene starts here. */
  tailMs: number;
}

export interface Timeline {
  scenes: readonly TimedScene[];
  totalMs: number;
}

/** Lay the playing scenes end to end: each takes `durMs + pauseMs`. */
export function buildTimeline(spec: Pick<FilmSpec, 'scenes'>): Timeline {
  const scenes: TimedScene[] = [];
  let t = 0;
  for (const scene of spec.scenes) {
    if (scene.parked) continue;
    scenes.push({ scene, index: scenes.length, startMs: t, endMs: t + scene.durMs, tailMs: t + scene.durMs + scene.pauseMs });
    t += scene.durMs + scene.pauseMs;
  }
  return { scenes, totalMs: t };
}

export interface Located {
  cur: TimedScene;
  /** Scene-local time of `cur` (ms since its start). */
  localMs: number;
  /** The scene before it, when `cur` is not the first. */
  prev: TimedScene | null;
  /** Scene-local time of `prev` at this instant: it keeps running past its own tail while a transition plays. */
  prevLocalMs: number | null;
}

/** Which scene owns film time `tMs` (clamped to the film). Null for an empty film. */
export function locate(tl: Timeline, tMs: number): Located | null {
  const n = tl.scenes.length;
  if (n === 0) return null;
  const t = Math.min(Math.max(tMs, 0), tl.totalMs);
  // the last scene whose start is <= t
  let lo = 0;
  let hi = n - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (tl.scenes[mid]!.startMs <= t) lo = mid;
    else hi = mid - 1;
  }
  const cur = tl.scenes[lo]!;
  const prev = lo > 0 ? tl.scenes[lo - 1]! : null;
  return { cur, localMs: t - cur.startMs, prev, prevLocalMs: prev ? t - prev.startMs : null };
}

/**
 * Is a layer on screen at scene-local time `localMs`? A layer that runs to the end of its scene (endMs >= durMs) also
 * stays through the scene's pause and through the transition that follows it, so the picture does not vanish in the
 * breathing room after the last word.
 */
export function layerVisible(layer: Pick<Layer, 'startMs' | 'endMs'>, scene: Pick<Scene, 'durMs'>, localMs: number): boolean {
  if (localMs < layer.startMs) return false;
  return localMs < layer.endMs || layer.endMs >= scene.durMs;
}
