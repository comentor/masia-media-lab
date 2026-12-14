/**
 * The numbers the README quotes for the forest view, computed from the world and the forest field, so that they have a source
 * that can be run again instead of a reading nobody can reproduce:
 *
 *   pnpm --filter @masia-media-lab/island forest-figures
 *
 * prints them for the demo's world (seed 1, the paste ground, which is what the viewer opens on). `test/forest-figures.test.ts`
 * holds each of them to loose bounds, so the README cannot drift far from what the code gives. The two timings are readings of
 * the machine that runs it, printed and not asserted.
 */
import { pathToFileURL } from "node:url";
import { ID, cellIds } from "./classes.ts";
import { FOREST_MODES, FOREST_VIEW, type ForestView, forestFill, forestNoise, forestShares } from "./field.ts";
import { DEFAULT_WORLD, type VariantName, type World, buildWorld } from "./world.ts";

/** The slider's range and step, km (the viewer's `COLD_RANGE_KM`, and the step of its range input). */
export const SLIDER_RANGE_KM = 6;
export const SLIDER_STEP_KM = 0.1;
export const SLIDER_OFFSETS: readonly number[] = Array.from({ length: Math.round((2 * SLIDER_RANGE_KM) / SLIDER_STEP_KM) + 1 }, (_, k) =>
  Number((-SLIDER_RANGE_KM + k * SLIDER_STEP_KM).toFixed(1)),
);

export interface ForestFigures {
  /** land cells of the grid (the coast mask) */
  landCells: number;
  /** land cells the control pack's id mask calls a forest on the weld ground (the rest are the seam zone and the coast ramp) */
  forestIdCells: number;
  /** per cent of the land in each mode (FOREST_MODES order), at the slider's ends and at the film's placement, for the field and for the bands */
  shares: { offsetKm: number; field: number[]; bands: number[] }[];
  /** rows of the grid that hold land, and how many of them hold more than one mode, under the field and under the bands (at the film's placement) */
  landRows: number;
  mixedRows: { field: number; bands: number };
  /** share of the land the field and the bands read as different modes, at the film's placement */
  disagree: number;
  /** the share of the land that changes mode in one 0.1 km step of the slider, over the whole slider: the largest and the mean */
  stepChange: { field: { max: number; mean: number }; bands: { max: number; mean: number } };
  /** cells that went back towards warmer as the offset grew, summed over the sweep (field and bands) */
  backwards: number;
  /** share of the land whose mode differs between the paste ground and the weld ground, at the film's placement */
  pasteVsWeld: number;
  /** per ground: pairs of side-by-side land cells more than one mode apart (a mode skipped), under the field */
  order: { pairs: number; ground: Record<VariantName, OrderFigures> };
  /** milliseconds on this machine: the world-locked noise, and one fill of the modes (not stable between machines) */
  timingsMs: { noise: number; fill: number };
}

/** One ground's pairs more than one mode apart: at the film's placement, and over the slider's 0.1 km steps. */
export interface OrderFigures {
  skipsAtFilm: number;
  /** the largest share of the land's pairs over the slider, and the offset it is at */
  worstShare: number;
  worstOffsetKm: number;
  /** how many of the slider's offsets have any, and how many pairs there are in all of them, of which how many touch the seam zone */
  offsetsWithSkips: number;
  skipPairs: number;
  skipPairsInSeamZone: number;
  /** the steeper of the two cells' slope, degrees, averaged over those pairs; and the mean slope of the land (central differences) */
  skipSlopeDeg: number;
  landSlopeDeg: number;
}

