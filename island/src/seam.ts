import { type Grid, gaussBlur, makeGrid, percentile } from "./grid.ts";

/** Slope in degrees from central differences. cellM = metres per cell. */
export function slopeDeg(g: Grid, cellM: number): Grid {
  const { w, h } = g;
  const out = makeGrid(w, h);
  const at = (x: number, y: number) => g.data[Math.min(h - 1, Math.max(0, y)) * w + Math.min(w - 1, Math.max(0, x))]!;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const gx = (at(x + 1, y) - at(x - 1, y)) / (2 * cellM);
      const gy = (at(x, y + 1) - at(x, y - 1)) / (2 * cellM);
      out.data[y * w + x] = (Math.atan(Math.hypot(gx, gy)) * 180) / Math.PI;
    }
  }
  return out;
}

/**
 * Slope break: the magnitude of the gradient of the slope map of the smoothed
 * ground, in degrees of slope per 100 m. A clean weld has no ridge of high values
 * along the seam; a cut, a step or a roughness jump shows up as one.
 */
export function slopeBreak(ground: Grid, cellM: number, smoothM = 120): Grid {
  const sm = gaussBlur(ground, smoothM / cellM);
  const s = slopeDeg(sm, cellM);
  const { w, h } = s;
  const out = makeGrid(w, h);
  const at = (x: number, y: number) => s.data[Math.min(h - 1, Math.max(0, y)) * w + Math.min(w - 1, Math.max(0, x))]!;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const dx = (at(x + 1, y) - at(x - 1, y)) / 2;
      const dy = (at(x, y + 1) - at(x, y - 1)) / 2;
      out.data[y * w + x] = (Math.hypot(dx, dy) / cellM) * 100;
    }
  }
  return out;
}

export interface SeamScore {
  /** worst cell in the zone, deg per 100 m */
  max: number;
  /** 99th percentile over the zone */
  p99: number;
  mean: number;
  cells: number;
}

/** Score the cells where `zone` is set (zone is a 0/1 grid). */
export function seamScore(breakMap: Grid, zone: Grid): SeamScore {
  const vals: number[] = [];
  for (let i = 0; i < breakMap.data.length; i++) if (zone.data[i]! > 0.5) vals.push(breakMap.data[i]!);
  if (vals.length === 0) return { max: 0, p99: 0, mean: 0, cells: 0 };
  let max = 0;
  let sum = 0;
  for (const v of vals) {
    if (v > max) max = v;
    sum += v;
  }
  return { max, p99: percentile(vals, 0.99), mean: sum / vals.length, cells: vals.length };
}
