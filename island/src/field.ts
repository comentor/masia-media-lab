import { type Grid, makeGrid, smoothstep } from "./grid.ts";
import { fbm } from "./noise.ts";
import type { VariantName, World } from "./world.ts";

/**
 * The forest as a field. One cold scalar S(x, y, h) in [0, 1] decides every
 * forest mode; a mode border is a level set of S, so borders never form patches.
 *
 *   S = smoothstep(y0, y1, y + nAmp * n(x, y) + hSlope * (h - hRef))
 *
 * y is the northing in km, h the ground height in km, n a world-locked noise in
 * [-1, 1]. Higher or further north means colder. The constants below are the
 * film's first values; the miniature's world is placed so its north-south extent
 * crosses the ramp.
 */
export interface ColdField {
  y0: number;
  y1: number;
  nAmp: number;
  hSlope: number;
  hRef: number;
}

export const FILM_COLD_FIELD: ColdField = { y0: 58.0, y1: 61.2, nAmp: 0.9, hSlope: 2.5, hRef: 1.8 };

export function coldField(yKm: number, hKm: number, n: number, p: ColdField = FILM_COLD_FIELD): number {
  return smoothstep(p.y0, p.y1, yKm + p.nAmp * n + p.hSlope * (hKm - p.hRef));
}

export const FOREST_MODES = ["broadleaf", "mixed", "conifer", "bare"] as const;
export type ForestMode = (typeof FOREST_MODES)[number];

/** Illustrative thresholds: modes are ordered slices of the same field. */
export function forestMode(s: number): ForestMode {
  if (s < 0.2) return "broadleaf";
  if (s < 0.55) return "mixed";
  if (s < 0.9) return "conifer";
  return "bare";
}

/**
 * Where the miniature sits on the film's northing axis: the grid's south edge is this many km from the origin the cold
 * field's ramp is written in, so the ramp (58 to 61.2 km) crosses the island from south to north.
 */
export const FOREST_BASE_KM = 49;
/** The seed of the world-locked noise that wobbles the mode borders. */
export const FOREST_NOISE_SEED = 7707;

export interface ForestGrids {
  /** the cold scalar S in [0, 1] at every cell */
  cold: Grid;
  /** 0 on sea, else 1 + index into FOREST_MODES */
  mode: Grid;
}

/**
 * The cold field and the forest modes over a world's grid, from the ground heights of one weld variant. The demo's
 * preview and the control pack's ids both read the modes from here, so there is one rule for which cell is which forest.
 */
export function forestGrid(world: Pick<World, "opts" | "mask" | "height">, variant: VariantName): ForestGrids {
  const { w, h, cellM } = world.opts;
  const cold = makeGrid(w, h);
  const mode = makeGrid(w, h);
  const ground = world.height[variant].data;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const n = 2 * fbm(x / 22, y / 22, FOREST_NOISE_SEED, 4) - 1;
      const yKm = FOREST_BASE_KM + ((h - 1 - y) * cellM) / 1000;
      const s = coldField(yKm, ground[i]! / 1000, n);
      cold.data[i] = s;
      mode.data[i] = world.mask.data[i]! > 0.5 ? 1 + FOREST_MODES.indexOf(forestMode(s)) : 0;
    }
  }
  return { cold, mode };
}
