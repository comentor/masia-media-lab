/**
 * flicker: the picture's overall brightness does not pulse.
 *
 * The series is the mean luma of each frame (signalstats YAVG). Its frame-to-frame delta is cut into windows of
 * `flickerWindowS` (half-overlapping, Hann-weighted, detrended), and each window's amplitude spectrum is read in the
 * band where a viewer sees flicker rather than a fade (`flickerBandLoHz` up to Nyquist or `flickerBandHiHz`). Below
 * the band lie fades and the keyframe pumping of an encoder (one pulse per GOP, 0.5 Hz for a 2 s GOP).
 *
 * The amplitude is given back in luma levels of the brightness itself: the delta of a sinusoid of amplitude a at f Hz
 * has amplitude a * 2 sin(pi f / fps), so the spectrum is divided by that gain. A window flickers when its strongest
 * line in the band is over `flickerMaxLevels` AND stands `flickerPeakRatio` times above the band's median: a tone,
 * not the broadband click of a cut, which spreads over every bin and never stands out.
 *
 * Separately, POPS: a frame whose mean luma deviates from BOTH neighbours by more than `popLevels`, the same way
 * (one flash, one dark frame; a ramp deviates oppositely and is not counted). The same rule the island meter applies
 * to its 24 px tiles, here on the whole frame.
 *
 * What it does not see: noise that averages out over the frame (render noise, a boiling forest). That needs the
 * per-pixel meter of the island package, which needs the render passes, not just an mp4.
 */
import { DEFAULTS, type Thresholds } from '../thresholds.ts';
import { clock, median, round, unmeasured, unreadable } from '../stats.ts';
import type { GateResult, VideoSeries } from '../types.ts';

/** First difference of the series: d[i] = y[i] - y[i-1], d[0] = 0. */
export function lumaDelta(yavg: readonly number[]): number[] {
  return yavg.map((y, i) => (i === 0 ? 0 : y - yavg[i - 1]!));
}

export interface SpectrumLine {
  readonly hz: number;
  /** Amplitude of the sinusoid of the brightness itself, luma levels. */
  readonly levels: number;
}

/**
 * Amplitude spectrum of one window of the delta series over [loHz, hiHz], by direct DFT (the band is a few dozen bins
 * of a window of ~100 samples: an FFT would be the longer code). Mean and slope removed, Hann weighted.
 */
export function bandSpectrum(delta: readonly number[], fps: number, loHz: number, hiHz: number): SpectrumLine[] {
  const n = delta.length;
  if (n < 8) return [];
  const meanD = delta.reduce((s, v) => s + v, 0) / n;
  // least-squares slope
  const xm = (n - 1) / 2;
  let sxy = 0;
  let sxx = 0;
  for (let i = 0; i < n; i += 1) {
    sxy += (i - xm) * (delta[i]! - meanD);
    sxx += (i - xm) ** 2;
  }
  const slope = sxx > 0 ? sxy / sxx : 0;
  const w = new Float64Array(n);
  let wsum = 0;
  const x = new Float64Array(n);
  for (let i = 0; i < n; i += 1) {
    w[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * (i + 0.5)) / n);
    wsum += w[i]!;
    x[i] = (delta[i]! - meanD - slope * (i - xm)) * w[i]!;
  }
  const hz = fps / n;
  const nyquist = fps / 2;
  const top = Math.min(hiHz, nyquist * 0.98);
  const lines: SpectrumLine[] = [];
  for (let k = Math.ceil(loHz / hz); k * hz <= top; k += 1) {
    const f = k * hz;
    let re = 0;
    let im = 0;
    for (let i = 0; i < n; i += 1) {
      const phase = (2 * Math.PI * k * i) / n;
      re += x[i]! * Math.cos(phase);
      im -= x[i]! * Math.sin(phase);
    }
    const amplitudeOfDelta = (2 * Math.hypot(re, im)) / wsum;
    const gain = 2 * Math.sin((Math.PI * f) / fps);
    lines.push({ hz: f, levels: gain > 1e-9 ? amplitudeOfDelta / gain : 0 });
  }
  return lines;
}

export interface FlickerWindow {
  readonly fromS: number;
  readonly hz: number;
  readonly levels: number;
  readonly ratio: number;
}

