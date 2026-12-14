import { describe, expect, it } from "vitest";
import { ID, ID_LEGEND, ID_OF_OBJECT, ID_PALETTE, LAND_IDS, cellIds, objectName, triangleId } from "../src/classes.ts";
import { FOREST_MODES, forestGrid } from "../src/field.ts";
import { COAST_RAMP_M } from "../src/world.ts";
import { landIndex, landIndexById } from "../viewer/mesh.ts";
import { demoWorld } from "./fixture.ts";

const world = demoWorld();
const frame = { w: world.opts.w, h: world.opts.h, cellM: world.opts.cellM };

describe("the id legend", () => {
  it("numbers its ids 0, 1, 2 ... in order, with a name and a colour of its own each, and sky is 0", () => {
    expect(ID_LEGEND.map((e) => e.id)).toEqual(ID_LEGEND.map((_, i) => i));
    expect(ID.sky).toBe(0);
    expect(new Set(ID_LEGEND.map((e) => e.name)).size).toBe(ID_LEGEND.length);
    expect(new Set(ID_LEGEND.map((e) => e.color)).size).toBe(ID_LEGEND.length);
    expect(ID_PALETTE).toEqual(ID_LEGEND.map((e) => e.color));
    for (const e of ID_LEGEND) expect(e.what.length).toBeGreaterThan(10);
  });

  it("takes the forest ids from the field's own modes, in the field's order", () => {
    expect(ID_LEGEND.slice(ID.broadleaf, ID.broadleaf + FOREST_MODES.length).map((e) => e.name)).toEqual([...FOREST_MODES]);
  });

  it("names every drawable of the scene: the sea and one piece of land per land id, and nothing for the sky", () => {
    expect(Object.keys(ID_OF_OBJECT).sort()).toEqual(["land-bare", "land-broadleaf", "land-conifer", "land-mixed", "land-seam", "land-shore", "sea"]);
    expect(ID_OF_OBJECT.sea).toBe(ID.sea);
    for (const id of LAND_IDS) expect(ID_OF_OBJECT[objectName(id)]).toBe(id);
    expect(LAND_IDS).toEqual([2, 3, 4, 5, 6, 7]);
  });
});

describe("the class of each cell", () => {
  const ids = cellIds(world, "weld");
  const { cold, mode } = forestGrid(world, "weld");

  it("is one land id per cell, and every land id is used on the demo's island", () => {
    expect(ids.length).toBe(frame.w * frame.h);
    const seen = new Map<number, number>();
    for (const id of ids) seen.set(id, (seen.get(id) ?? 0) + 1);
    expect([...seen.keys()].sort()).toEqual([...LAND_IDS]);
    // thin transition classes still hold thousands of cells at this size
    for (const id of LAND_IDS) expect(seen.get(id), ID_LEGEND[id]!.name).toBeGreaterThan(1000);
  });

  it("follows the priority: not land is shore, then the seam's zone, then the coast ramp, then the forest mode", () => {
    for (let i = 0; i < ids.length; i++) {
      const land = world.mask.data[i]! > 0.5;
      if (!land) expect(ids[i]).toBe(ID.shore);
      else if (world.zone.data[i]! > 0.5) expect(ids[i]).toBe(ID.seam);
      else if (world.coastDist.data[i]! * frame.cellM < COAST_RAMP_M) expect(ids[i]).toBe(ID.shore);
      else expect(ids[i]).toBe(ID.broadleaf + mode.data[i]! - 1);
    }
  });

  it("splits the forest by the cold field: warm is broadleaf, cold is bare, the thresholds in the legend", () => {
    const by = new Map<number, [number, number]>();
    for (let i = 0; i < ids.length; i++) {
      const id = ids[i]!;
      if (id < ID.broadleaf || id > ID.bare) continue;
      const c = cold.data[i]!;
      const [lo, hi] = by.get(id) ?? [Infinity, -Infinity];
      by.set(id, [Math.min(lo, c), Math.max(hi, c)]);
    }
    expect(by.get(ID.broadleaf)![1]).toBeLessThan(0.2 + 1e-6);
    expect(by.get(ID.mixed)![0]).toBeGreaterThanOrEqual(0.2 - 1e-6);
    expect(by.get(ID.mixed)![1]).toBeLessThan(0.55 + 1e-6);
    expect(by.get(ID.conifer)![0]).toBeGreaterThanOrEqual(0.55 - 1e-6);
    expect(by.get(ID.conifer)![1]).toBeLessThan(0.9 + 1e-6);
    expect(by.get(ID.bare)![0]).toBeGreaterThanOrEqual(0.9 - 1e-6);
  });

  it("is deterministic", () => {
    expect(cellIds(demoWorld(), "weld")).toEqual(ids);
  });
});

describe("the terrain split by id", () => {
  const ids = cellIds(world, "weld");
  const pieces = landIndexById(world.mask.data, frame, ids);
  const all = landIndex(world.mask.data, frame);

  it("triangleId takes the id two corners share, else the first corner's", () => {
    expect(triangleId(3, 3, 5)).toBe(3);
    expect(triangleId(3, 5, 3)).toBe(3);
    expect(triangleId(5, 3, 3)).toBe(3);
    expect(triangleId(2, 4, 6)).toBe(2);
  });

  it("holds every land triangle exactly once, in the same order the one-piece mesh has them within its piece", () => {
    const total = [...pieces.values()].reduce((n, p) => n + p.length, 0);
    expect(total).toBe(all.length);
    const key = (a: number, b: number, c: number): string => `${a},${b},${c}`;
    const whole = new Map<string, number>();
    for (let k = 0; k < all.length; k += 3) whole.set(key(all[k]!, all[k + 1]!, all[k + 2]!), k);
    const seen = new Set<string>();
    for (const [id, piece] of pieces) {
      let lastAt = -1;
      for (let k = 0; k < piece.length; k += 3) {
        const a = piece[k]!;
        const b = piece[k + 1]!;
        const c = piece[k + 2]!;
        const name = key(a, b, c);
        expect(seen.has(name)).toBe(false);
        seen.add(name);
        expect(triangleId(ids[a]!, ids[b]!, ids[c]!)).toBe(id);
        const at = whole.get(name);
        expect(at).toBeDefined();
        expect(at!).toBeGreaterThan(lastAt);
        lastAt = at!;
      }
    }
    expect(seen.size).toBe(all.length / 3);
  });

  it("has a piece for every land id of the island, in id order", () => {
    expect([...pieces.keys()]).toEqual([...LAND_IDS]);
  });
});
