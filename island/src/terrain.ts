import { type Grid, makeGrid } from "./grid.ts";
import { fbm, ridged } from "./noise.ts";

/** One synthetic terrain source. Heights are metres above sea level. */
export interface TerrainSpec {
  seed: number;
  /** mean elevation, m */
  baseM: number;
  /** peak-to-valley relief, m */
  reliefM: number;
  /** lowest spatial frequency, cycles per cell */
  freq: number;
  octaves: number;
  /** 0 = plain fBm (rolling), 1 = ridged (alpine) */
  ridge: number;
}

/** Jagged, high-relief source: stands in for an alpine DEM tile. */
export const ALPS_LIKE: TerrainSpec = { seed: 11, baseM: 650, reliefM: 2100, freq: 1 / 150, octaves: 7, ridge: 0.85 };
/** A second alpine tile: other seed, a higher base, a calmer crest line. Stands in for a DEM tile from another provider. */
export const ALPS_B: TerrainSpec = { seed: 29, baseM: 1500, reliefM: 2000, freq: 1 / 165, octaves: 7, ridge: 0.8 };

/** Evaluate a source over a w x h grid in shared world coordinates (cells). */
export function synthTerrain(w: number, h: number, spec: TerrainSpec): Grid {
  const g = makeGrid(w, h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const u = x * spec.freq;
      const v = y * spec.freq;
      const rd = ridged(u, v, spec.seed, spec.octaves);
      const fb = fbm(u, v, spec.seed + 7, spec.octaves);
      const t = spec.ridge * rd + (1 - spec.ridge) * fb;
      g.data[y * w + x] = spec.baseM + spec.reliefM * (t - 0.5);
    }
  }
  return g;
}
