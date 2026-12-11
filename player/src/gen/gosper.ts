import { clamp01, inOutSine, smootherstep } from '../time/easing.ts';
import { memo } from './memo.ts';
import { num, rgba, str } from './params.ts';
import type { Generator } from './types.ts';

/**
 * The Gosper island: a closed fractal coast with 6-fold symmetry and a boundary of dimension 2 ln 3 / ln 7 = 1.129.
 *
 * Built exactly, not drawn from a Koch-style rule. The island is the attractor of  z -> (z + d) / b  where b = 3 + w
 * (w = e^(2 pi i / 3), |b|^2 = 7) and d runs over the seven hexagonal digits {0, +-1, +-w, +-w^2}. Those seven digits
 * are a complete residue system mod b, so the base-b expansions with n digits name exactly 7^n DISTINCT cells of the
 * hexagonal lattice. The outline at depth n is the boundary of the union of those 7^n hexagons, scaled by b^-n: a
 * simple closed polygon with 6 * 3^n edges after the first step (18 at depth 1, 54 at depth 2, 162 at depth 3, ...).
 *
 * Cells are Eisenstein integers (a, b) = a + b*w. All arithmetic is integer until the final scaling, so the outline
 * is bit-identical on every machine.
 *
 * params (spec): order (1..5: the island has 7^order hexagons and a boundary of 6 * 3^order edges) | cx, cy (centre, fractions
 * of the frame) | size (diameter, fraction of the frame height) | rotDeg | stroke | width (px at 720p) | fill ('' = none) |
 * drawOnMs (0 = the whole outline at once; else it traces itself over this many ms of layer time, the fill fading in
 * as it closes)
 */
type Cell = readonly [number, number];

const OMEGA_RE = -0.5;
const OMEGA_IM = Math.sqrt(3) / 2;

/** (a + b w)(c + d w) with w^2 = -1 - w. */
const mul = ([a, b]: Cell, [c, d]: Cell): Cell => [a * c - b * d, a * d + b * c - b * d];
const BASE: Cell = [3, 1];
const DIGITS: readonly Cell[] = [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1], [-1, -1], [1, 1]];
/** The six hex neighbours, counter-clockwise from angle 0: 1, -w^2, w, -1, w^2, -w. */
const UNITS: readonly Cell[] = [[1, 0], [1, 1], [0, 1], [-1, 0], [-1, -1], [0, -1]];

/** The 7^depth cells of the island at `depth`. */
export function gosperCells(depth: number): Cell[] {
  let cells: Cell[] = [[0, 0]];
  for (let i = 0; i < depth; i += 1) {
    const next: Cell[] = [];
    for (const c of cells) {
      const bc = mul(BASE, c);
      for (const d of DIGITS) next.push([bc[0] + d[0], bc[1] + d[1]]);
    }
    cells = next;
  }
  return cells;
}

const key = (a: number, b: number): string => `${a},${b}`;

/**
 * The boundary of the hexagon union as a closed counter-clockwise loop of lattice vertices (coordinates x3 so they stay
 * integers: a vertex of the hexagon around p between neighbours u_j and u_(j+1) is 3p + u_j + u_(j+1)).
 */
export function gosperBoundary(cells: readonly Cell[]): Cell[] {
  const inSet = new Set(cells.map(([a, b]) => key(a, b)));
  const next = new Map<string, Cell>();
  const startOf = new Map<string, Cell>();
  for (const [a, b] of cells) {
    for (let j = 0; j < 6; j += 1) {
      const u = UNITS[j]!;
      if (inSet.has(key(a + u[0], b + u[1]))) continue;
      const u0 = UNITS[(j + 5) % 6]!;
      const u1 = UNITS[(j + 1) % 6]!;
      const from: Cell = [3 * a + u0[0] + u[0], 3 * b + u0[1] + u[1]];
      const to: Cell = [3 * a + u[0] + u1[0], 3 * b + u[1] + u1[1]];
      next.set(key(from[0], from[1]), to);
      startOf.set(key(from[0], from[1]), from);
    }
  }
  const first = startOf.values().next().value as Cell | undefined;
  if (!first) return [];
  const loop: Cell[] = [];
  let at = first;
  do {
    loop.push(at);
    at = next.get(key(at[0], at[1]))!;
  } while (at !== undefined && key(at[0], at[1]) !== key(first[0], first[1]) && loop.length <= next.size);
  return loop;
}

