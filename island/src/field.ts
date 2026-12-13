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

/** Where one mode ends and the next begins along S: broadleaf below the first, bare at or above the last. */
export const FOREST_THRESHOLDS = [0.2, 0.55, 0.9] as const;

/** Illustrative thresholds: modes are ordered slices of the same field. */
export function forestMode(s: number): ForestMode {
  if (s < FOREST_THRESHOLDS[0]) return "broadleaf";
  if (s < FOREST_THRESHOLDS[1]) return "mixed";
  if (s < FOREST_THRESHOLDS[2]) return "conifer";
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

/** How the forest is read off the field: the film's rule, moved along the northing, or the naive alternative. */
export interface ForestView {
  /**
   * km added to the northing before the field is read, so a mode border slides north or south across the island:
   * positive is colder (the island lies further north), negative warmer. 0 is the film's own placement.
   */
  coldKm: number;
  /**
   * The naive alternative, for comparison: modes by northing alone, so hard latitude bands, with neither the noise
   * nor the height term. It reads the same thresholds, and moves with `coldKm` the same way.
   */
  bands: boolean;
}

export const FOREST_VIEW: ForestView = { coldKm: 0, bands: false };

/** The world-locked noise n in [-1, 1] of every cell (fBm, 22 cells to the unit, seed 7707): it depends on neither the ground nor the view. */
export function forestNoise(w: number, h: number): Float64Array {
  const out = new Float64Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) out[y * w + x] = 2 * fbm(x / 22, y / 22, FOREST_NOISE_SEED, 4) - 1;
  return out;
}

/** The cold scalar at northing `yKm`, ground height `hKm` and noise `n`, read the way `view` says. */
export function coldAt(yKm: number, hKm: number, n: number, view: ForestView = FOREST_VIEW): number {
  return view.bands ? coldField(yKm + view.coldKm, FILM_COLD_FIELD.hRef, 0) : coldField(yKm + view.coldKm, hKm, n);
}

/** A buffer to fill, cell by cell: a typed array, or anything indexed. */
type Out = { [i: number]: number };

/**
 * The one place a cell becomes a forest mode. `ground` is the heights in metres, `noise` is `forestNoise`, `mode` gets 0 on sea
 * and else 1 + the index into FOREST_MODES, and `cold` (optional) gets S. `forestGrid`, the viewer's colours and the control
 * pack's ids all read the modes through here.
 */
export function forestFill(
  frame: { w: number; h: number; cellM: number },
  mask: ArrayLike<number>,
  ground: ArrayLike<number>,
  noise: ArrayLike<number>,
  view: ForestView,
  mode: Out,
  cold?: Out,
): void {
  const { w, h, cellM } = frame;
  for (let y = 0; y < h; y++) {
    const yKm = FOREST_BASE_KM + ((h - 1 - y) * cellM) / 1000;
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const s = coldAt(yKm, ground[i]! / 1000, noise[i]!, view);
      if (cold) cold[i] = s;
      mode[i] = mask[i]! > 0.5 ? 1 + FOREST_MODES.indexOf(forestMode(s)) : 0;
    }
  }
}

/** How many land cells are in each mode, in FOREST_MODES order, from a mode buffer `forestFill` wrote. */
export function forestShares(mode: ArrayLike<number>): number[] {
  const out = FOREST_MODES.map(() => 0);
  for (let i = 0; i < mode.length; i++) if (mode[i]! > 0) out[mode[i]! - 1]!++;
  return out;
}

/**
 * The cold field and the forest modes over a world's grid, from the ground heights of one weld variant, as the film places
 * them. The demo's preview and the control pack's ids both read the modes from here, so there is one rule for which cell is
 * which forest.
 */
export function forestGrid(world: Pick<World, "opts" | "mask" | "height">, variant: VariantName): ForestGrids {
  const { w, h } = world.opts;
  const cold = makeGrid(w, h);
  const mode = makeGrid(w, h);
  forestFill(world.opts, world.mask.data, world.height[variant].data, forestNoise(w, h), FOREST_VIEW, mode.data, cold.data);
  return { cold, mode };
}