/** Everything above, for `world`'s paste ground (the weld ground for the id mask). */
export function forestFigures(world: World): ForestFigures {
  const { w, h, cellM } = world.opts;
  const frame = { w, h, cellM };
  const mask = world.mask.data;
  const landCells = mask.reduce((n, m) => n + (m > 0.5 ? 1 : 0), 0);

  const t0 = performance.now();
  const noise = forestNoise(w, h);
  const noiseMs = performance.now() - t0;
  const fill = (variant: VariantName, view: ForestView): Uint8Array => {
    const out = new Uint8Array(w * h);
    forestFill(frame, mask, world.height[variant].data, noise, view, out);
    return out;
  };
  const t1 = performance.now();
  fill("paste", FOREST_VIEW);
  const fillMs = performance.now() - t1;

  const percent = (modes: Uint8Array): number[] => forestShares(modes).map((n) => (100 * n) / landCells);
  const changed = (a: Uint8Array, b: Uint8Array): number => {
    let n = 0;
    for (let i = 0; i < a.length; i++) if (mask[i]! > 0.5 && a[i] !== b[i]) n++;
    return n / landCells;
  };
  const rowsWithMoreThanOneMode = (modes: Uint8Array): { land: number; mixed: number } => {
    let land = 0;
    let mixed = 0;
    for (let y = 0; y < h; y++) {
      const seen = new Set<number>();
      for (let x = 0; x < w; x++) if (mask[y * w + x]! > 0.5) seen.add(modes[y * w + x]!);
      if (seen.size > 0) land++;
      if (seen.size > 1) mixed++;
    }
    return { land, mixed };
  };
  /** The slope of the ground at a cell, degrees, by central differences. */
  const slopeDeg = (ground: ArrayLike<number>, i: number): number => {
    const x = i % w;
    const y = (i - x) / w;
    const dx = (ground[y * w + Math.min(w - 1, x + 1)]! - ground[y * w + Math.max(0, x - 1)]!) / (2 * cellM);
    const dy = (ground[Math.min(h - 1, y + 1) * w + x]! - ground[Math.max(0, y - 1) * w + x]!) / (2 * cellM);
    return (Math.atan(Math.hypot(dx, dy)) * 180) / Math.PI;
  };
  const zone = world.zone.data;
  /** Side-by-side land pairs, and those more than one mode apart; `seen` hears each of those. */
  const skips = (modes: Uint8Array, seen?: (i: number, j: number) => void): { pairs: number; skips: number } => {
    let pairs = 0;
    let n = 0;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        if (mask[i]! <= 0.5) continue;
        for (const j of [x + 1 < w ? i + 1 : -1, y + 1 < h ? i + w : -1]) {
          if (j < 0 || mask[j]! <= 0.5) continue;
          pairs++;
          if (Math.abs(modes[i]! - modes[j]!) > 1) {
            n++;
            seen?.(i, j);
          }
        }
      }
    }
    return { pairs, skips: n };
  };

  const field = fill("paste", FOREST_VIEW);
  const bands = fill("paste", { coldKm: 0, bands: true });
  const rowsField = rowsWithMoreThanOneMode(field);
  const rowsBands = rowsWithMoreThanOneMode(bands);

  const weld = fill("weld", FOREST_VIEW);
  const ids = cellIds(world, "weld");
  let forestIdCells = 0;
  for (let i = 0; i < ids.length; i++) if (ids[i]! >= ID.broadleaf && ids[i]! <= ID.bare) forestIdCells++;

  const sweep = { field: { max: 0, sum: 0 }, bands: { max: 0, sum: 0 } };
  let backwards = 0;
  let steps = 0;
  for (const rule of ["field", "bands"] as const) {
    let prev: Uint8Array | null = null;
    for (const coldKm of SLIDER_OFFSETS) {
      const cur = fill("paste", { coldKm, bands: rule === "bands" });
      if (prev) {
        const c = changed(prev, cur);
        sweep[rule].max = Math.max(sweep[rule].max, c);
        sweep[rule].sum += c;
        if (rule === "field") steps++;
        for (let i = 0; i < cur.length; i++) if (mask[i]! > 0.5 && cur[i]! < prev[i]!) backwards++;
      }
      prev = cur;
    }
  }

  // the order of the modes between neighbouring cells, on each ground, at every offset of the slider
  const orderOf = (variant: VariantName): OrderFigures => {
    const ground = world.height[variant].data;
    let landSlope = 0;
    for (let i = 0; i < mask.length; i++) if (mask[i]! > 0.5) landSlope += slopeDeg(ground, i);
    const o: OrderFigures = {
      skipsAtFilm: skips(fill(variant, FOREST_VIEW)).skips,
      worstShare: 0,
      worstOffsetKm: 0,
      offsetsWithSkips: 0,
      skipPairs: 0,
      skipPairsInSeamZone: 0,
      skipSlopeDeg: 0,
      landSlopeDeg: landSlope / landCells,
    };
    let slope = 0;
    for (const coldKm of SLIDER_OFFSETS) {
      const s = skips(fill(variant, { coldKm, bands: false }), (i, j) => {
        if (zone[i]! > 0.5 || zone[j]! > 0.5) o.skipPairsInSeamZone++;
        slope += Math.max(slopeDeg(ground, i), slopeDeg(ground, j));
      });
      if (s.skips > 0) o.offsetsWithSkips++;
      o.skipPairs += s.skips;
      if (s.skips / s.pairs > o.worstShare) {
        o.worstShare = s.skips / s.pairs;
        o.worstOffsetKm = coldKm;
      }
    }
    o.skipSlopeDeg = o.skipPairs > 0 ? slope / o.skipPairs : 0;
    return o;
  };
  const atFilm = skips(field);
  const order = { pairs: atFilm.pairs, ground: { paste: orderOf("paste"), crossfade: orderOf("crossfade"), weld: orderOf("weld") } };

  return {
    landCells,
    forestIdCells,
    shares: [-SLIDER_RANGE_KM, 0, SLIDER_RANGE_KM].map((offsetKm) => ({
      offsetKm,
      field: percent(fill("paste", { coldKm: offsetKm, bands: false })),
      bands: percent(fill("paste", { coldKm: offsetKm, bands: true })),
    })),
    landRows: rowsField.land,
    mixedRows: { field: rowsField.mixed, bands: rowsBands.mixed },
    disagree: changed(field, bands),
    stepChange: {
      field: { max: sweep.field.max, mean: sweep.field.sum / steps },
      bands: { max: sweep.bands.max, mean: sweep.bands.sum / steps },
    },
    backwards,
    pasteVsWeld: changed(field, weld),
    order,
    timingsMs: { noise: noiseMs, fill: fillMs },
  };
}

