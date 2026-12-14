import { ALPS_LIKE, ALPS_B, type TerrainSpec, synthTerrain } from "./terrain.ts";
import { type Grid, makeGrid, smoothstep } from "./grid.ts";
import { type IslandFit, type Pt, coastDistance, gosperIsland, placeIsland, rasterizeMask } from "./gosper.ts";
import { type SeamScore, seamScore, slopeBreak } from "./seam.ts";
import { DEFAULT_WELD, type WeldSpec, feather, protectDelta, seamCentre, weld } from "./weld.ts";

export interface WorldOptions {
  w: number;
  h: number;
  /** metres per cell */
  cellM: number;
  seed: number;
  /** Gosper level of the coast outline */
  level: number;
  /** half width of the narrow (pasted) feather, cells */
  pasteHalf: number;
  /** half width of the weld feather, metres */
  weldHalfM: number;
  /** island placement relative to the grid; filled from the outline's bounding box when omitted */
  fit?: Pick<IslandFit, "aniso" | "rotDeg">;
}

export const DEFAULT_WORLD: WorldOptions = {
  w: 512,
  h: 384,
  cellM: 60,
  seed: 1,
  level: 4,
  pasteHalf: 1.5,
  weldHalfM: 1700,
  fit: { aniso: 1.1, rotDeg: 10 },
};

/** The coast ramp: land within this many metres of the sea falls to the waterline, and the seam meter stays this far from the shore. */
export const COAST_RAMP_M = 1500;

/** The water plane's height above the datum, metres: ground below it is under water. */
export const WATER_M = 5;

export type VariantName = "paste" | "crossfade" | "weld";

export interface World {
  opts: WorldOptions;
  outline: Pt[];
  mask: Grid;
  coastDist: Grid;
  sources: { a: Grid; b: Grid };
  centre: Float32Array;
  wNarrow: Grid;
  wWide: Grid;
  /** 1 inside the cells the meter looks at */
  zone: Grid;
  gain: Grid;
  /** heights per variant, island-shaped (sea = 0) */
  height: Record<VariantName, Grid>;
  /** slope-break maps per variant, deg per 100 m */
  breaks: Record<VariantName, Grid>;
  scores: Record<VariantName, SeamScore>;
  /** the same meter over the same cells on each source alone: what a seam-free terrain scores here */
  controls: { a: SeamScore; b: SeamScore };
  /** median detail roughness over the seam core / interpolated roughness of the parents (1.0 = matched) */
  texture: { crossfade: number; weld: number };
  weldSpec: WeldSpec;
}

/** Fit the outline into the grid with a margin, keeping the same aspect. */
function fitOutline(unit: readonly Pt[], w: number, h: number, fit: Pick<IslandFit, "aniso" | "rotDeg">): Pt[] {
  const p0 = placeIsland(unit, { R: 1, aniso: fit.aniso, rotDeg: fit.rotDeg, cx: 0, cy: 0 });
  const xs = p0.map((p) => p.x);
  const ys = p0.map((p) => p.y);
  const bw = Math.max(...xs) - Math.min(...xs);
  const bh = Math.max(...ys) - Math.min(...ys);
  const s = Math.min((0.94 * w) / bw, (0.94 * h) / bh);
  const mx = (Math.max(...xs) + Math.min(...xs)) / 2;
  const my = (Math.max(...ys) + Math.min(...ys)) / 2;
  return p0.map((p) => ({ x: w / 2 + (p.x - mx) * s, y: h / 2 + (p.y - my) * s }));
}

/** Multiply the land by a coastal ramp so the shore sits at sea level; sea is 0. */
function shapeIsland(hgt: Grid, mask: Grid, coastDist: Grid, cellM: number): Grid {
  const out = makeGrid(hgt.w, hgt.h);
  for (let i = 0; i < out.data.length; i++) {
    if (mask.data[i]! < 0.5) continue;
    const ramp = 0.04 + 0.96 * smoothstep(0, COAST_RAMP_M, coastDist.data[i]! * cellM);
    out.data[i] = Math.max(hgt.data[i]!, 20) * ramp;
  }
  return out;
}

function withSeed(spec: TerrainSpec, seed: number): TerrainSpec {
  return { ...spec, seed: spec.seed + seed * 1000 };
}

export function buildWorld(opts: WorldOptions = DEFAULT_WORLD): World {
  const { w, h, cellM } = opts;
  const unit = gosperIsland(opts.level);
  const outline = fitOutline(unit, w, h, opts.fit ?? { aniso: 1.1, rotDeg: 10 });
  const mask = rasterizeMask(outline, w, h);
  const coastDist = coastDistance(mask);

  const a = synthTerrain(w, h, withSeed(ALPS_LIKE, opts.seed));
  const b = synthTerrain(w, h, withSeed(ALPS_B, opts.seed));
  const centre = seamCentre(w, h, 500 + opts.seed);
  const halfWide = opts.weldHalfM / cellM;
  const wNarrow = feather(w, h, centre, opts.pasteHalf);
  const wWide = feather(w, h, centre, halfWide);

  const weldSpec: WeldSpec = { cellM, ...DEFAULT_WELD };
  const paste = makeGrid(w, h);
  for (let i = 0; i < paste.data.length; i++) paste.data[i] = a.data[i]! + (b.data[i]! - a.data[i]!) * wNarrow.data[i]!;
  
  // The meter looks at the wide feather band, on land, away from the shore ramp and the grid edge.
  const zone = makeGrid(w, h);
  const margin = COAST_RAMP_M / cellM;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const near = Math.abs(x - centre[y]!) <= halfWide + 2;
      const ok = mask.data[i]! > 0.5 && coastDist.data[i]! >= margin && x >= 4 && y >= 4 && x < w - 4 && y < h - 4;
      zone.data[i] = near && ok ? 1 : 0;
    }
  }

  const out = weld(a, b, wWide, weldSpec, zone);
  const crossfade = protectDelta(paste, out.crossfade, coastDist, weldSpec);
  const welded = protectDelta(paste, out.welded, coastDist, weldSpec);

  const height = {
    paste: shapeIsland(paste, mask, coastDist, cellM),
    crossfade: shapeIsland(crossfade, mask, coastDist, cellM),
    weld: shapeIsland(welded, mask, coastDist, cellM),
  };
  const breaks = {
    paste: slopeBreak(height.paste, cellM),
    crossfade: slopeBreak(height.crossfade, cellM),
    weld: slopeBreak(height.weld, cellM),
  };
  const scores = {
    paste: seamScore(breaks.paste, zone),
    crossfade: seamScore(breaks.crossfade, zone),
    weld: seamScore(breaks.weld, zone),
  };
  const controls = {
    a: seamScore(slopeBreak(shapeIsland(a, mask, coastDist, cellM), cellM), zone),
    b: seamScore(slopeBreak(shapeIsland(b, mask, coastDist, cellM), cellM), zone),
  };
  const texture = { crossfade: out.texture.crossfade, weld: out.texture.welded };
  return { opts, outline, mask, coastDist, sources: { a, b }, centre, wNarrow, wWide, zone, gain: out.gain, height, breaks, scores, controls, texture, weldSpec };
}
