import type { ParamValue } from '@masia-media-lab/spec';
import type { CityFlight, CityShot } from './city.ts';

export type Ctx2D = CanvasRenderingContext2D;

/** A generator's params with every default filled in (`resolveGeneratorParams` from `@masia-media-lab/spec`). */
export type Resolved = Record<string, ParamValue>;

/** Where a procedural layer draws: the design-pixel frame, plus the overscan the camera may reveal. */
export interface GenArea {
  /** Frame size in design pixels. */
  w: number;
  h: number;
  /** The rectangle to fill, frame plus overscan on every side. */
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** What the host gives a generator besides its params: what was prepared for it before drawing. */
export interface GenEnv {
  /** The prepared flight for a `city` layer, or null when no world was handed in or it could not be prepared. */
  readonly cityShot?: (flight: CityFlight) => CityShot | null;
}

export interface GenInput {
  ctx: Ctx2D;
  area: GenArea;
  /** Resolved params: every key of the generator's table is present. */
  p: Resolved;
  /** Layer-local time, ms (0 at the layer's start), plus the layer's `timeOffsetMs`. */
  tMs: number;
  /** Absent when a generator is drawn on its own (the unit tests). */
  env?: GenEnv;
}

/** Draws one layer. Returns false when it could not (a generator that needs something the host did not provide); no return is a draw. */
export type Generator = (input: GenInput) => false | void;

/** How much beyond the frame a generator draws, per side, as a fraction of the frame. The camera reveals it. */
export const OVERSCAN = 0.3;

export function areaOf(w: number, h: number): GenArea {
  return { w, h, x0: -w * OVERSCAN, y0: -h * OVERSCAN, x1: w * (1 + OVERSCAN), y1: h * (1 + OVERSCAN) };
}
