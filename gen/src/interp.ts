/**
 * Exact-time interpolation planning.
 *
 * The question: the film needs a picture at output instant t. The source clip only has pictures at k / sourceFps. A uniform
 * "bake it 10x" pass gives pictures at multiples of 1/(10 x sourceFps), which is almost never the instant the player asks
 * for once the speed is not a whole number, the clock eases, or the export grid is 60 fps over a 24 fps clip. So plan it the
 * other way round: for every output instant, map it through the speed law to a source time, and say which pair of source
 * frames it falls between and how far (tau). Exact hits copy the original frame; the rest are the only frames the
 * interpolator is asked for; a pair across a hard cut is never blended.
 */

/** Maps an output instant (seconds on the exported timeline) to a source instant (seconds in the source clip). */
export type SpeedLaw = (outSeconds: number) => number;

/** Constant speed: 0.1 plays the source ten times slower. */
export const constantSpeed = (rate: number): SpeedLaw => {
  if (!(rate > 0)) throw new Error('speed must be positive');
  return (t) => t * rate;
};

export interface SlowmoClockOptions {
  /** Output instant where the slow-down lands. */
  switchS: number;
  /** Length of the ease into the slow rate. 0 = a hard cut in speed. */
  rampS: number;
  /** Speed after the switch (0.1 = x10 slower). */
  rate: number;
}

export interface SlowmoClock {
  /** Playback speed at an output instant: 1 before the ramp, easing down to `rate` at the switch, `rate` after. */
  rateAt(outS: number): number;
  /** Source instant at an output instant: the integral of `rateAt`. This is the `SpeedLaw`. */
  sourceAt: SpeedLaw;
  /** The output instant at which the source reaches `sourceS` (inverse of `sourceAt`). */
  outAt(sourceS: number): number;
}

const easeOutCubic = (u: number) => 1 - (1 - u) ** 3;

/** Real time, an eased brake, then slow motion. The ease is cubic so the speed has no kink at either end of the ramp. */
export function makeSlowmoClock(o: SlowmoClockOptions): SlowmoClock {
  if (!(o.rate > 0)) throw new Error('rate must be positive');
  const r0 = o.switchS - o.rampS; // ramp start
  const rateAt = (s: number): number => {
    if (s < r0) return 1;
    if (s >= o.switchS || o.rampS === 0) return o.rate;
    return 1 - (1 - o.rate) * easeOutCubic((s - r0) / o.rampS);
  };
  // closed-form integral of the ramp: int_0^u (1 - (1 - v)^3) dv = u - (1 - (1 - u)^4) / 4
  const rampSource = (u: number) => o.rampS * (u - (1 - (1 - u) ** 4) / 4);
  const sourceAt: SpeedLaw = (s) => {
    if (s <= r0) return s;
    if (s >= o.switchS) return r0 + o.rampS - (1 - o.rate) * rampSource(1) + o.rate * (s - o.switchS);
    return r0 + (s - r0) - (1 - o.rate) * rampSource((s - r0) / o.rampS);
  };
  const outAt = (src: number): number => {
    if (src <= r0) return src;
    let lo = r0, hi = r0 + (src - r0) / o.rate + 1; // the clock is monotonic: bisect
    for (let i = 0; i < 60; i++) {
      const mid = (lo + hi) / 2;
      if (sourceAt(mid) < src) lo = mid; else hi = mid;
    }
    return (lo + hi) / 2;
  };
  return { rateAt, sourceAt, outAt };
}

export interface SourceClip {
  fps: number;
  /** Number of frames the clip really holds. */
  frames: number;
  /** Indices of frames that start a new shot: no blending between frame i - 1 and i. */
  cuts?: number[];
}

export interface PlanOptions {
  source: SourceClip;
  /** Frame rate of the exported timeline (the instants we plan are k / targetFps). */
  targetFps: number;
  /** Length of the output in seconds. */
  durationS: number;
  law: SpeedLaw;
  /** Timeline timescale for PTS. Default 90000. */
  timescale?: number;
  /** An instant this close to an original frame is that frame. Default 1e-4 s. */
  exactTolS?: number;
}

export type FrameKind = 'exact' | 'interp' | 'hold';