export interface Outline {
  /** Polygon points, normalised: centred on its bounding box, the longer side spans 1 (x, y in [-0.5, 0.5]). */
  points: { x: number; y: number }[];
  cells: number;
  edges: number;
}

/** The island's outline at `depth`, scaled by b^-depth and normalised. */
export function gosperOutline(depth: number): Outline {
  return memo(`gosper:${depth}`, () => {
    const cells = gosperCells(depth);
    const loop = gosperBoundary(cells);
    // divide by b^depth (complex), vertices are x3 integers in Eisenstein coordinates
    let bn: Cell = [1, 0];
    for (let i = 0; i < depth; i += 1) bn = mul(bn, BASE);
    const bre = bn[0] + bn[1] * OMEGA_RE;
    const bim = bn[1] * OMEGA_IM;
    const norm = bre * bre + bim * bim;
    const raw = loop.map(([a, b]) => {
      const re = (a + b * OMEGA_RE) / 3;
      const im = (b * OMEGA_IM) / 3;
      return { x: (re * bre + im * bim) / norm, y: (im * bre - re * bim) / norm };
    });
    const xs = raw.map((p) => p.x);
    const ys = raw.map((p) => p.y);
    const minX = Math.min(...xs);
    const maxX = Math.max(...xs);
    const minY = Math.min(...ys);
    const maxY = Math.max(...ys);
    const span = Math.max(maxX - minX, maxY - minY) || 1;
    const points = raw.map((p) => ({ x: (p.x - (minX + maxX) / 2) / span, y: (p.y - (minY + maxY) / 2) / span }));
    return { points, cells: cells.length, edges: loop.length };
  });
}

/** How much of the outline is traced at `tMs` (0..1). `drawMs` <= 0 means fully drawn from the start. */
export function traceProgress(tMs: number, startMs: number, drawMs: number): number {
  if (!(drawMs > 0)) return 1;
  return inOutSine(clamp01((tMs - startMs) / drawMs));
}

export const drawGosper: Generator = ({ ctx, area, p, tMs }) => {
  const order = Math.min(5, Math.max(1, Math.round(num(p, 'order'))));
  const outline = gosperOutline(order);
  const size = num(p, 'size') * area.h;
  const cx = num(p, 'cx') * area.w;
  const cy = num(p, 'cy') * area.h;
  const rot = (num(p, 'rotDeg') * Math.PI) / 180;
  const progress = traceProgress(tMs, 0, num(p, 'drawOnMs'));
  const n = outline.points.length;
  const upTo = Math.max(2, Math.ceil(n * progress));
  const cos = Math.cos(rot);
  const sin = Math.sin(rot);
  const pts = outline.points.map((q) => {
    const x = q.x * size;
    const y = q.y * size;
    return { x: cx + x * cos - y * sin, y: cy + x * sin + y * cos };
  });

  const fill = str(p, 'fill');
  const fillAlpha = smootherstep((progress - 0.85) / 0.15);
  if (fill !== '' && fillAlpha > 0) {
    ctx.beginPath();
    pts.forEach((q, i) => (i === 0 ? ctx.moveTo(q.x, q.y) : ctx.lineTo(q.x, q.y)));
    ctx.closePath();
    ctx.fillStyle = rgba(fill, fillAlpha);
    ctx.fill();
  }
  ctx.beginPath();
  for (let i = 0; i < upTo; i += 1) {
    const q = pts[i]!;
    if (i === 0) ctx.moveTo(q.x, q.y);
    else ctx.lineTo(q.x, q.y);
  }
  if (progress >= 1) ctx.closePath();
  ctx.lineWidth = num(p, 'width') * (area.h / 720);
  ctx.lineJoin = 'round';
  ctx.strokeStyle = str(p, 'stroke');
  ctx.stroke();
};
