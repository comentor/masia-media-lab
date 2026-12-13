import { describe, expect, it } from "vitest";
import { type WorldOptions, buildWorld } from "../src/world.ts";
import { type TerrainFrame, buildTerrain, gridPoint, writeHeights } from "../viewer/mesh.ts";

// The viewer's geometry builder runs in node here: no browser, no WebGL. A tiny world keeps it fast.
const TINY: WorldOptions = { w: 120, h: 90, cellM: 60, seed: 4, level: 2, pasteHalf: 1.5, weldHalfM: 900, fit: { aniso: 1.1, rotDeg: 10 } };
const world = buildWorld(TINY);
const frame: TerrainFrame = { w: TINY.w, h: TINY.h, cellM: TINY.cellM };

/** Vertices whose position is not exactly (grid point, world height in km). */
function misplaced(positions: Float32Array, height: Float32Array): number {
  let bad = 0;
  for (let y = 0; y < frame.h; y++) {
    for (let x = 0; x < frame.w; x++) {
      const i = y * frame.w + x;
      const [px, pz] = gridPoint(frame, x, y);
      const ok =
        positions[3 * i] === Math.fround(px) &&
        positions[3 * i + 1] === Math.fround(height[i]! / 1000) &&
        positions[3 * i + 2] === Math.fround(pz);
      if (!ok) bad++;
    }
  }
  return bad;
}

describe("viewer mesh", () => {
  it("puts one vertex on every grid point, at the height the world holds there (km, true scale)", () => {
    for (const v of ["paste", "crossfade", "weld"] as const) {
      const t = buildTerrain(world.height[v].data, world.mask.data, frame);
      expect(t.positions.length).toBe(3 * TINY.w * TINY.h);
      expect(misplaced(t.positions, world.height[v].data)).toBe(0);
    }
  });

  it("swapping the variant in place leaves exactly the other variant's heights", () => {
    const t = buildTerrain(world.height.paste.data, world.mask.data, frame);
    writeHeights(t.positions, t.normals, world.height.weld.data, frame);
    expect(misplaced(t.positions, world.height.weld.data)).toBe(0);
    expect(misplaced(t.positions, world.height.paste.data)).toBeGreaterThan(1000);
  });

  it("lays the grid out east = +x and north = -z (row 0 is the north edge), one cell apart", () => {
    const [x0, z0] = gridPoint(frame, 0, 0);
    const [x1, z1] = gridPoint(frame, 1, frame.h - 1);
    expect(x1 - x0).toBeCloseTo(TINY.cellM / 1000, 12);
    expect(z1 - z0).toBeCloseTo(((frame.h - 1) * TINY.cellM) / 1000, 12);
    const [cx, cz] = gridPoint(frame, (frame.w - 1) / 2, (frame.h - 1) / 2);
    expect(cx).toBeCloseTo(0, 12);
    expect(cz).toBeCloseTo(0, 12);
  });

  it("draws all the land and no triangle that is all sea; every normal is unit length and points up", () => {
    const t = buildTerrain(world.height.weld.data, world.mask.data, frame);
    const land = (i: number) => world.mask.data[i]! > 0.5;
    let allSea = 0;
    const tris = new Set<string>();
    const used = new Set<number>();
    for (let k = 0; k < t.index.length; k += 3) {
      const tri = [t.index[k]!, t.index[k + 1]!, t.index[k + 2]!];
      if (!tri.some(land)) allSea++;
      tris.add([...tri].sort((p, q) => p - q).join());
      for (const v of tri) if (land(v)) used.add(v);
    }
    let landQuads = 0;
    let missing = 0;
    let landVertices = 0;
    for (let y = 0; y < frame.h; y++) {
      for (let x = 0; x < frame.w; x++) {
        const a = y * frame.w + x;
        if (land(a)) landVertices++;
        if (x + 1 === frame.w || y + 1 === frame.h) continue;
        const [b, c, d] = [a + 1, a + frame.w, a + frame.w + 1];
        if (!(land(a) && land(b) && land(c) && land(d))) continue;
        landQuads++;
        // a quad is two triangles split along b-c, whichever way they are wound
        if (!tris.has([a, b, c].sort((p, q) => p - q).join()) || !tris.has([b, c, d].sort((p, q) => p - q).join())) missing++;
      }
    }
    expect(landQuads).toBeGreaterThan(1000);
    expect(missing).toBe(0);
    expect(allSea).toBe(0);
    expect(used.size).toBe(landVertices);
    let worst = 0;
    let down = 0;
    for (let i = 0; i < t.normals.length; i += 3) {
      worst = Math.max(worst, Math.abs(Math.hypot(t.normals[i]!, t.normals[i + 1]!, t.normals[i + 2]!) - 1));
      if (t.normals[i + 1]! <= 0) down++;
    }
    expect(worst).toBeLessThan(1e-6);
    expect(down).toBe(0);
  });
});
