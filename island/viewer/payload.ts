import { type SeamRow, seamTable } from "../src/table.ts";
import type { VariantName, World } from "../src/world.ts";

/** What the weld control's two ends show: before = the hard paste, after = the weld. */
export const WELD_STATES = { before: "paste", after: "weld" } as const satisfies Record<"before" | "after", VariantName>;

export const VARIANTS: readonly VariantName[] = ["paste", "crossfade", "weld"];

/**
 * Everything the viewer draws and prints for one world, as plain typed arrays that a web worker can hand over without a
 * copy. The heights and the slope-break maps are the world's own grids, and the rows are the demo's rows (seamTable).
 */
export interface ViewPayload {
  w: number;
  h: number;
  cellM: number;
  seed: number;
  heights: Record<VariantName, Float32Array>;
  /** slope break per cell, deg per 100 m: the map the seam meter scores */
  breaks: Record<VariantName, Float32Array>;
  mask: Float32Array;
  /** 1 on the cells the meter scores */
  zone: Float32Array;
  /** x of the seam's centre line per row, in cells (the flight's route is read off it) */
  centre: Float32Array;
  rows: SeamRow[];
  zoneCells: number;
}

export function viewPayload(world: World): ViewPayload {
  const per = <T>(f: (v: VariantName) => T) => ({ paste: f("paste"), crossfade: f("crossfade"), weld: f("weld") });
  return {
    w: world.opts.w,
    h: world.opts.h,
    cellM: world.opts.cellM,
    seed: world.opts.seed,
    heights: per((v) => world.height[v].data),
    breaks: per((v) => world.breaks[v].data),
    mask: world.mask.data,
    zone: world.zone.data,
    centre: world.centre,
    rows: seamTable(world),
    zoneCells: world.scores.weld.cells,
  };
}

/** The buffers to transfer with postMessage (each is used once, so none is listed twice). */
export function payloadBuffers(p: ViewPayload): ArrayBuffer[] {
  const arrays = [...VARIANTS.map((v) => p.heights[v]), ...VARIANTS.map((v) => p.breaks[v]), p.mask, p.zone, p.centre];
  return [...new Set(arrays.map((a) => a.buffer as ArrayBuffer))];
}
