import { type Grid, clamp, gaussBlur, makeGrid, mapGrid, smoothstep } from "./grid.ts";
import { valueNoise } from "./noise.ts";

/** A wavy seam centre line x = s(y), one value per row (cells). */
export function seamCentre(w: number, h: number, seed: number, wobble = 0.06): Float32Array {
  const c = new Float32Array(h);
  for (let y = 0; y < h; y++) {
    const n = 0.65 * valueNoise(y / 70, 0.37, seed) + 0.35 * valueNoise(y / 23, 5.1, seed + 3);
    c[y] = w * (0.5 + wobble * (2 * n - 1));
  }
  return c;
}

/** Feather weight: 0 on the left (source A), 1 on the right (source B), smooth over +-halfWidth cells. */
export function feather(w: number, h: number, centre: Float32Array, halfWidth: number): Grid {
  const g = makeGrid(w, h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) g.data[y * w + x] = smoothstep(-halfWidth, halfWidth, x - centre[y]!);
  return g;
}

export function mix(a: Grid, b: Grid, t: Grid): Grid {
  const out = makeGrid(a.w, a.h);
  for (let i = 0; i < out.data.length; i++) out.data[i] = a.data[i]! + (b.data[i]! - a.data[i]!) * t.data[i]!;
  return out;
}

export interface WeldSpec {
  cellM: number;
  /** split between the base (kept as blended) and the detail band (matched), metres */
  baseSigmaM: number;
  /** radius of the local roughness estimate, metres */
  bandRadiusM: number;
  gainLo: number;
  gainHi: number;
  /** cells closer than this to water keep the pasted value exactly, metres */
  protectM: number;
  /** distance over which the weld fades in beyond the protected rim, metres */
  protectRampM: number;
}

export const DEFAULT_WELD: Omit<WeldSpec, "cellM"> = {
  baseSigmaM: 640,
  bandRadiusM: 1500,
  gainLo: 0.7,
  gainHi: 1.5,
  protectM: 400,
  protectRampM: 800,
};

/** Local RMS of a zero-mean detail band: sqrt of the blurred square. */
export function localRms(det: Grid, sigmaCells: number): Grid {
  const sq = mapGrid(det, (v) => v * v);
  return mapGrid(gaussBlur(sq, sigmaCells), (v) => Math.sqrt(Math.max(v, 1e-6)));
}

export interface Split {
  base: Grid;
  det: Grid;
}

export function splitBands(g: Grid, sigmaCells: number): Split {
  const base = gaussBlur(g, sigmaCells);
  const det = makeGrid(g.w, g.h);
  for (let i = 0; i < det.data.length; i++) det.data[i] = g.data[i]! - base.data[i]!;
  return { base, det };
}

/** Keep `paste` where water is near, fade the candidate in with distance (the "protected area gets zero delta" rule). */
export function protectDelta(paste: Grid, candidate: Grid, coastDist: Grid, spec: WeldSpec): Grid {
  const out = makeGrid(paste.w, paste.h);
  for (let i = 0; i < out.data.length; i++) {
    const dM = coastDist.data[i]! * spec.cellM;
    const p = smoothstep(spec.protectM, spec.protectM + spec.protectRampM, dM);
    out.data[i] = paste.data[i]! + (candidate.data[i]! - paste.data[i]!) * p;
  }
  return out;
}

export interface WeldOutput {
  /** median over the seam core (feather weight 0.3..0.7) of local detail roughness / interpolated roughness of the parents */
  texture: { crossfade: number; welded: number };
  /** plain crossfade of the two sources over the wide feather (no band matching) */
  crossfade: Grid;
  /** crossfade with the detail band's roughness pulled to the interpolated roughness of the parents */
  welded: Grid;
  /** per-cell gain applied to the detail band (1 outside the seam) */
  gain: Grid;
}

/**
 * Weld two sources A and B (same grid, same world coordinates) over a feather.
 *
 * 1. Split each source into a base and a detail band.
 * 2. Blend base and detail with the feather weight. Blending two uncorrelated
 *    detail fields lowers their variance (x0.71 at the midpoint for equal
 *    roughness): a smooth strip along the seam.
 * 3. Band matching: measure the local RMS of the blended detail, compare it with
 *    the log-interpolation of the two parents' local RMS, and scale the detail by
 *    the ratio, clipped to [gainLo, gainHi], only inside the seam.
 */
export function weld(a: Grid, b: Grid, wt: Grid, spec: WeldSpec, valid: Grid): WeldOutput {
  const sb = spec.baseSigmaM / spec.cellM;
  const sr = spec.bandRadiusM / spec.cellM / 2;
  const A = splitBands(a, sb);
  const B = splitBands(b, sb);
  const base = mix(A.base, B.base, wt);
  const det = mix(A.det, B.det, wt);
  const rA = localRms(A.det, sr);
  const rB = localRms(B.det, sr);
  const rMix = localRms(det, sr);
  const gain = makeGrid(a.w, a.h, 1);
  const crossfade = makeGrid(a.w, a.h);
  const welded = makeGrid(a.w, a.h);
  const target = makeGrid(a.w, a.h);
  for (let i = 0; i < gain.data.length; i++) {
    const w = wt.data[i]!;
    const tgt = Math.exp((1 - w) * Math.log(rA.data[i]!) + w * Math.log(rB.data[i]!));
    target.data[i] = tgt;
    const inside = smoothstep(0.01, 0.15, Math.min(w, 1 - w));
    const g = 1 + (clamp(tgt / rMix.data[i]!, spec.gainLo, spec.gainHi) - 1) * inside;
    gain.data[i] = g;
    crossfade.data[i] = base.data[i]! + det.data[i]!;
    welded.data[i] = base.data[i]! + det.data[i]! * g;
  }
  // Re-measure the matched band: this is what the matcher controls, not an independent check.
  const detW = makeGrid(a.w, a.h);
  for (let i = 0; i < detW.data.length; i++) detW.data[i] = det.data[i]! * gain.data[i]!;
  const rW = localRms(detW, sr);
  const before: number[] = [];
  const after: number[] = [];
  for (let i = 0; i < gain.data.length; i++) {
    const w = wt.data[i]!;
    if (valid.data[i]! < 0.5 || w < 0.3 || w > 0.7) continue;
    before.push(rMix.data[i]! / target.data[i]!);
    after.push(rW.data[i]! / target.data[i]!);
  }
  const median = (v: number[]) => (v.length ? v.sort((p, q) => p - q)[Math.floor(v.length / 2)]! : NaN);
  return { crossfade, welded, gain, texture: { crossfade: median(before), welded: median(after) } };
}

