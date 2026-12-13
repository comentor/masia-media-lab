import { describe, expect, it } from "vitest";
import { seamScore, slopeBreak } from "../src/seam.ts";
import { seamCells, seamTable } from "../src/table.ts";
import { type WorldOptions, buildWorld } from "../src/world.ts";
import { WELD_STATES, payloadBuffers, viewPayload } from "../viewer/payload.ts";

// The viewer's numbers come from viewPayload (run in a web worker); the demo prints seamTable. A small world and a seed other
// than the demo's show that nothing here depends on one seed.
const SMALL: WorldOptions = { w: 320, h: 240, cellM: 60, seed: 2, level: 3, pasteHalf: 1.5, weldHalfM: 1500, fit: { aniso: 1.1, rotDeg: 10 } };
const world = buildWorld(SMALL);
const payload = viewPayload(world);

describe("viewer numbers", () => {
  it("before weld and after weld show what the seam meter returns for the same seed", () => {
    for (const state of ["before", "after"] as const) {
      const variant = WELD_STATES[state];
      const meter = seamScore(slopeBreak(world.height[variant], SMALL.cellM), world.zone);
      const row = payload.rows.find((r) => r.key === variant)!;
      expect({ max: row.max, p99: row.p99, mean: row.mean }).toEqual({ max: meter.max, p99: meter.p99, mean: meter.mean });
      expect(seamCells(row)).toMatchObject({ max: meter.max.toFixed(1), p99: meter.p99.toFixed(1), mean: meter.mean.toFixed(2) });
    }
    expect(WELD_STATES).toEqual({ before: "paste", after: "weld" });
  });

  it("shows the demo's rows: the same function, the same order, the same printed digits", () => {
    expect(payload.rows).toEqual(seamTable(world));
    expect(payload.rows.map((r) => r.label)).toEqual(["paste", "crossfade", "weld", "source A", "source B"]);
    const weld = payload.rows.find((r) => r.key === "weld")!;
    expect(seamCells(weld).texture).toBe(world.texture.weld.toFixed(2));
    expect(seamCells(payload.rows[0]!).texture).toBe("-");
  });

  it("drapes the meter's own slope-break maps and draws the world's own heights", () => {
    for (const v of ["paste", "crossfade", "weld"] as const) {
      expect(payload.breaks[v]).toEqual(world.breaks[v].data);
      expect(payload.heights[v]).toEqual(world.height[v].data);
    }
    expect(payload.zoneCells).toBe(world.scores.weld.cells);
  });

  it("hands the flight the seam's centre line, and transfers every grid once", () => {
    expect(payload.centre).toEqual(world.centre);
    const buffers = payloadBuffers(payload);
    // three heights, three slope-break maps, the mask, the zone and the centre line: nine buffers, none twice
    expect(buffers).toHaveLength(9);
    expect(new Set(buffers).size).toBe(9);
    expect(buffers).toContain(payload.centre.buffer);
  });

  it("before weld scores far above after weld: the seam shows, then it does not", () => {
    const before = payload.rows.find((r) => r.key === WELD_STATES.before)!;
    const after = payload.rows.find((r) => r.key === WELD_STATES.after)!;
    expect(before.p99).toBeGreaterThan(2 * after.p99);
  });
});
