/**
 * The miniature's terrain as mesh arrays, with no three.js and no DOM, so the tests can read them in node. One vertex per
 * grid cell, in km: x east, y up, z south. North is -z, as in the film island's model, and row 0 of the grid is the north
 * edge. Heights are the world's own values at true scale.
 */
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
 * z-fight with it.
 */
export function landIndex(mask: ArrayLike<number>, f: TerrainFrame): Uint32Array {
  const { w, h } = f;
  const land = (i: number) => mask[i]! > 0.5;
  const out: number[] = [];
  for (let y = 0; y + 1 < h; y++) {
    for (let x = 0; x + 1 < w; x++) {
      const a = y * w + x;
      const b = a + 1;
      const c = a + w;
      const d = c + 1;
      if (land(a) || land(c) || land(b)) out.push(a, c, b);
      if (land(b) || land(c) || land(d)) out.push(b, c, d);
    }
  }
  return Uint32Array.from(out);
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
