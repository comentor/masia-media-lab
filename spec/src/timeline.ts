/**
 * Derived film time. Scenes store no absolute start; it follows from the played scenes before them.
 *
 *   start(i+1) = start(i) + durMs(i) + pauseMs(i)
 *
 * Parked scenes are skipped. This file is the single place that turns scene order into film time:
 * the player, the exporter and the ops (relay, split) all read it, so they cannot drift apart.
 */
import type { FilmSpec, Scene } from './schema.ts';

export interface SceneSpan {
  sceneId: string;
  /** Index in spec.scenes. */
  index: number;
  /** 1-based position among played scenes: the number a person reads as "scene N". */
  place: number;
  startMs: number;
  /** startMs + durMs. */
  endMs: number;
  /** endMs + pauseMs: where the next scene starts. */
  pauseEndMs: number;
}

export function playedScenes(spec: Pick<FilmSpec, 'scenes'>): Scene[] {
  return spec.scenes.filter((s) => !s.parked);
}

export function sceneSpans(spec: Pick<FilmSpec, 'scenes'>): SceneSpan[] {
  const out: SceneSpan[] = [];
  let at = 0;
  let place = 0;
  spec.scenes.forEach((s, index) => {
    if (s.parked) return;
    place += 1;
    out.push({ sceneId: s.id, index, place, startMs: at, endMs: at + s.durMs, pauseEndMs: at + s.durMs + s.pauseMs });
    at += s.durMs + s.pauseMs;
  });
  return out;
}

/** Film length, ms: the end of the last played scene's pause. 0 for a film without played scenes. */
export function totalDurationMs(spec: Pick<FilmSpec, 'scenes'>): number {
  const spans = sceneSpans(spec);
  return spans.length === 0 ? 0 : spans[spans.length - 1]!.pauseEndMs;
}

export interface ResolvedTime {
  sceneId: string;
  place: number;
  /** Time inside the scene, ms. During the pause it stays on the scene's last millisecond (frame held). */
  localMs: number;
  inPause: boolean;
  /**
   * Set while the scene's `transitionIn` is running (the first `ms` of the scene, kind != cut).
   * The outgoing scene is drawn at `fromLocalMs` (its held last frame); `fromSceneId` is null for the
   * first scene, which fades in from black.
   *  - crossfade: mix = progress (0 = all outgoing, 1 = all incoming)
   *  - dip: through black; first half fades the outgoing frame out, second half fades the incoming in
   */
  transition: null | {
    kind: 'crossfade' | 'dip';
    progress: number;
    fromSceneId: string | null;
    fromLocalMs: number;
  };
}

/** What to draw at film time `tMs`. Returns null at or after the end of the film, or before 0. */
export function resolveTime(spec: Pick<FilmSpec, 'scenes'>, tMs: number): ResolvedTime | null {
  const spans = sceneSpans(spec);
  if (tMs < 0) return null;
  for (let i = 0; i < spans.length; i += 1) {
    const span = spans[i]!;
    if (tMs >= span.pauseEndMs) continue;
    const scene = spec.scenes[span.index]!;
    const raw = tMs - span.startMs;
    const inPause = raw >= scene.durMs;
    const localMs = inPause ? scene.durMs - 1 : raw;
    let transition: ResolvedTime['transition'] = null;
    const tr = scene.transitionIn;
    if (!inPause && tr.kind !== 'cut' && tr.ms > 0 && raw < tr.ms) {
      const prev = i > 0 ? spec.scenes[spans[i - 1]!.index]! : null;
      transition = {
        kind: tr.kind,
        progress: raw / tr.ms,
        fromSceneId: prev ? prev.id : null,
        fromLocalMs: prev ? Math.max(0, prev.durMs - 1) : 0,
      };
    }
    return { sceneId: scene.id, place: span.place, localMs, inPause, transition };
  }
  return null;
}
