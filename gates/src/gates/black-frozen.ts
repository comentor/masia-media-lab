/**
 * black-frozen: no black frame the film did not mean, and no picture that stops.
 *
 * BLACK. A frame is black when its brightest pixel is at or under `blackYmax` (limited-range black is luma 16, so 40
 * leaves room for encoder noise). The test is the brightest pixel, not the mean: a night scene with stars has a very
 * dark mean and is not black; an empty frame has nothing bright in it. A run shorter than `blackMinS` passes except
 * at the very ends, where a fade in and a fade out are allowed to be black for `blackEdgeS`.
 *
 * FROZEN. A frame is a copy of the one before when its YDIF is at or under `frozenYdif` (an encoded still picture
 * differs from itself by hundredths of a level; one frame between two copies may differ by up to `frozenBlipYdif`,
 * which is what an encoder's keyframe refresh does to a still picture). A run of copies of `frozenMinS` or longer is
 * a frozen picture: the look of a recording that stopped. A hold the film means (a title card) is shorter than the
 * limit, or it is listed with `--hold from-to` (seconds).
 */
import { DEFAULTS, type Thresholds } from '../thresholds.ts';
import { clock, round, runsOf, unmeasured, unreadable } from '../stats.ts';
import type { GateResult, VideoSeries } from '../types.ts';

export interface Run {
  readonly fromS: number;
  readonly toS: number;
}

/** Seconds the run [first, end) covers: from the first frame's time to the end of the last frame. */
function runSpan(series: VideoSeries, first: number, end: number, frameS: number): Run {
  return { fromS: series.t[first]!, toS: series.t[end - 1]! + frameS };
}

export function blackRuns(series: VideoSeries, fps: number, th: Thresholds = DEFAULTS): Run[] {
  const frameS = 1 / fps;
  return runsOf(series.ymax.length, (i) => series.ymax[i]! <= th.blackYmax).map(([a, b]) => runSpan(series, a, b, frameS));
}

export function frozenRuns(series: VideoSeries, fps: number, th: Thresholds = DEFAULTS): Run[] {
  const frameS = 1 / fps;
  // frame i is a copy when YDIF(i) is tiny; the run of copies begins one frame earlier (the frame being copied).
  const y = series.ydif;
  // A keyframe of a lossy encode refreshes the picture's noise: one frame in a freeze shows a small difference.
  const still = (i: number): boolean =>
    i > 0 && (y[i]! <= th.frozenYdif || (y[i]! <= th.frozenBlipYdif && i + 1 < y.length && y[i - 1]! <= th.frozenYdif && y[i + 1]! <= th.frozenYdif));
  return runsOf(y.length, still).map(([a, b]) => runSpan(series, a - 1, b, frameS));
}

export interface BlackFrozenOptions {
  /** Stretches (seconds on the film) where a hold is meant; a frozen run inside one is not a failure. */
  readonly allowFrozen?: readonly Run[];
}

export function gateBlackFrozen(series: VideoSeries, fps: number, durationS: number, opts: BlackFrozenOptions = {}, th: Thresholds = DEFAULTS): GateResult {
  const unread = unreadable(series);
  if (unread) return unmeasured('black-frozen', 'no black frame the film did not mean, and no picture that stops', unread);
  const blacks = blackRuns(series, fps, th);
  const frozen = frozenRuns(series, fps, th);
  const allow = opts.allowFrozen ?? [];

  // frame times are printed to six decimals, so a run of whole frames measures a hair off its length: a limit is judged
  // to half a frame (a 1e-9 slack let a fade of exactly 30 frames fail, and a freeze of exactly 90 frames pass)
  const slack = 0.5 / fps;
  const badBlack = blacks.filter((r) => {
    const length = r.toS - r.fromS;
    const atEdge = r.fromS <= 1 / fps + 1e-6 || r.toS >= durationS - 1 / fps - 1e-6;
    return length >= th.blackMinS - slack && !(atEdge && length <= th.blackEdgeS + slack);
  });
  const badFrozen = frozen.filter((r) => r.toS - r.fromS >= th.frozenMinS - slack && !allow.some((a) => r.fromS >= a.fromS - 1e-6 && r.toS <= a.toS + 1e-6));

  const longestBlack = blacks.reduce((n, r) => Math.max(n, r.toS - r.fromS), 0);
  const longestFrozen = frozen.reduce((n, r) => Math.max(n, r.toS - r.fromS), 0);
  const detail = [
    ...badBlack.map((r) => `black ${clock(r.fromS)} - ${clock(r.toS)} (${round(r.toS - r.fromS, 2)} s)`),
    ...badFrozen.map((r) => `frozen ${clock(r.fromS)} - ${clock(r.toS)} (${round(r.toS - r.fromS, 2)} s)`),
  ];

  return {
    id: 'black-frozen',
    status: badBlack.length === 0 && badFrozen.length === 0 ? 'PASS' : 'FAIL',
    measured: `${blacks.length} black runs (longest ${round(longestBlack, 2)} s), ${frozen.length} frozen runs (longest ${round(longestFrozen, 2)} s)`,
    rule:
      `no black run of ${th.blackMinS} s or more (brightest pixel <= luma ${th.blackYmax}; a fade at the very first or last frame may last ${th.blackEdgeS} s), ` +
      `no frozen run of ${th.frozenMinS} s or more (YDIF <= ${th.frozenYdif})`,
    detail,
    data: {
      blackRuns: blacks.length,
      blackFailures: badBlack.length,
      longestBlackS: round(longestBlack, 3),
      frozenRuns: frozen.length,
      frozenFailures: badFrozen.length,
      longestFrozenS: round(longestFrozen, 3),
    },
  };
}