/** The figures as lines of text, as the command prints them. */
export function describeFigures(f: ForestFigures): string {
  const pct = (x: number, d = 1) => `${(100 * x).toFixed(d)}%`;
  const row = (a: number[]) => FOREST_MODES.map((m, k) => `${m} ${a[k]!.toFixed(1)}%`).join(", ");
  return [
    `forest figures: seed ${DEFAULT_WORLD.seed}, ${DEFAULT_WORLD.w} x ${DEFAULT_WORLD.h} cells at ${DEFAULT_WORLD.cellM} m, paste ground`,
    `land cells ${f.landCells}; the weld id mask calls ${f.forestIdCells} of them a forest (${pct(f.forestIdCells / f.landCells, 0)})`,
    ...f.shares.flatMap((s) => [`offset ${s.offsetKm} km, field: ${row(s.field)}`, `offset ${s.offsetKm} km, bands: ${row(s.bands)}`]),
    `land rows ${f.landRows}; rows with more than one mode: field ${f.mixedRows.field}, bands ${f.mixedRows.bands}`,
    `field and bands read ${pct(f.disagree)} of the land differently at offset 0`,
    `one ${SLIDER_STEP_KM} km step changes (largest, mean): field ${pct(f.stepChange.field.max)}, ${pct(f.stepChange.field.mean)}; bands ${pct(f.stepChange.bands.max)}, ${pct(f.stepChange.bands.mean)}`,
    `cells that went back towards warmer over the whole sweep: ${f.backwards}`,
    `paste and weld ground differ on ${pct(f.pasteVsWeld, 2)} of the land`,
    `side-by-side land pairs: ${f.order.pairs}; a pair more than one mode apart skips a mode (field, over the slider of ${SLIDER_OFFSETS.length} offsets):`,
    ...(Object.entries(f.order.ground) as [VariantName, OrderFigures][]).map(
      ([variant, o]) =>
        `  ${variant} ground: ${o.skipsAtFilm} at offset 0; offsets with any ${o.offsetsWithSkips} of ${SLIDER_OFFSETS.length}; worst ${pct(o.worstShare, 3)} at ${o.worstOffsetKm} km; ${o.skipPairs} pairs in all, ${o.skipPairsInSeamZone} of them in the seam zone, at a mean slope of ${o.skipSlopeDeg.toFixed(0)} degrees (the land's mean: ${o.landSlopeDeg.toFixed(0)})`,
    ),
    `on this machine: noise ${f.timingsMs.noise.toFixed(0)} ms, one fill ${f.timingsMs.fill.toFixed(1)} ms`,
  ].join("\n");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log(describeFigures(forestFigures(buildWorld())));
}
