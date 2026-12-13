import { describe, expect, it } from "vitest";
import { FOREST_RGB, ID, cellIds } from "../src/classes.ts";
import {
  FILM_COLD_FIELD,
  FOREST_BASE_KM,
  FOREST_MODES,
  FOREST_NOISE_SEED,
  FOREST_VIEW,
  type ForestView,
  coldField,
  forestFill,
  forestGrid,
  forestMode,
  forestNoise,
  forestShares,
} from "../src/field.ts";
import { SLIDER_OFFSETS } from "../src/forest-figures.ts";
import { fbm } from "../src/noise.ts";
import type { VariantName } from "../src/world.ts";
import { Miniature, srgbToLinear } from "../viewer/miniature.ts";
import { viewPayload } from "../viewer/payload.ts";
import { demoWorld } from "./fixture.ts";

// The forest view colours the ground by forest mode from the cold field. These tests hold it to the field's own functions on the
// demo's world: the colours the viewer puts on a cell are the colour of `forestMode(coldField(...))` for that cell, worked out
// again here from the field's pieces, and the control pack's ids are read through the same function.

/** Measured on the demo's world: the largest share of the land that changes mode in one 0.1 km step over the whole sweep is 2.3 per cent (field) and 2.0 (bands); the bound is twice that. */
const MAX_STEP_CHANGE = 0.05;
/** Measured: 116 of the island's 360 land rows hold more than one mode under the field, and the two rules read 21.9 per cent of the land differently. */
const MIN_MIXED_ROWS = 60;
const MIN_DISAGREE = 0.15;

const world = demoWorld();
const { w, h, cellM } = world.opts;
const frame = { w, h, cellM };
const mask = world.mask.data;
const landCells = mask.reduce((n, m) => n + (m > 0.5 ? 1 : 0), 0);
const noise = forestNoise(w, h);
const payload = viewPayload(world);

const modesOf = (variant: VariantName, view: ForestView): Uint8Array => {
  const out = new Uint8Array(w * h);
  forestFill(frame, mask, world.height[variant].data, noise, view, out);
  return out;
};

/** How many land cells are in a different mode in `a` and in `b`, as a fraction of the land. */
const changed = (a: Uint8Array, b: Uint8Array): number => {
  let n = 0;
  for (let i = 0; i < a.length; i++) if (mask[i]! > 0.5 && a[i] !== b[i]) n++;
  return n / landCells;
};

/** What the field says about one cell, from the field's pieces alone (not through `forestFill`). */
function modeFromField(x: number, y: number, ground: ArrayLike<number>, view: ForestView): number {
  const i = y * w + x;
  const yKm = FOREST_BASE_KM + ((h - 1 - y) * cellM) / 1000 + view.coldKm;
  const n = 2 * fbm(x / 22, y / 22, FOREST_NOISE_SEED, 4) - 1;
  const s = view.bands ? coldField(yKm, FILM_COLD_FIELD.hRef, 0) : coldField(yKm, ground[i]! / 1000, n);
  return FOREST_MODES.indexOf(forestMode(s));
}

describe("one function for which cell is which forest", () => {
  it("fills the film's own placement exactly as forestGrid does, cell for cell", () => {
    for (const variant of ["paste", "weld"] as const) {
      const { mode } = forestGrid(world, variant);
      expect(modesOf(variant, FOREST_VIEW)).toEqual(Uint8Array.from(mode.data));
    }
  });

  it("is the pack's forest ids: every cell the id mask calls a forest is the mode the viewer colours it", () => {
    const ids = cellIds(world, "weld");
    const viewer = modesOf("weld", FOREST_VIEW);
    let forest = 0;
    let wrong = 0;
    for (let i = 0; i < ids.length; i++) {
      if (ids[i]! < ID.broadleaf || ids[i]! >= ID.broadleaf + FOREST_MODES.length) continue;
      forest++;
      if (viewer[i] !== ids[i]! - ID.broadleaf + 1) wrong++;
    }
    expect(wrong).toBe(0);
    // the mask keeps the shore and the seam apart from the forest, so it holds some of the land (51 per cent on the demo's island), not all of it
    expect(forest).toBeGreaterThan(0.4 * landCells);
    expect(forest).toBeLessThan(landCells);
  });

  it("gives sea no mode and every land cell one of the four", () => {
    const modes = modesOf("paste", FOREST_VIEW);
    for (let i = 0; i < modes.length; i++) expect(modes[i]! > 0).toBe(mask[i]! > 0.5);
    const shares = forestShares(modes);
    expect(shares.length).toBe(FOREST_MODES.length);
    expect(shares.reduce((a, b) => a + b, 0)).toBe(landCells);
  });
});

