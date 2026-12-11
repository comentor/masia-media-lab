import { describe, expect, it } from "vitest";
import { hashGrid } from "../src/grid.ts";
import { ALPS_B, ALPS_LIKE, synthTerrain } from "../src/terrain.ts";

describe("seeded terrain", () => {
  it("same seed gives the same hash, a different seed a different one", () => {
    const a1 = hashGrid(synthTerrain(96, 64, ALPS_LIKE));
    const a2 = hashGrid(synthTerrain(96, 64, ALPS_LIKE));
    const b = hashGrid(synthTerrain(96, 64, { ...ALPS_LIKE, seed: ALPS_LIKE.seed + 1 }));
    expect(a1).toBe(a2);
    expect(a1).not.toBe(b);
  });

  it("matches the pinned hash (integer-only noise is identical on every machine)", () => {
    expect(hashGrid(synthTerrain(64, 48, ALPS_LIKE))).toMatchInlineSnapshot(`"8a453b23a132db31da0e58dd7305866861f245756ffb4bbad4be89dcf904f3b0"`);
  });

  it("puts the two sources at different levels, so a naive paste has a step", () => {
    const mean = (spec: typeof ALPS_LIKE) => {
      const g = synthTerrain(128, 96, spec);
      return g.data.reduce((s, v) => s + v, 0) / g.data.length;
    };
    expect(mean(ALPS_B) - mean(ALPS_LIKE)).toBeGreaterThan(200);
  });
});
