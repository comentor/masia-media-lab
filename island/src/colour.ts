import { clamp } from "./grid.ts";

export type Rgb = readonly [number, number, number];

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const mixRgb = (a: Rgb, b: Rgb, t: number): Rgb => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];

/** Sea in the previews and in the viewer. */
export const SEA_RGB: Rgb = [34, 62, 98];

/** Height (m) at the top of the hypsometric tint: the snow colour. */
export const HYPSO_TOP_M = 2000;

const HYPSO: readonly (readonly [number, Rgb])[] = [
  [0.0, [74, 112, 64]],
  [0.35, [128, 140, 84]],
  [0.65, [150, 132, 110]],
  [0.85, [186, 180, 174]],
  [1.0, [244, 244, 246]],
];

function ramp(stops: readonly (readonly [number, Rgb])[], t: number): Rgb {
  const x = clamp(t, 0, 1);
  for (let i = 1; i < stops.length; i++) {
    const [t1, c1] = stops[i]!;
    const [t0, c0] = stops[i - 1]!;
    if (x <= t1) return mixRgb(c0, c1, (x - t0) / (t1 - t0));
  }
  return stops[stops.length - 1]![1];
}

/** Ground tint by height: green lowland, brown slopes, grey rock, snow. t = height / HYPSO_TOP_M. */
export const hypsometric = (t: number): Rgb => ramp(HYPSO, t);

/** Top of the seam meter's colour scale, deg per 100 m: the demo's close-ups and the viewer's overlay both end here. */
export const SEAM_HEAT_MAX = 40;

/**
 * The viewer's overlay scale: dark indigo through ember and amber to pale cream. Every stop is lighter than the one before
 * (OKLab L 0.23, 0.39, 0.59, 0.80, 0.97), so a higher slope break is always a lighter colour and a seam reads as a bright
 * ridge on dark ground; `test/colour.test.ts` checks the whole scale, not only the stops.
 */
export const SEAM_HEAT_STOPS: readonly (readonly [number, Rgb])[] = [
  [0.0, [30, 27, 46]],
  [0.3, [104, 46, 70]],
  [0.55, [196, 88, 48]],
  [0.78, [240, 178, 58]],
  [1.0, [255, 246, 206]],
];

/** Colour of a slope-break value (deg per 100 m) in the viewer's overlay; clamped to 0..vMax. */
export const seamHeatRgb = (v: number, vMax = SEAM_HEAT_MAX): Rgb => ramp(SEAM_HEAT_STOPS, v / vMax);
