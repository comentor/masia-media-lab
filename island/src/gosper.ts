import { type Grid, makeGrid } from "./grid.ts";

export interface Pt {
  x: number;
  y: number;
}

/** Turn angle of the first and third sub-segment; the middle one turns by BETA - 60 deg. */
export const BETA = Math.atan2(Math.sqrt(3) / 2, 2.5);
const SQRT7 = Math.sqrt(7);

/** A level-L outline has 6 * 3^L vertices. */
export const gosperVertexCount = (level: number): number => 6 * 3 ** level;

/**
 * One refinement step: every edge becomes three edges of length 1/sqrt(7) turned
 * by BETA, BETA - 60 deg, BETA. The S-shaped replacement is point-symmetric about
 * the edge midpoint, so the enclosed area never changes.
 */
export function gosperRefine(poly: readonly Pt[]): Pt[] {
  const out: Pt[] = [];
  const turns = [BETA, BETA - Math.PI / 3, BETA];
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i]!;
    const q = poly[(i + 1) % poly.length]!;
    const dx = q.x - p.x;
    const dy = q.y - p.y;
    let cx = p.x;
    let cy = p.y;
    out.push({ x: cx, y: cy });
    for (let k = 0; k < 2; k++) {
      const a = turns[k]!;
      cx += (dx * Math.cos(a) - dy * Math.sin(a)) / SQRT7;
      cy += (dx * Math.sin(a) + dy * Math.cos(a)) / SQRT7;
      out.push({ x: cx, y: cy });
    }
  }
  return out;
}

/** Counter-clockwise outline of the level-`level` Gosper island, starting from a unit hexagon. */
export function gosperIsland(level: number): Pt[] {
  let poly: Pt[] = [];
  for (let k = 0; k < 6; k++) poly.push({ x: Math.cos((k * Math.PI) / 3), y: Math.sin((k * Math.PI) / 3) });
  for (let l = 0; l < level; l++) poly = gosperRefine(poly);
  return poly;
}

export interface IslandFit {
  /** circumradius of the starting hexagon */
  R: number;
  /** stretch of the x axis (area scales by the same factor) */
  aniso: number;
  rotDeg: number;
  cx: number;
  cy: number;
}

export function placeIsland(poly: readonly Pt[], fit: IslandFit): Pt[] {
  const a = (fit.rotDeg * Math.PI) / 180;
  const c = Math.cos(a);
  const s = Math.sin(a);
  return poly.map((p) => {
    const x = p.x * fit.R * fit.aniso;
    const y = p.y * fit.R;
    return { x: fit.cx + x * c - y * s, y: fit.cy + x * s + y * c };
  });
}

export function polygonArea(poly: readonly Pt[]): number {
  let a = 0;
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i]!;
    const q = poly[(i + 1) % poly.length]!;
    a += p.x * q.y - q.x * p.y;
  }
  return a / 2;
}

/** Area of a regular hexagon of circumradius R, stretched by aniso. */
export const hexagonArea = (R: number, aniso = 1): number => 1.5 * Math.sqrt(3) * R * R * aniso;

function segmentsCross(a: Pt, b: Pt, c: Pt, d: Pt): boolean {
  const o = (p: Pt, q: Pt, r: Pt) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
  const o1 = o(a, b, c);
  const o2 = o(a, b, d);
  const o3 = o(c, d, a);
  const o4 = o(c, d, b);
  return o1 * o2 < 0 && o3 * o4 < 0;
}

/** True if no two non-adjacent edges cross. O(n^2): fine up to level 4 (486 vertices). */
export function isSimple(poly: readonly Pt[]): boolean {
  const n = poly.length;
  for (let i = 0; i < n; i++) {
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue;
      if (segmentsCross(poly[i]!, poly[(i + 1) % n]!, poly[j]!, poly[(j + 1) % n]!)) return false;
    }
  }
  return true;
}

/** Even-odd scanline fill at cell centres. The polygon is in cell coordinates. Land = 1. */
export function rasterizeMask(poly: readonly Pt[], w: number, h: number): Grid {
  const g = makeGrid(w, h);
  const n = poly.length;
  for (let y = 0; y < h; y++) {
    const yc = y + 0.5;
    const xs: number[] = [];
    for (let i = 0; i < n; i++) {
      const p = poly[i]!;
      const q = poly[(i + 1) % n]!;
      if ((p.y <= yc && q.y > yc) || (q.y <= yc && p.y > yc)) xs.push(p.x + ((yc - p.y) / (q.y - p.y)) * (q.x - p.x));
    }
    xs.sort((a, b) => a - b);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const x0 = Math.max(0, Math.ceil(xs[k]! - 0.5));
      const x1 = Math.min(w - 1, Math.floor(xs[k + 1]! - 0.5));
      for (let x = x0; x <= x1; x++) g.data[y * w + x] = 1;
    }
  }
  return g;
}

/** 3-4 chamfer distance (in cells) from every land cell to the nearest sea cell; 0 on sea. */
export function coastDistance(mask: Grid): Grid {
  const { w, h } = mask;
  const d = new Float32Array(w * h);
  const BIG = 1e9;
  for (let i = 0; i < d.length; i++) d[i] = mask.data[i]! > 0.5 ? BIG : 0;
  const at = (x: number, y: number) => (x < 0 || y < 0 || x >= w || y >= h ? 0 : d[y * w + x]!);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (d[i] === 0) continue;
      d[i] = Math.min(d[i]!, at(x - 1, y) + 3, at(x, y - 1) + 3, at(x - 1, y - 1) + 4, at(x + 1, y - 1) + 4);
    }
  }
  for (let y = h - 1; y >= 0; y--) {
    for (let x = w - 1; x >= 0; x--) {
      const i = y * w + x;
      if (d[i] === 0) continue;
      d[i] = Math.min(d[i]!, at(x + 1, y) + 3, at(x, y + 1) + 3, at(x + 1, y + 1) + 4, at(x - 1, y + 1) + 4);
    }
  }
  for (let i = 0; i < d.length; i++) d[i] = d[i]! / 3;
  return { w, h, data: d };
}
