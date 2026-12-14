import { describe, expect, it } from "vitest";
import { ISLAND_FLIGHT } from "../src/flight.ts";
import { ISLAND_DEFAULTS, IslandParamsSchema, islandParams } from "../src/params.ts";
import { flightEndsAt, flightSecond } from "../src/scene.ts";

describe("the island layer's params", () => {
  it("has a default for every knob: the film's scene 7, the welded ground of seed 1", () => {
    expect(ISLAND_DEFAULTS).toEqual({ seed: 1, weld: "weld", startS: 0, speed: 0.95, path: "" });
  });

  it("holds numbers, strings and booleans only, so a layer can carry them flat", () => {
    for (const v of Object.values(ISLAND_DEFAULTS)) expect(["number", "string", "boolean"]).toContain(typeof v);
  });

  it("refuses an unknown knob, a fractional seed, a ground it does not build and a flight second past the end", () => {
    expect(() => islandParams({ camDist: 3 })).toThrow();
    expect(() => islandParams({ seed: 1.5 })).toThrow();
    expect(() => islandParams({ weld: "glue" })).toThrow();
    expect(() => islandParams({ startS: ISLAND_FLIGHT.seconds + 1 })).toThrow();
    expect(() => islandParams({ speed: 0 })).toThrow();
  });

  it("leaves timeOffsetMs to the film spec", () => {
    expect(Object.keys(IslandParamsSchema.shape)).not.toContain("timeOffsetMs");
  });

  it("gives every knob a title and a group for an editor, and a unit where it has one", () => {
    for (const [k, field] of Object.entries(IslandParamsSchema.shape)) {
      const meta = field.meta() as { title?: string; group?: string } | undefined;
      expect(meta?.title, k).toBeTruthy();
      expect(["World", "Flight"], k).toContain(meta?.group);
    }
    expect(IslandParamsSchema.shape.startS.meta()).toMatchObject({ title: "Start at", unit: "s", group: "Flight" });
  });
});

describe("the flight second of a layer second", () => {
  it("starts at startS and runs at speed", () => {
    expect(flightSecond({ startS: 0, speed: 1 }, 0)).toBe(0);
    expect(flightSecond({ startS: 4, speed: 2 }, 3)).toBe(10);
  });

  it("holds the first view before the layer starts and the last view after the flight ends", () => {
    expect(flightSecond({ startS: 2, speed: 1 }, -5)).toBe(2);
    expect(flightSecond({ startS: 0, speed: 1 }, 999)).toBe(ISLAND_FLIGHT.seconds);
  });

  it("ends the flight with the film's scene 7 at the default speed", () => {
    expect(flightEndsAt(ISLAND_DEFAULTS)).toBeCloseTo(31.58, 1);
    expect(flightSecond(ISLAND_DEFAULTS, flightEndsAt(ISLAND_DEFAULTS))).toBe(ISLAND_FLIGHT.seconds);
  });
});
