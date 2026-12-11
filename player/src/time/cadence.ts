import type { FilmSpec, Layer } from '../types.ts';
import { clipTimeMs } from './retime.ts';
import { frameAtMs } from './frame-grid.ts';
import { layerVisible, sceneSpans } from './timeline.ts';

/**
 * Cadence prediction: how evenly a clip moves on the film's frame grid, computed BEFORE a frame is rendered.
 *
 * A 24 fps clip played at x1.12 on a 25 fps film advances 24 * 1.12 / 25 = 1.075 clip frames per film frame. That is
 * not a whole number, so most film frames step one clip frame and every 13th steps two: a stutter the viewer feels as
 * judder. On a 60 fps grid the same clip advances 0.448 per film frame: each clip frame is held for two or three film
 * frames, the 3:2 pulldown of 24p on a 60 Hz screen, also a visible judder. A 30 fps clip at x1 on that grid holds
 * every frame for exactly two film frames: calm, because the picture's speed never changes.
 * What counts is whether the speed of the PICTURE changes, not whether the arithmetic is a whole number.
 *
 * The walk: for every film frame a video layer is visible, take the clip instant the player would show
 * (`clipTimeMs`), the clip frame under it (floor(s * clipFps)), then look at the PICTURE CHANGES: each change steps
 * `a` clip frames after the picture held for `h` film frames, so its speed is a / h clip frames per film frame.
 *   spread       (fastest change - slowest change) / mean speed: how hard one hitch jolts the motion (0 = even)
 *   hitchesPerS  changes per second that leave the commonest (a, h) pattern
 * IRREGULAR = spread >= SPREAD_MAX and hitchesPerS >= HITCHES_PER_S_MAX: at least one jolt a second that changes the
 * picture's speed by a third or more. A clip held on its last frame and a layer that is hidden are not hitches.
 */
export const CADENCE_SPREAD_MAX = 1 / 3;
export const CADENCE_HITCHES_PER_S_MAX = 1;
export const CADENCE_RULE =
  `irregular when the picture jolts at least ${CADENCE_HITCHES_PER_S_MAX}x/s and a jolt changes its speed by >= ` +
  `${Math.round(CADENCE_SPREAD_MAX * 100)}% (spread = (fastest - slowest picture change) / mean speed)`;

const FRAME_EPS = 1e-6;

export interface ClipFacts {
  fps: number;
  durationS: number;
}

export interface CadenceVerdict {
  /** Film frames in which the layer was visible and its clip running. */
  filmFrames: number;
  /** Clip frames advanced per film frame: mean, min, max. */
  advance: { mean: number; min: number; max: number };
  spread: number;
  hitchesPerS: number;
  irregular: boolean;
  /** The commonest (a, h) pattern as a string, e.g. "1/1" or "1/2". */
  pattern: string;
}

/**
 * The verdict from one layer's samples: `[film frame index, clip frame]` for every counted film frame, in order. A gap
 * in the film frame index or a backwards step (a loop's wrap) starts the run over.
 */
export function cadenceOfSamples(samples: readonly (readonly [number, number])[], filmFps: number): CadenceVerdict {
  const advances: number[] = [];
  const changes: [number, number][] = [];
  let lastChange: number | null = null;
  for (let i = 1; i < samples.length; i += 1) {
    const [k0, c0] = samples[i - 1]!;
    const [k1, c1] = samples[i]!;
    if (k1 !== k0 + 1 || c1 < c0) {
      lastChange = null;
      continue;
    }
    const a = c1 - c0;
    advances.push(a);
    if (a === 0) continue;
    if (lastChange !== null) changes.push([a, k1 - lastChange]);
    lastChange = k1;
  }
  const mean = advances.length ? advances.reduce((x, y) => x + y, 0) / advances.length : 0;
  let spread = 0;
  let hitches = 0;
  let pattern = '-';
  if (changes.length > 0) {
    const speeds = changes.map(([a, h]) => a / h);
    const meanSpeed = changes.reduce((s, [a]) => s + a, 0) / changes.reduce((s, [, h]) => s + h, 0);
    spread = (Math.max(...speeds) - Math.min(...speeds)) / meanSpeed;
    const counts = new Map<string, number>();
    for (const [a, h] of changes) counts.set(`${a}/${h}`, (counts.get(`${a}/${h}`) ?? 0) + 1);
    const commonest = [...counts].sort((x, y) => y[1] - x[1])[0]!;
    pattern = commonest[0];
    hitches = changes.length - commonest[1];
  }
  const seconds = samples.length / filmFps;
  const hitchesPerS = seconds > 0 ? hitches / seconds : 0;
  return {
    filmFrames: samples.length,
    advance: {
      mean: round3(mean),
      min: advances.length ? Math.min(...advances) : 0,
      max: advances.length ? Math.max(...advances) : 0,
    },
    spread: round3(spread),
    hitchesPerS: round3(hitchesPerS),
    irregular: spread >= CADENCE_SPREAD_MAX - FRAME_EPS && hitchesPerS >= CADENCE_HITCHES_PER_S_MAX,
    pattern,
  };
}

