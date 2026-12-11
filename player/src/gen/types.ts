import type { Params } from '../types.ts';

export type Ctx2D = CanvasRenderingContext2D;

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

export interface GenInput {
  ctx: Ctx2D;
  area: GenArea;
  params: Params | undefined;
  layerId: string;
  /** Layer-local time, ms (0 at the layer's start). */
  tMs: number;
}

export type Generator = (input: GenInput) => void;

/** How much beyond the frame a generator draws, per side, as a fraction of the frame. The camera reveals it. */
export const OVERSCAN = 0.3;

export function areaOf(w: number, h: number): GenArea {
  return { w, h, x0: -w * OVERSCAN, y0: -h * OVERSCAN, x1: w * (1 + OVERSCAN), y1: h * (1 + OVERSCAN) };
}
