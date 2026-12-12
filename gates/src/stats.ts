/** Small numeric helpers shared by the gates. Pure. */
import type { GateResult, VideoSeries } from './types.ts';

/**
 * Why a picture series cannot be judged, or null. A frame whose time or luma was not read is NaN, and NaN is not "inside
 * the threshold": every comparison with it is false, so a gate that only looks for the bad would pass it.
 */
export function unreadable(series: Pick<VideoSeries, 't' | 'yavg' | 'ymax'>): string | null {
  const missing = (values: readonly number[]): number => values.reduce((n, v) => n + (Number.isFinite(v) ? 0 : 1), 0);
  const parts = [
    ['time', missing(series.t)],
    ['mean luma', missing(series.yavg)],
    ['peak luma', missing(series.ymax)],
  ] as const;
  const bad = parts.filter(([, n]) => n > 0).map(([what, n]) => `${n} frames without a ${what}`);
  return bad.length === 0 ? null : `${bad.join(', ')} of ${series.t.length}: ffmpeg's output was not understood`;
}

/** A gate that could not measure what it exists to judge. That is a failure, not a skip: nothing is vouched for. */
export function unmeasured(id: string, rule: string, why: string): GateResult {
  return { id, status: 'FAIL', measured: `the picture could not be measured: ${why}`, rule, detail: [why], data: {} };
}

export function median(values: readonly number[]): number {
  if (values.length === 0) return Number.NaN;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

export function mean(values: readonly number[]): number {
  if (values.length === 0) return Number.NaN;
  let sum = 0;
  for (const v of values) sum += v;
  return sum / values.length;
}

export function round(value: number, digits = 2): number {
  const k = 10 ** digits;
  return Math.round(value * k) / k;
}

/** `1:23.4` style clock for a table: minutes, seconds with one decimal. */
export function clock(seconds: number): string {
  if (!Number.isFinite(seconds)) return 'n/a';
  const m = Math.floor(seconds / 60);
  const s = seconds - m * 60;
  return `${m}:${s.toFixed(1).padStart(4, '0')}`;
}

/** A level as text: `-13.8`, `-inf`, `n/a`. */
export function level(value: number, digits = 1): string {
  if (Number.isNaN(value)) return 'n/a';
  if (value === Number.NEGATIVE_INFINITY) return '-inf';
  return value.toFixed(digits);
}

/** Runs of consecutive indices where `pred(i)` holds, as [first, lastExclusive) pairs. */
export function runsOf(length: number, pred: (i: number) => boolean): Array<readonly [number, number]> {
  const runs: Array<readonly [number, number]> = [];
  let start = -1;
  for (let i = 0; i < length; i += 1) {
    if (pred(i)) {
      if (start < 0) start = i;
    } else if (start >= 0) {
      runs.push([start, i]);
      start = -1;
    }
  }
  if (start >= 0) runs.push([start, length]);
  return runs;
}
