import { smoothstep } from "./grid.ts";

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