describe("the field's borders", () => {
  // Modes are ordered slices of one value, so two land cells side by side differ by at most one step along the order unless
  // the value itself jumps between them: the border of broadleaf and conifer would then have no mixed between them.
  /** The land cell pairs (side by side) of a mode grid, and how many of them are more than one mode apart. */
  const skips = (modes: Uint8Array): { pairs: number; skips: number } => {
    let pairs = 0;
    let n = 0;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        if (mask[i]! <= 0.5) continue;
        for (const j of [x + 1 < w ? i + 1 : -1, y + 1 < h ? i + w : -1]) {
          if (j < 0 || mask[j]! <= 0.5) continue;
          pairs++;
          if (Math.abs(modes[i]! - modes[j]!) > 1) n++;
        }
      }
    }
    return { pairs, skips: n };
  };

  it("keep the order at the film's placement: no land cell touches a mode more than one step from its own", () => {
    const { pairs, skips: n } = skips(modesOf("paste", FOREST_VIEW));
    expect(pairs).toBeGreaterThan(landCells);
    expect(n).toBe(0);
  });

  it("keep it at every offset of the slider (0.1 km steps) on the weld ground, which has no cliff at the seam", () => {
    // The hard paste does: its join is a cliff, and the figures test (forest-figures.test.ts) bounds the pairs it breaks the order at.
    let broken = 0;
    for (const coldKm of SLIDER_OFFSETS) broken += skips(modesOf("weld", { coldKm, bands: false })).skips;
    expect(broken).toBe(0);
  });
});

describe("the viewer's colours", () => {
  // A view each way, at an offset that is not zero, so a colour that ignored the offset would fail.
  const views: ForestView[] = [
    { coldKm: 0, bands: false },
    { coldKm: 2.5, bands: false },
    { coldKm: -3.2, bands: true },
  ];

  it("are the forest mode's colour on every land cell, and the tint is left on the sea", () => {
    const mini = new Miniature(payload, "paste");
    const tint = Float32Array.from(mini.vertexColours);
    for (const view of views) {
      mini.setForest(view);
      const colours = mini.vertexColours;
      const ground = payload.heights.paste;
      let wrong = 0;
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const i = y * w + x;
          const got = [colours[3 * i]!, colours[3 * i + 1]!, colours[3 * i + 2]!];
          let want: number[];
          if (mask[i]! <= 0.5) want = [tint[3 * i]!, tint[3 * i + 1]!, tint[3 * i + 2]!];
          else {
            const [r, g, b] = FOREST_RGB[modeFromField(x, y, ground, view)]!;
            want = [srgbToLinear(r), srgbToLinear(g), srgbToLinear(b)];
          }
          // the buffer is Float32, so the colours agree to that precision
          if (got.some((v, c) => Math.abs(v - want[c]!) > 1e-6)) wrong++;
        }
      }
      expect(wrong, `bands ${view.bands}, offset ${view.coldKm}`).toBe(0);
    }
  });

  it("count the land per mode as the colours show it, and put the tint back when the view is off", () => {
    const mini = new Miniature(payload, "paste");
    const tint = Float32Array.from(mini.vertexColours);
    expect(mini.forestCells).toBeNull();
    mini.setForest({ coldKm: 1, bands: false });
    expect(mini.forestCells).toEqual(forestShares(modesOf("paste", { coldKm: 1, bands: false })));
    mini.setForest(null);
    expect(mini.forestCells).toBeNull();
    expect(mini.vertexColours).toEqual(tint);
  });

  it("read the field once for a change of look, however many things the change turns on or off", () => {
    const mini = new Miniature(payload, "paste");
    expect(mini.forestFills).toBe(0);
    // the heat off and the forest on, in the one call the page makes for a click on the forest box
    mini.setLook(false, { coldKm: 1, bands: false });
    expect(mini.forestFills).toBe(1);
    // the slider's step: the forest stays on, the offset moves
    mini.setLook(false, { coldKm: 1.1, bands: false });
    expect(mini.forestFills).toBe(2);
    // the heat on takes the ground from the forest: no field is read for it
    mini.setLook(true, null);
    expect(mini.forestFills).toBe(2);
    expect(mini.forestCells).toBeNull();
    // the weld's heights replace the paste's: one fill, for the variant showing
    mini.setLook(false, FOREST_VIEW);
    mini.setVariant("weld");
    expect(mini.forestFills).toBe(4);
  });

  it("follow the weld variant showing, as the field reads the ground's height, and agree with the pack's ids on the weld", () => {
    const mini = new Miniature(payload, "paste");
    mini.setForest(FOREST_VIEW);
    mini.setVariant("weld");
    const ids = cellIds(world, "weld");
    const colours = mini.vertexColours;
    let forest = 0;
    let wrong = 0;
    for (let i = 0; i < ids.length; i++) {
      if (ids[i]! < ID.broadleaf || ids[i]! > ID.bare) continue;
      forest++;
      const [r, g, b] = FOREST_RGB[ids[i]! - ID.broadleaf]!;
      const want = [srgbToLinear(r), srgbToLinear(g), srgbToLinear(b)];
      if (want.some((v, c) => Math.abs(colours[3 * i + c]! - v) > 1e-6)) wrong++;
    }
    expect(forest).toBeGreaterThan(0);
    expect(wrong).toBe(0);
  });

  it("paint each mode with the colour the id legend gives it", () => {
    expect(FOREST_RGB.length).toBe(FOREST_MODES.length);
    expect(new Set(FOREST_RGB.map((c) => c.join())).size).toBe(FOREST_MODES.length);
  });
});

