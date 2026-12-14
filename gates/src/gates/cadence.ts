/**
 * cadence: does the picture move evenly on the frame grid.
 *
 * A scene clip shot at 24 or 30 fps and played at a different speed is sampled once per film frame. When the clip
 * frame advances by a fractional amount, some film frames step one clip frame further than their neighbours (a spike
 * in the luma difference) and some repeat the previous picture (a near-duplicate). The 25 fps master of the film did
 * that on two scenes: a double step twice a second on one, a 1-1-1-2 stair on the other. The cure was a 60 fps grid
 * and clip copies synthesized at the exact instants; this gate is the witness on the finished mp4.
 *
 * Per frame i, with ref = median YDIF of the `neighbours` frames each side (inside the same span):
 *   ref < stillYdif          the picture is still: not judged (a still scene shows nothing, in either direction)
 *   YDIF < dupShare  * ref   near-duplicate: the picture repeated
 *   YDIF > spikeShare * ref  spike: the picture stepped further than its neighbours
 * and, to count, the deviation YDIF - ref must also exceed `cadenceNoiseK` MAD-based sigmas (1.4826 x MAD) of the
 * deviations within `cadenceNoiseS` seconds either side. A pan or a camera move has a smooth YDIF, so one repeated
 * frame in it is plain; generated footage (water, rain, particles) swings its YDIF by tens of percent from frame to
 * frame on its own, so a frame inside that swing is not evidence of a hitch. A clean, periodic repeat (a 24 fps clip
 * on a 30 or 60 fps grid) is not jitter: most of its frames deviate in the same way, the sigma stays small, and it is
 * flagged. K = 0 turns the test off: the strict rule counts every frame that clears the two shares, which on the
 * published film also counts the jitter of its generated pages (the README has both numbers).
 *
 * The first frame of a span is a cut, not motion: never judged. A span is irregular when it jolts at least
 * `hitchesPerSecMax` times per second of the span; the share of frames that could be judged is reported with it (a
 * mostly still page cannot fail on a handful of frames, and cannot vouch either).
 *
 * Separately, the timestamps: an interval between frames that is off the nominal one by more than `ptsSlack` of a frame
 * is a frame the encoder dropped or doubled.
 */
import { DEFAULTS, type Thresholds } from '../thresholds.ts';
import { clock, median, round, unmeasured, unreadable } from '../stats.ts';
import type { GateResult, VideoSeries } from '../types.ts';

/** A stretch of frames judged on its own (a page of the film, or the whole file): [first, end). */
export interface Span {
  readonly label: string;
  readonly first: number;
  readonly end: number;
}

export interface SpanVerdict {
  readonly label: string;
  readonly frames: number;
  readonly judged: number;
  readonly still: number;
  readonly nearDups: number;
  readonly spikes: number;
  /** Hitches (near-dups + spikes) per second of the span. */
  readonly hitchesPerSec: number;
}

export function judgeSpans(ydif: readonly number[], spans: readonly Span[], fps: number, th: Thresholds = DEFAULTS): SpanVerdict[] {
  const half = Math.max(2, Math.round(th.cadenceNoiseS * fps));
  return spans.map(({ label, first, end }) => {
    const last = Math.min(end, ydif.length);
    // reference and deviation of every frame of the span
    const ref = new Array<number>(last).fill(Number.NaN);
    const dev = new Array<number>(last).fill(Number.NaN);
    for (let i = first + 1; i < last; i += 1) {
      const nb: number[] = [];
      for (let d = 1; d <= th.neighbours; d += 1) {
        if (i - d > first) nb.push(ydif[i - d]!);
        if (i + d < last) nb.push(ydif[i + d]!);
      }
      ref[i] = median(nb);
      dev[i] = ydif[i]! - ref[i]!;
    }
    let still = 0;
    let nearDups = 0;
    let spikes = 0;
    let judged = 0;
    for (let i = first + 1; i < last; i += 1) {
      if (!(ref[i]! >= th.stillYdif)) {
        still += 1;
        continue;
      }
      judged += 1;
      const y = ydif[i]!;
      const isDup = y < th.dupShare * ref[i]!;
      const isSpike = !isDup && y > th.spikeShare * ref[i]!;
      if (!isDup && !isSpike) continue;
      if (th.cadenceNoiseK > 0) {
        const around: number[] = [];
        for (let j = Math.max(first + 1, i - half); j <= Math.min(last - 1, i + half); j += 1) around.push(dev[j]!);
        const centre = median(around);
        const sigma = 1.4826 * median(around.map((v) => Math.abs(v - centre)));
        if (Math.abs(dev[i]!) <= th.cadenceNoiseK * sigma) continue;
      }
      if (isDup) nearDups += 1;
      else spikes += 1;
    }
    const seconds = Math.max(0, last - first) / fps;
    return { label, frames: Math.max(0, last - first), judged, still, nearDups, spikes, hitchesPerSec: seconds > 0 ? (nearDups + spikes) / seconds : 0 };
  });
}