export interface PlannedFrame {
  /** Index on the output grid. */
  index: number;
  /** Output instant (s). */
  t: number;
  /** Timeline timestamp: the last tick strictly before `t`. */
  pts: number;
  /** Source instant the speed law asked for (s), after clamping to the clip. */
  srcS: number;
  kind: FrameKind;
  /** Source frame index (the earlier frame of the pair for `interp`). */
  j: number;
  /** Position between frame j and j + 1, 0 <= tau < 1. Always 0 for `exact` and `hold`. */
  tau: number;
}

export interface InterpolationPlan {
  frames: PlannedFrame[];
  counts: Record<FrameKind, number>;
  /** Interpolator requests grouped by source pair: [j, j + 1] and every tau wanted inside it. */
  requests: { j: number; taus: number[] }[];
  /** Frames the interpolator must produce (the `interp` count). */
  interpolated: number;
}

/** PTS for instant t at `timescale` ticks per second: the last tick strictly before t, so a player never shows the frame early. */
export const ptsOf = (t: number, timescale = 90000): number => (t > 0 ? Math.ceil(t * timescale - 1e-6) - 1 : 0);

export function planInterpolation(o: PlanOptions): InterpolationPlan {
  const { source, targetFps, durationS } = o;
  if (!(source.fps > 0) || !(targetFps > 0) || source.frames < 1) throw new Error('planInterpolation: bad source or target fps');
  const tol = o.exactTolS ?? 1e-4;
  const scale = o.timescale ?? 90000;
  const cuts = new Set(source.cuts ?? []);
  const lastFrame = source.frames - 1;
  const lastS = lastFrame / source.fps;
  const total = Math.floor(durationS * targetFps + 1e-9);
  const frames: PlannedFrame[] = [];
  let prevPts = -1;
  for (let k = 0; k < total; k++) {
    const t = k / targetFps;
    const pts = ptsOf(t, scale);
    if (pts <= prevPts) continue; // two instants on one tick: keep the first
    prevPts = pts;
    const srcS = Math.min(lastS, Math.max(0, o.law(t)));
    const s = srcS * source.fps;
    const nearest = Math.round(s);
    if (Math.abs(srcS - nearest / source.fps) <= tol || s >= lastFrame) {
      frames.push({ index: k, t, pts, srcS, kind: 'exact', j: Math.min(nearest, lastFrame), tau: 0 });
      continue;
    }
    const j = Math.floor(s);
    const tau = s - j;
    if (cuts.has(j + 1)) frames.push({ index: k, t, pts, srcS, kind: 'hold', j: tau < 0.5 ? j : j + 1, tau: 0 });
    else frames.push({ index: k, t, pts, srcS, kind: 'interp', j, tau });
  }
  const counts: Record<FrameKind, number> = { exact: 0, interp: 0, hold: 0 };
  const byPair = new Map<number, number[]>();
  for (const f of frames) {
    counts[f.kind]++;
    if (f.kind === 'interp') byPair.set(f.j, [...(byPair.get(f.j) ?? []), f.tau]);
  }
  const requests = [...byPair.entries()].sort((a, b) => a[0] - b[0]).map(([j, taus]) => ({ j, taus }));
  return { frames, counts, requests, interpolated: counts.interp };
}

export interface UniformBakeError {
  /** Largest distance, in source frames, between a wanted tau and the nearest tau a uniform xN bake has. */
  maxTauError: number;
  /** The same in milliseconds of source time. */
  maxMs: number;
  /** Frames whose wanted tau a xN bake cannot hit exactly (error above `tol`). */
  missed: number;
  /** All interpolated frames in the plan. */
  of: number;
}

/**
 * What a uniform xN bake would have cost in accuracy: every wanted tau snaps to the nearest k / N. For x10 slow motion on
 * the clip's own frame rate it snaps to nothing (tau is already k / 10); on a 60 fps export or an eased clock it does not.
 */
export function uniformBakeError(plan: InterpolationPlan, sourceFps: number, n: number, tol = 1e-6): UniformBakeError {
  let max = 0, missed = 0, of = 0;
  for (const f of plan.frames) {
    if (f.kind !== 'interp') continue;
    of++;
    const snapped = Math.round(f.tau * n) / n;
    const err = Math.abs(f.tau - snapped);
    if (err > tol) missed++;
    if (err > max) max = err;
  }
  return { maxTauError: max, maxMs: (max / sourceFps) * 1000, missed, of };
}
