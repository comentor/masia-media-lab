/**
 * The miniature's terrain as mesh arrays, with no three.js and no DOM, so the tests can read them in node. One vertex per
 * grid cell, in km: x east, y up, z south. North is -z, as in the film island's model, and row 0 of the grid is the north
 * edge. Heights are the world's own values at true scale.
 */
import { triangleId } from "../src/classes.ts";

export interface TerrainFrame {
  w: number;
  h: number;
  /** metres per cell */
  cellM: number;
}

export interface TerrainArrays {
  positions: Float32Array;
  normals: Float32Array;
  index: Uint32Array;
}

/** Ground position (x, z) of grid point (x, y), in km, centred on the grid. Fractional points are allowed. */
export function gridPoint(f: TerrainFrame, x: number, y: number): [number, number] {
  const k = f.cellM / 1000;
  return [(x - (f.w - 1) / 2) * k, (y - (f.h - 1) / 2) * k];
}

/** Height in km of a grid value in metres. */
export const heightKm = (m: number): number => m / 1000;

/**
 * Write a height grid into existing position and normal arrays: y = the height in km, the normal from central
 * differences (one-sided at the grid edge). Swapping weld variants calls this; x and z never change.
 */
export function writeHeights(positions: Float32Array, normals: Float32Array, height: ArrayLike<number>, f: TerrainFrame): void {
  const { w, h } = f;
  const k = f.cellM / 1000;
  for (let i = 0; i < w * h; i++) positions[3 * i + 1] = heightKm(height[i]!);
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - 1);
    const y1 = Math.min(h - 1, y + 1);
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - 1);
      const x1 = Math.min(w - 1, x + 1);
      const dx = (heightKm(height[y * w + x1]!) - heightKm(height[y * w + x0]!)) / ((x1 - x0) * k);
      const dz = (heightKm(height[y1 * w + x]!) - heightKm(height[y0 * w + x]!)) / ((y1 - y0) * k);
      const inv = 1 / Math.sqrt(dx * dx + 1 + dz * dz);
      const i = 3 * (y * w + x);
      normals[i] = -dx * inv;
      normals[i + 1] = inv;
      normals[i + 2] = -dz * inv;
    }
  }
}

/**
 * Two triangles per grid quad, wound counter-clockwise seen from above, each kept only if one of its corners is land
 * (mask > 0.5). Triangles that are all sea are left out: the viewer's water plane covers them, so nothing there can
 * z-fight with it. `emit` gets each kept triangle's three corners, in the order the index lists them.
 */
function eachLandTriangle(mask: ArrayLike<number>, f: TerrainFrame, emit: (a: number, b: number, c: number) => void): void {
  const { w, h } = f;
  const land = (i: number) => mask[i]! > 0.5;
  for (let y = 0; y + 1 < h; y++) {
    for (let x = 0; x + 1 < w; x++) {
      const a = y * w + x;
      const b = a + 1;
      const c = a + w;
      const d = c + 1;
      if (land(a) || land(c) || land(b)) emit(a, c, b);
      if (land(b) || land(c) || land(d)) emit(b, c, d);
    }
  }
}

/** The land's triangles as one index buffer (see `eachLandTriangle` for which triangles and how they are wound). */
export function landIndex(mask: ArrayLike<number>, f: TerrainFrame): Uint32Array {
  const out: number[] = [];
  eachLandTriangle(mask, f, (a, b, c) => out.push(a, b, c));
  return Uint32Array.from(out);
}

/**
 * The same triangles as `landIndex`, in the same order within each piece, split by id: a triangle takes the id of its
 * corners (`triangleId`: two that agree, else the first). `ids` is one id per grid cell. Every land triangle lands in
 * exactly one piece, so drawing the pieces draws the terrain.
 */
export function landIndexById(mask: ArrayLike<number>, f: TerrainFrame, ids: ArrayLike<number>): Map<number, Uint32Array> {
  const pieces = new Map<number, number[]>();
  eachLandTriangle(mask, f, (a, b, c) => {
    const id = triangleId(ids[a]!, ids[b]!, ids[c]!);
    const piece = pieces.get(id);
    if (piece) piece.push(a, b, c);
    else pieces.set(id, [a, b, c]);
  });
  return new Map([...pieces].sort(([p], [q]) => p - q).map(([id, list]) => [id, Uint32Array.from(list)]));
}

export function buildTerrain(height: ArrayLike<number>, mask: ArrayLike<number>, f: TerrainFrame): TerrainArrays {
  const n = f.w * f.h;
  const positions = new Float32Array(3 * n);
  const normals = new Float32Array(3 * n);
  for (let y = 0; y < f.h; y++) {
    for (let x = 0; x < f.w; x++) {
      const [px, pz] = gridPoint(f, x, y);
      positions[3 * (y * f.w + x)] = px;
      positions[3 * (y * f.w + x) + 2] = pz;
    }
  }
  writeHeights(positions, normals, height, f);
  return { positions, normals, index: landIndex(mask, f) };
}
