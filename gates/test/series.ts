/** Builders for the measured series the pure gates read, so a test states only what it is about. */
import type { VideoSeries } from '../src/types.ts';

export interface SeriesInit {
  readonly frames: number;
  readonly fps: number;
  readonly yavg?: (i: number) => number;
  readonly ymax?: (i: number) => number;
  readonly ydif?: (i: number) => number;
}

export function makeSeries({ frames, fps, yavg = () => 100, ymax = () => 220, ydif = () => 2 }: SeriesInit): VideoSeries {
  const idx = Array.from({ length: frames }, (_, i) => i);
  return { t: idx.map((i) => i / fps), yavg: idx.map(yavg), ymax: idx.map(ymax), ydif: idx.map((i) => (i === 0 ? 0 : ydif(i))) };
}

/** Deterministic pseudo-noise in [-1, 1) so a test never depends on Math.random. */
export function noise(i: number, seed = 1): number {
  const x = Math.sin(i * 12.9898 + seed * 78.233) * 43758.5453;
  return (x - Math.floor(x)) * 2 - 1;
}
