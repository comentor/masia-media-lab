/**
 * The tiling the pieces are cut from: level-1 Gosper islands (seven hexagons, an 18-edge outline) laid by translation over the
 * whole frame, one island centred on the lattice centre (Masia's box in the film).
 *
 * The island and its arithmetic come from the spec's Gosper geometry (`gosperCells`, `gosperBoundary`; the player's `gosper`
 * generator draws the same island): cells are Eisenstein integers a + b*w (w = e^(2 pi i / 3)), the level-1 island is the cell 0
 * and its six neighbours, and the islands tile the plane by the multiples of the base B = 3 + w (|B|^2 = 7). Every cell c is
 * c = B*T + d for exactly one island T and one of the seven cells d of the island at 0, so a pixel is assigned to its island by
 * integer arithmetic, with no polygon test.
 *
 * The tiling is turned so that B lies along +x: neighbouring islands then sit side by side in rows, odd rows shifted by half a
 * step, as in the film (step 95.3 px by x and 82.5 px by y for a 110 px island). `mirror` takes the other hand of the island.
 */
import { gosperBoundary, gosperCells } from '@masia-media-lab/spec';

type Cell = readonly [number, number];

const W_RE = -0.5;
const W_IM = Math.sqrt(3) / 2;
const B: Cell = [3, 1];
const B_RE = B[0] + B[1] * W_RE;
const B_IM = B[1] * W_IM;
const B_ABS = Math.hypot(B_RE, B_IM);
/** The seven cells of the island at 0: a complete set of residues mod B. */
const DIGITS: readonly Cell[] = gosperCells(1);
/** (a + b w)(c + d w) with w^2 = -1 - w. */
const mul = ([a, b]: Cell, [c, d]: Cell): Cell => [a * c - b * d, a * d + b * c - b * d];
/** conj(B) as an Eisenstein integer: conj(a + b w) = (a - b) - b w. */
const B_CONJ: Cell = [B[0] - B[1], -B[1]];

/** The island of cell c: c = B*T + d. */
function islandOf(c: Cell): Cell {
  for (const d of DIGITS) {
    const e = mul([c[0] - d[0], c[1] - d[1]], B_CONJ);
    if (e[0] % 7 === 0 && e[1] % 7 === 0) return [e[0] / 7, e[1] / 7];
  }
  throw new Error(`lattice: no island for cell ${c[0]},${c[1]}`);
}

/** The island outline in the turned frame, cell units (a cell's neighbour is 1 away), centred on the island's middle cell. */
const OUTLINE: readonly (readonly [number, number])[] = gosperBoundary(DIGITS).map(([a, b]) => {
  const re = (a + b * W_RE) / 3;
  const im = (b * W_IM) / 3;
  // turn by -arg(B): multiply by conj(B) / |B|
  return [(re * B_RE + im * B_IM) / B_ABS, (im * B_RE - re * B_IM) / B_ABS] as const;
});
/** The larger side of the outline's bounding box, cell units: `sidePx` is this many pixels. */
const EXTENT = Math.max(
  Math.max(...OUTLINE.map((p) => p[0])) - Math.min(...OUTLINE.map((p) => p[0])),
  Math.max(...OUTLINE.map((p) => p[1])) - Math.min(...OUTLINE.map((p) => p[1])),
);

export interface LatticeSpec {
  /** Size of one island, px: the larger side of its bounding box. */
  sidePx: number;
  /** Centre of the island at T = 0, px. */
  cx: number;
  cy: number;
  /** Take the mirror image of the island (the other hand). */
  mirror: boolean;
}

export interface Lattice extends LatticeSpec {
  /** Pixels per cell unit. */
  cellPx: number;
  /** Distance between neighbouring islands in a row, px (the step by x); rows are `stepX * sqrt(3) / 2` apart. */
  stepX: number;
  stepY: number;
  /** The island's outline around its centre, px (18 points, closed implicitly). */
  outline: readonly (readonly [number, number])[];
}

export function lattice(spec: LatticeSpec): Lattice {
  const cellPx = spec.sidePx / EXTENT;
  const sy = spec.mirror ? -1 : 1;
  const stepX = cellPx * B_ABS;
  return { ...spec, cellPx, stepX, stepY: (stepX * Math.sqrt(3)) / 2, outline: OUTLINE.map(([x, y]) => [x * cellPx, sy * y * cellPx] as const) };
}