/** Frames whose distance from the previous one is off the nominal frame time by more than `ptsSlack` of a frame. */
export function ptsIrregularities(t: readonly number[], fps: number, slack: number): Array<{ readonly index: number; readonly atS: number; readonly frames: number }> {
  const out: Array<{ index: number; atS: number; frames: number }> = [];
  const frame = 1 / fps;
  for (let i = 1; i < t.length; i += 1) {
    const dt = t[i]! - t[i - 1]!;
    if (Number.isFinite(dt) && Math.abs(dt - frame) > slack * frame) out.push({ index: i, atS: t[i]!, frames: dt / frame });
  }
  return out;
}

export function gateCadence(series: VideoSeries, fps: number, spans?: readonly Span[], th: Thresholds = DEFAULTS): GateResult {
  const unread = unreadable(series);
  if (unread) return unmeasured('cadence', 'the picture moves evenly on the frame grid', unread);
  const all: readonly Span[] = spans && spans.length > 0 ? spans : [{ label: 'film', first: 0, end: series.ydif.length }];
  const verdicts = judgeSpans(series.ydif, all, fps, th);
  const irregular = verdicts.filter((v) => v.hitchesPerSec >= th.hitchesPerSecMax);
  const pts = ptsIrregularities(series.t, fps, th.ptsSlack);

  const dups = verdicts.reduce((n, v) => n + v.nearDups, 0);
  const spikes = verdicts.reduce((n, v) => n + v.spikes, 0);
  const judged = verdicts.reduce((n, v) => n + v.judged, 0);
  const frames = verdicts.reduce((n, v) => n + v.frames, 0);
  const worst = verdicts.reduce((w, v) => (v.hitchesPerSec > w.hitchesPerSec ? v : w), verdicts[0]!);

  const detail: string[] = [];
  for (const v of verdicts) {
    if (v.nearDups + v.spikes > 0) {
      const coverage = v.frames > 0 ? Math.round((100 * v.judged) / v.frames) : 0;
      detail.push(
        `${v.label}: ${v.nearDups} repeated + ${v.spikes} double-step, ${round(v.hitchesPerSec, 2)}/s, ${coverage}% of frames judged` +
          `${v.hitchesPerSec >= th.hitchesPerSecMax ? ' - IRREGULAR' : ''}`,
      );
    }
  }
  for (const p of pts.slice(0, 5)) detail.push(`frame ${p.index} at ${clock(p.atS)}: ${round(p.frames, 2)} frames after the one before`);
  if (pts.length > 5) detail.push(`... and ${pts.length - 5} more timestamp irregularities`);

  // a picture with no frame to judge (all still, or too short for a reference) has not shown that it moves evenly: it is not a pass.
  // SKIP, as for the other gates that have nothing to judge (printed, never counted as a pass; --strict fails it). A broken clock still fails.
  const nothingJudged = judged === 0;
  if (nothingJudged && irregular.length === 0 && pts.length === 0) detail.push(`no frame was judged: all ${frames} frames are still (under YDIF ${th.stillYdif}) or too few to compare, so the cadence is not vouched for`);

  return {
    id: 'cadence',
    status: irregular.length > 0 || pts.length > 0 ? 'FAIL' : nothingJudged ? 'SKIP' : 'PASS',
    measured:
      `${dups} repeated + ${spikes} double-step frames; worst ${worst.label} ${round(worst.hitchesPerSec, 2)}/s; ` +
      `${judged}/${frames} frames judged; ${pts.length} timestamp irregularities`,
    rule:
      `a span jolts under ${th.hitchesPerSecMax}/s (repeat: YDIF < ${th.dupShare}x the ${th.neighbours} neighbours each side; double step: > ${th.spikeShare}x; ` +
      `still under YDIF ${th.stillYdif} not judged; outside ${th.cadenceNoiseK} sigma of the local jitter); frame times sit on the grid within ${th.ptsSlack} of a frame`,
    detail,
    data: {
      frames,
      judgedFrames: judged,
      repeated: dups,
      doubleStep: spikes,
      worstSpan: worst.label,
      worstHitchesPerSec: round(worst.hitchesPerSec, 3),
      irregularSpans: irregular.length,
      timestampIrregularities: pts.length,
      spans: verdicts.map((v) => ({ label: v.label, frames: v.frames, judged: v.judged, repeated: v.nearDups, doubleStep: v.spikes, hitchesPerSec: round(v.hitchesPerSec, 3) })),
    },
  };
}