describe("sliding the field", () => {
  // The offset, in km, added to the northing. Steps of 0.1 km across the slider's range of 6 km either way.
  const OFFSETS = Array.from({ length: 121 }, (_, k) => (k - 60) / 10);

  it("only ever moves a cell towards colder as the offset grows: no cell goes back, so no border flickers", () => {
    for (const bands of [false, true]) {
      let prev = modesOf("paste", { coldKm: OFFSETS[0]!, bands });
      for (const coldKm of OFFSETS.slice(1)) {
        const cur = modesOf("paste", { coldKm, bands });
        let back = 0;
        for (let i = 0; i < cur.length; i++) if (mask[i]! > 0.5 && cur[i]! < prev[i]!) back++;
        expect(back, `at ${coldKm} km (bands ${bands})`).toBe(0);
        prev = cur;
      }
    }
  });

  it("moves each border a little at a time: a 0.1 km step changes a small share of the land, never a patch", () => {
    for (const bands of [false, true]) {
      let prev = modesOf("paste", { coldKm: OFFSETS[0]!, bands });
      let worst = 0;
      for (const coldKm of OFFSETS.slice(1)) {
        const cur = modesOf("paste", { coldKm, bands });
        worst = Math.max(worst, changed(prev, cur));
        prev = cur;
      }
      expect(worst, `bands ${bands}`).toBeLessThan(MAX_STEP_CHANGE);
    }
  });

  it("changes the shares from one end of the slider to the other, from warmer forest to colder", () => {
    const warm = forestShares(modesOf("paste", { coldKm: -6, bands: false }));
    const film = forestShares(modesOf("paste", FOREST_VIEW));
    const cold = forestShares(modesOf("paste", { coldKm: 6, bands: false }));
    expect(warm[0]!).toBeGreaterThan(film[0]!);
    expect(film[0]!).toBeGreaterThan(cold[0]!);
    expect(warm[3]!).toBeLessThan(film[3]!);
    expect(film[3]!).toBeLessThan(cold[3]!);
  });
});


describe("the naive alternative", () => {
  const field = modesOf("paste", FOREST_VIEW);
  const bands = modesOf("paste", { coldKm: 0, bands: true });

  it("is hard latitude bands: one mode along a whole row of the grid", () => {
    for (let y = 0; y < h; y++) {
      const seen = new Set<number>();
      for (let x = 0; x < w; x++) if (mask[y * w + x]! > 0.5) seen.add(bands[y * w + x]!);
      expect(seen.size, `row ${y}`).toBeLessThanOrEqual(1);
    }
  });

  it("is not what the field does: the field's borders follow the noise and the height, so a row holds more than one mode", () => {
    let rows = 0;
    for (let y = 0; y < h; y++) {
      const seen = new Set<number>();
      for (let x = 0; x < w; x++) if (mask[y * w + x]! > 0.5) seen.add(field[y * w + x]!);
      if (seen.size > 1) rows++;
    }
    expect(rows).toBeGreaterThan(MIN_MIXED_ROWS);
    expect(changed(field, bands)).toBeGreaterThan(MIN_DISAGREE);
  });
});

