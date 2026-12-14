import { describe, expect, it } from "vitest";
import { type ForestFigures, SLIDER_OFFSETS, describeFigures, forestFigures } from "../src/forest-figures.ts";
import { demoWorld } from "./fixture.ts";

// The README quotes these numbers; `pnpm --filter @masia-media-lab/island forest-figures` prints them from the same function. Each
// is held to a bound a little around what the code gives on the demo's world (seed 1), not to the printed digits: a change to the
// field that moves one past its bound fails here, and the README is then to be read again off the command.

const f: ForestFigures = forestFigures(demoWorld());
const near = (got: number, want: number, tol: number): void => expect(Math.abs(got - want), `${got} against ${want}`).toBeLessThanOrEqual(tol);

describe("the forest figures the README quotes", () => {
  it("count the land and the cells the id mask calls a forest", () => {
    near(f.landCells, 101_470, 1_000);
    near(f.forestIdCells, 51_267, 1_000);
    expect(f.forestIdCells).toBeLessThan(f.landCells);
  });

  it("share the land among the modes at the slider's ends and at the film's placement, by the field and by the bands", () => {
    const want = {
      "-6": { field: [84.8, 4.5, 4.3, 6.4], bands: [76.9, 3.5, 3.7, 15.9] },
      "0": { field: [51.4, 5.1, 6.0, 37.5], bands: [39.6, 5.2, 5.6, 49.6] },
      "6": { field: [16.8, 4.1, 5.0, 74.2], bands: [9.3, 3.5, 3.7, 83.5] },
    } as const;
    expect(f.shares.map((s) => s.offsetKm)).toEqual([-6, 0, 6]);
    for (const s of f.shares) {
      const w = want[String(s.offsetKm) as keyof typeof want];
      s.field.forEach((v, k) => near(v, w.field[k]!, 1));
      s.bands.forEach((v, k) => near(v, w.bands[k]!, 1));
      near(
        s.field.reduce((a, b) => a + b, 0),
        100,
        1e-6,
      );
    }
  });

  it("show the field's borders following the ground and the bands' not", () => {
    near(f.landRows, 360, 5);
    near(f.mixedRows.field, 116, 10);
    expect(f.mixedRows.bands).toBe(0);
    near(f.disagree, 0.219, 0.02);
  });

  it("slide a little at a time, and only towards colder", () => {
    expect(f.stepChange.field.max).toBeLessThan(0.03);
    near(f.stepChange.field.mean, 0.017, 0.004);
    expect(f.stepChange.bands.max).toBeLessThan(0.03);
    near(f.stepChange.bands.mean, 0.017, 0.004);
    expect(f.backwards).toBe(0);
  });

  it("follow the weld ground on about a per cent of the land", () => {
    near(f.pasteVsWeld, 0.01, 0.004);
  });

  it("keep the modes in order for neighbouring cells: at every offset on the weld and the crossfade, and on the hard paste except at its cliff", () => {
    const { paste, crossfade, weld } = f.order.ground;
    expect(f.order.pairs).toBeGreaterThan(f.landCells);
    for (const ground of [paste, crossfade, weld]) expect(ground.skipsAtFilm).toBe(0);
    for (const ground of [crossfade, weld]) {
      expect(ground.skipPairs).toBe(0);
      expect(ground.offsetsWithSkips).toBe(0);
    }
    // the paste's join is a cliff: the pairs that skip a mode are there, in the seam zone, on slopes far steeper than the land's
    expect(paste.skipPairs).toBeGreaterThan(0);
    expect(paste.skipPairsInSeamZone).toBe(paste.skipPairs);
    expect(paste.skipSlopeDeg).toBeGreaterThan(2 * paste.landSlopeDeg);
    expect(paste.worstShare).toBeLessThan(0.0005);
    expect(paste.offsetsWithSkips).toBeLessThan(SLIDER_OFFSETS.length);
  });

  it("describes itself in lines, one per figure, and times itself without asserting the time", () => {
    expect(f.timingsMs.noise).toBeGreaterThan(0);
    expect(f.timingsMs.fill).toBeGreaterThan(0);
    expect(describeFigures(f).split("\n").length).toBeGreaterThan(10);
  });
});