export function flickerWindows(series: VideoSeries, fps: number, th: Thresholds = DEFAULTS): FlickerWindow[] {
  const delta = lumaDelta(series.yavg);
  const size = Math.max(16, Math.round(th.flickerWindowS * fps));
  const hop = Math.max(1, size >> 1);
  const out: FlickerWindow[] = [];
  for (let at = 0; at + size <= delta.length; at += hop) {
    const lines = bandSpectrum(delta.slice(at, at + size), fps, th.flickerBandLoHz, th.flickerBandHiHz);
    if (lines.length === 0) continue;
    const peak = lines.reduce((p, l) => (l.levels > p.levels ? l : p), lines[0]!);
    const med = median(lines.map((l) => l.levels));
    out.push({ fromS: series.t[at]!, hz: peak.hz, levels: peak.levels, ratio: med > 1e-9 ? peak.levels / med : Number.POSITIVE_INFINITY });
  }
  return out;
}

export interface Pop {
  readonly index: number;
  readonly atS: number;
  readonly levels: number;
}

export function pops(series: VideoSeries, th: Thresholds = DEFAULTS): Pop[] {
  const out: Pop[] = [];
  const y = series.yavg;
  for (let i = 1; i + 1 < y.length; i += 1) {
    const before = y[i]! - y[i - 1]!;
    const after = y[i]! - y[i + 1]!;
    if (Math.abs(before) > th.popLevels && Math.abs(after) > th.popLevels && Math.sign(before) === Math.sign(after)) out.push({ index: i, atS: series.t[i]!, levels: before });
  }
  return out;
}

function popLines(found: readonly Pop[]): string[] {
  return [
    ...found.slice(0, 6).map((p) => `pop at ${clock(p.atS)} (frame ${p.index}): ${p.levels > 0 ? '+' : ''}${round(p.levels, 1)} levels against both neighbours`),
    ...(found.length > 6 ? [`... and ${found.length - 6} more pops`] : []),
  ];
}

export function gateFlicker(series: VideoSeries, fps: number, th: Thresholds = DEFAULTS): GateResult {
  const rule =
    `no window of ${th.flickerWindowS} s with a tone of the mean luma at ${th.flickerBandLoHz}-${th.flickerBandHiHz} Hz over ${th.flickerMaxLevels} luma level ` +
    `(standing ${th.flickerPeakRatio}x over the band's median); no one-frame pop over ${th.popLevels} levels`;
  const unread = unreadable(series);
  if (unread) return unmeasured('flicker', rule, unread);
  if (series.yavg.length < Math.round(th.flickerWindowS * fps)) {
    // no window to read a tone from, but a pop is judged on three frames: a flash in a short film is still a flash
    const short = pops(series, th);
    if (short.length === 0) return { id: 'flicker', status: 'SKIP', measured: `the picture is shorter than one ${th.flickerWindowS} s window (no pops in it)`, rule, detail: [], data: { pops: 0 } };
    return {
      id: 'flicker',
      status: 'FAIL',
      measured: `the picture is shorter than one ${th.flickerWindowS} s window, so no tone was judged; ${short.length} pops`,
      rule,
      detail: popLines(short),
      data: { windows: 0, flickeringWindows: 0, strongestLevels: 0, strongestHz: 0, pops: short.length },
    };
  }
  const windows = flickerWindows(series, fps, th);
  const bad = windows.filter((w) => w.levels > th.flickerMaxLevels && w.ratio >= th.flickerPeakRatio);
  const found = pops(series, th);
  // the strongest TONE: of the windows that have one (a line standing `flickerPeakRatio` over the median), the one with the biggest line
  const strongest = windows.reduce<FlickerWindow | null>((s, w) => (w.ratio >= th.flickerPeakRatio && (s === null || w.levels > s.levels) ? w : s), null);

  const detail = [
    ...bad.slice(0, 6).map((w) => `${clock(w.fromS)}: ${round(w.levels, 2)} levels at ${round(w.hz, 1)} Hz (${round(w.ratio, 1)}x the band median)`),
    ...(bad.length > 6 ? [`... and ${bad.length - 6} more windows`] : []),
    ...popLines(found),
  ];

  return {
    id: 'flicker',
    status: bad.length === 0 && found.length === 0 ? 'PASS' : 'FAIL',
    measured:
      `${windows.length} windows; strongest tone ${strongest ? `${round(strongest.levels, 2)} levels at ${round(strongest.hz, 1)} Hz (${round(strongest.ratio, 1)}x median)` : 'none'}; ` +
      `${bad.length} flickering windows, ${found.length} pops`,
    rule,
    detail,
    data: {
      windows: windows.length,
      flickeringWindows: bad.length,
      strongestLevels: strongest ? round(strongest.levels, 3) : 0,
      strongestHz: strongest ? round(strongest.hz, 2) : 0,
      pops: found.length,
    },
  };
}
