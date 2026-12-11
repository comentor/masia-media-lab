/**
 * Turn what happened (marks, in real seconds) into what the video shows (pieces, in video seconds).
 *
 * Three things are done to real time, and the README says so: waiting for the model is played faster, a tool call that
 * lands in the change log is held long enough to read, and the rest plays as it happened (typing, the result).
 */
import type { Mark } from './demo-shared';

/** Real seconds [from, to] shown for `out` video seconds: faster than real when out < to - from, real and then still when longer. */
export interface Piece {
  from: number;
  to: number;
  out: number;
}

export interface RetimeOptions {
  /** How much faster waiting is played. */
  speed: number;
  /** Video seconds a tool call stays on screen at the least, from its text length. */
  readSeconds: (chars: number) => number;
  /** Video seconds the result of a prompt stays on screen. */
  holdSeconds: number;
  /** Video seconds the first view of the film stays on screen. */
  introSeconds: number;
  /** Squeeze the reading and holding times until the video is no longer than this many seconds. */
  maxSeconds: number;
}

export const RETIME: RetimeOptions = {
  speed: 3,
  readSeconds: (chars) => Math.min(5, Math.max(2.4, 1.6 + chars / 100)),
  holdSeconds: 3.5,
  introSeconds: 3.5,
  maxSeconds: 86,
};

/** Waits shorter than this are not worth speeding up. */
const MIN_FAST_SECONDS = 1;

export function planRetime(marks: readonly Mark[], options: RetimeOptions = RETIME): { pieces: Piece[]; seconds: number; squeeze: number } {
  const anchors = [...marks].sort((a, b) => a.t - b.t);
  let squeeze = 1;
  for (let attempt = 0; attempt < 12; attempt++, squeeze *= 0.92) {
    const pieces = piecesFor(anchors, options, squeeze);
    const seconds = pieces.reduce((sum, p) => sum + p.out, 0);
    if (seconds <= options.maxSeconds) return { pieces, seconds, squeeze };
  }
  const pieces = piecesFor(anchors, options, squeeze);
  return { pieces, seconds: pieces.reduce((sum, p) => sum + p.out, 0), squeeze };
}

function piecesFor(anchors: readonly Mark[], o: RetimeOptions, squeeze: number): Piece[] {
  const pieces: Piece[] = [];
  for (let i = 0; i + 1 < anchors.length; i++) {
    const a = anchors[i]!;
    const b = anchors[i + 1]!;
    const d = b.t - a.t;
    if (d <= 0) continue;
    // how long this stretch must stay readable, in video seconds; null = it plays as it happened
    let read: number | null;
    switch (a.kind) {
      case 'entry':
        read = o.readSeconds(a.chars ?? 0) * squeeze;
        break;
      case 'done':
        read = o.holdSeconds * squeeze;
        break;
      case 'ready':
        read = o.introSeconds;
        break;
      case 'sent':
        read = 0; // the model is thinking: nothing to read yet
        break;
      default:
        read = null;
    }
    if (read === null) {
      pieces.push({ from: a.t, to: b.t, out: d });
    } else if (d <= read) {
      pieces.push({ from: a.t, to: b.t, out: Math.max(read, d) });
    } else {
      const rest = d - read;
      if (read > 0) pieces.push({ from: a.t, to: a.t + read, out: read });
      pieces.push({ from: a.t + read, to: b.t, out: rest > MIN_FAST_SECONDS ? rest / o.speed : rest });
    }
  }
  return pieces;
}

/** The real second shown at video second `u`. */
export function sourceAt(pieces: readonly Piece[], u: number): number {
  let start = 0;
  for (const p of pieces) {
    if (u < start + p.out || p === pieces[pieces.length - 1]) {
      const into = Math.max(0, u - start);
      const real = p.to - p.from;
      return p.out >= real ? p.from + Math.min(into, real) : p.from + (into / p.out) * real;
    }
    start += p.out;
  }
  return pieces[0]?.from ?? 0;
}

/** Index of the frame on screen at real second `t`: the last one that started at or before it. */
export function frameAt(frameTimes: readonly number[], t: number): number {
  let lo = 0;
  let hi = frameTimes.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if ((frameTimes[mid] ?? Infinity) <= t) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/** Video-second ranges that play faster than real time, merged. */
export function fastRanges(pieces: readonly Piece[]): Array<[number, number]> {
  const ranges: Array<[number, number]> = [];
  let start = 0;
  for (const p of pieces) {
    if (p.out < p.to - p.from - 1e-6) {
      const last = ranges[ranges.length - 1];
      if (last && Math.abs(last[1] - start) < 1e-6) last[1] = start + p.out;
      else ranges.push([start, start + p.out]);
    }
    start += p.out;
  }
  return ranges;
}

/** Video second at which real second `t` is shown (the first time it is on screen). */
export function videoTimeOf(pieces: readonly Piece[], t: number): number {
  let start = 0;
  for (const p of pieces) {
    if (t >= p.from && t < p.to) {
      const real = p.to - p.from;
      return start + (p.out >= real ? t - p.from : ((t - p.from) / real) * p.out);
    }
    start += p.out;
  }
  return start;
}