/**
 * The cadence of a constant-rate clip on a grid, from three numbers (no spec needed): clip fps, film fps, playback
 * rate, over `seconds` of film. For a quick answer before authoring ("will 24 fps at x1.12 judder at 30?").
 */
export function cadenceOfRate(opts: { clipFps: number; filmFps: number; rate: number; seconds?: number }): CadenceVerdict {
  const frames = Math.round((opts.seconds ?? 10) * opts.filmFps);
  const samples: [number, number][] = [];
  for (let k = 0; k < frames; k += 1) {
    const sMs = (frameAtMs(k, opts.filmFps) * opts.rate);
    samples.push([k, Math.floor((sMs / 1000) * opts.clipFps + FRAME_EPS)]);
  }
  return cadenceOfSamples(samples, opts.filmFps);
}

export interface LayerCadence extends CadenceVerdict {
  sceneId: string;
  layerId: string;
  src: string;
}

export interface CadenceOptions {
  /** Facts of a clip by its `src`; a layer whose clip is unknown is skipped and listed in `unknown`. */
  clipOf: (src: string) => ClipFacts | undefined;
  fps?: number;
}

export interface FilmCadence {
  fps: number;
  rule: string;
  layers: LayerCadence[];
  irregular: LayerCadence[];
  unknown: string[];
}

/** Predict the cadence of every video layer of the film, walking the film grid exactly as the player will. */
export function predictFilmCadence(spec: Pick<FilmSpec, 'scenes' | 'fps'>, opts: CadenceOptions): FilmCadence {
  const fps = opts.fps ?? spec.fps;
  const layers: LayerCadence[] = [];
  const unknown = new Set<string>();
  for (const span of sceneSpans(spec)) {
    const scene = spec.scenes[span.index]!;
    const videos = scene.layers.filter((l): l is Layer & { src: string } => l.kind === 'video' && typeof l.src === 'string');
    for (const layer of videos) {
      const clip = opts.clipOf(layer.src);
      if (!clip || !(clip.fps > 0) || !(clip.durationS > 0)) {
        unknown.add(layer.src);
        continue;
      }
      const samples: [number, number][] = [];
      const firstK = Math.max(0, Math.floor((span.startMs * fps) / 1000) - 1);
      for (let k = firstK; frameAtMs(k, fps) < span.endMs; k += 1) {
        const t = frameAtMs(k, fps);
        if (t < span.startMs) continue;
        const local = t - span.startMs; // the pause after the scene holds a frame: not sampled, not a hitch
        if (!layerVisible(layer, scene, local)) continue;
        const s = clipTimeMs(layer.video, local - layer.startMs) / 1000;
        if (s >= clip.durationS) continue; // held on the last frame: by design, not a hitch
        samples.push([k, Math.floor(s * clip.fps + FRAME_EPS)]);
      }
      layers.push({ sceneId: scene.id, layerId: layer.id, src: layer.src, ...cadenceOfSamples(samples, fps) });
    }
  }
  return { fps, rule: CADENCE_RULE, layers, irregular: layers.filter((l) => l.irregular), unknown: [...unknown] };
}

function round3(x: number): number {
  return Math.round(x * 1000) / 1000;
}
