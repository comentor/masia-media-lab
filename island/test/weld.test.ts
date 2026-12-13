import { describe, expect, it } from "vitest";
import { hashGrid } from "../src/grid.ts";
import { type WorldOptions, buildWorld } from "../src/world.ts";

// A smaller world than the demo keeps the suite fast; the same code path runs.
const SMALL: WorldOptions = { w: 320, h: 240, cellM: 60, seed: 1, level: 3, pasteHalf: 1.5, weldHalfM: 1500, fit: { aniso: 1.1, rotDeg: 10 } };
const world = buildWorld(SMALL);

describe("weld", () => {
  // builds the whole world a second time: about 7 s on a busy CI runner, over vitest's 5 s default
  it("is deterministic: same options, same hash", () => {
    const again = buildWorld(SMALL);
    expect(hashGrid(again.height.weld)).toBe(hashGrid(world.height.weld));
  }, 30_000);

  it("lowers the seam score well below the pasted seam", () => {
    const { paste, weld } = world.scores;
    expect(paste.cells).toBeGreaterThan(2000);
    expect(weld.max).toBeLessThan(0.5 * paste.max);
    expect(weld.p99).toBeLessThan(0.5 * paste.p99);
    expect(weld.p99).toBeLessThan(12);
  });

  it("band matching removes the roughness dip a plain crossfade leaves", () => {
    const { crossfade, weld } = world.texture;
    expect(crossfade).toBeLessThan(0.9);
    expect(weld).toBeGreaterThan(crossfade + 0.03);
    expect(weld).toBeGreaterThan(0.9);
    expect(weld).toBeLessThan(1.1);
  });

  it("keeps the gain inside its clip and neutral outside the seam", () => {
    let lo = Infinity;
    let hi = -Infinity;
    for (const g of world.gain.data) {
      lo = Math.min(lo, g);
      hi = Math.max(hi, g);
    }
    expect(lo).toBeGreaterThanOrEqual(0.7 - 1e-6);
    expect(hi).toBeLessThanOrEqual(1.5 + 1e-6);
    const far = world.gain.data[10 * SMALL.w + 5]!;
    expect(far).toBeCloseTo(1, 6);
  });

  it("leaves cells near water exactly as pasted (protected area, zero delta)", () => {
    let checked = 0;
    for (let i = 0; i < world.height.weld.data.length; i++) {
      if (world.mask.data[i]! > 0.5 && world.coastDist.data[i]! * SMALL.cellM < 300) {
        expect(world.height.weld.data[i]).toBe(world.height.paste.data[i]);
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(500);
    for (let i = 0; i < world.mask.data.length; i++) if (world.mask.data[i]! < 0.5) expect(world.height.weld.data[i]).toBe(0);
  });
});