/** Centre of island T, px. */
export function islandCentre(L: Lattice, t: Cell): [number, number] {
  const x = L.stepX * (t[0] + t[1] * W_RE);
  const y = L.stepX * t[1] * W_IM;
  return [L.cx + x, L.cy + (L.mirror ? -y : y)];
}

/** The island under the point (x, y), px. Ties between cells go to the first of the four nearest candidates. */
export function islandAt(L: Lattice, x: number, y: number): Cell {
  const X = (x - L.cx) / L.cellPx;
  const Y = ((L.mirror ? -1 : 1) * (y - L.cy)) / L.cellPx;
  // back into the cell frame: multiply by B / |B|
  const re = (X * B_RE - Y * B_IM) / B_ABS;
  const im = (X * B_IM + Y * B_RE) / B_ABS;
  const b = im / W_IM;
  const a = re - b * W_RE;
  const fa = Math.floor(a);
  const fb = Math.floor(b);
  let best: Cell = [fa, fb];
  let bestD = Infinity;
  for (const [da, db] of [[0, 0], [1, 0], [0, 1], [1, 1]] as const) {
    const ca = fa + da;
    const cb = fb + db;
    const dx = re - (ca + cb * W_RE);
    const dy = im - cb * W_IM;
    const d = dx * dx + dy * dy;
    if (d < bestD) { bestD = d; best = [ca, cb]; }
  }
  return islandOf(best);
}

/** One piece: an island clipped to a window. */
export interface Piece {
  /** Index in its window, in row order (top row first, left to right). */
  k: number;
  /** The island, Eisenstein coordinates. */
  t: Cell;
  /** Centre of the island, px (may lie outside the window). */
  cx: number;
  cy: number;
  /** Pixels of the window the piece owns. */
  px: number;
  /** The island outline, px. */
  pts: readonly (readonly [number, number])[];
}

export interface Rect { x: number; y: number; w: number; h: number }

export interface WindowPieces {
  pieces: Piece[];
  /** Piece index of each window pixel, row-major, `w * h`; every pixel belongs to one piece. */
  ids: Int16Array;
}

const key = (t: Cell): number => (t[0] + 4096) * 8192 + (t[1] + 4096);

/** Cut a window (integer px rectangle) into pieces: every pixel centre goes to the island under it. */
export function windowPieces(L: Lattice, r: Rect): WindowPieces {
  const w = Math.round(r.w);
  const h = Math.round(r.h);
  const tiles = new Int32Array(w * h);
  const seen = new Map<number, Cell>();
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const t = islandAt(L, r.x + x + 0.5, r.y + y + 0.5);
      const k = key(t);
      tiles[y * w + x] = k;
      if (!seen.has(k)) seen.set(k, t);
    }
  }
  const order = [...seen.entries()].map(([k, t]) => ({ k, t, c: islandCentre(L, t) })).sort((a, b) => a.c[1] - b.c[1] || a.c[0] - b.c[0]);
  if (order.length > 32_000) throw new Error(`lattice: ${order.length} pieces in one window`);
  const index = new Map(order.map((o, i) => [o.k, i]));
  const ids = new Int16Array(w * h);
  const count = new Uint32Array(order.length);
  for (let i = 0; i < w * h; i += 1) {
    const k = index.get(tiles[i] as number) as number;
    ids[i] = k;
    count[k] = (count[k] as number) + 1;
  }
  const pieces = order.map((o, i) => ({
    k: i,
    t: o.t,
    cx: o.c[0],
    cy: o.c[1],
    px: count[i] as number,
    pts: L.outline.map(([x, y]) => [o.c[0] + x, o.c[1] + y] as const),
  }));
  return { pieces, ids };
}

/** Distance from (x, y) to a closed polygon's edges. */
export function distToPolygon(pts: readonly (readonly [number, number])[], x: number, y: number): number {
  let best = Infinity;
  for (let i = 0; i < pts.length; i += 1) {
    const [ax, ay] = pts[i] as readonly [number, number];
    const [bx, by] = pts[(i + 1) % pts.length] as readonly [number, number];
    const dx = bx - ax;
    const dy = by - ay;
    const u = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy)));
    const d = Math.hypot(ax + u * dx - x, ay + u * dy - y);
    if (d < best) best = d;
  }
  return best;
}

/** Even-odd point-in-polygon; the tests use it to check `islandAt` against the outline. */
export function insidePolygon(pts: readonly (readonly [number, number])[], x: number, y: number): boolean {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i, i += 1) {
    const [xi, yi] = pts[i] as readonly [number, number];
    const [xj, yj] = pts[j] as readonly [number, number];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
