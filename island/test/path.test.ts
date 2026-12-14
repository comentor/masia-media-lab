import { flightFit, flightSampler } from "@masia-media-lab/spec";
import { describe, expect, it } from "vitest";
import { FOV_DEG, MIN_CLEARANCE_M, highestNear, islandFlight } from "../src/flight.ts";
import { flightFrames, flightKeysOf, islandGround, islandMarks, pathClearance, pathFlight } from "../src/path.ts";
import { demoWorld, groundOf } from "./fixture.ts";

const ground = groundOf(demoWorld(), "weld");
const flight = islandFlight(ground);
const keys = flightKeysOf(flight);

describe("a camera path over the island", () => {
  it("reads the island's own flight as a few dozen keys that keep every frame within the tolerance", () => {
    const frames = flightFrames(flight);
    expect(frames.frames).toHaveLength(721);
    expect(keys.keys.length).toBeGreaterThan(6);
    expect(keys.keys.length).toBeLessThan(80);
    expect(flightFit(keys, frames)).toBeLessThanOrEqual(1);
    expect(keys.keys.at(-1)!.at).toBeCloseTo(flight.spec.seconds, 6);
  });

  it("flies the keys as written, with the island's lens and a near plane from the ground under the eye", () => {
    const path = pathFlight(ground, keys);
    const at = flightSampler(keys, FOV_DEG);
    for (const t of [0, 7.3, 14.4, 20.4, 29.9]) {
      const cam = path.cameraAt(t);
      expect(cam.position).toEqual(at(t).eye);
      expect(cam.target).toEqual(at(t).look);
      expect(cam.fovDeg).toBe(FOV_DEG);
      expect(cam.near).toBeGreaterThanOrEqual(20);
      expect(cam.near).toBeLessThanOrEqual(150);
    }
    expect(path.seconds).toBe(keys.keys.at(-1)!.at);
  });

  it("finds where a path comes closest to the ground, and the own flight's keys keep the floor", () => {
    const low = pathClearance(ground, keys);
    expect(low.clearanceM).toBeGreaterThanOrEqual(MIN_CLEARANCE_M);
    const [x, , z] = low.eye;
    expect(low.clearanceM).toBeCloseTo(low.eye[1] - highestNear(ground, x, z, MIN_CLEARANCE_M), 6);

    // a key pushed into the summit is caught at that key's second
    const { marks } = islandMarks(ground);
    const summit = marks.find((m) => m.name === "summit")!.at;
    const i = Math.floor(keys.keys.length / 2);
    const sunk = { ...keys, keys: keys.keys.map((k, j) => (j === i ? { ...k, eye: [summit[0], summit[1] - 50, summit[2]] as [number, number, number] } : k)) };
    const hit = pathClearance(ground, sunk);
    expect(hit.clearanceM).toBeLessThan(0);
    expect(Math.abs(hit.t - keys.keys[i]!.at)).toBeLessThan(0.5);
  });

  it("names the summit and the centre, and says there is no inland water", () => {
    const { marks, notes } = islandMarks(ground);
    expect(marks.map((m) => m.name)).toEqual(["summit", "centre"]);
    const summit = marks[0]!.at;
    expect(summit[1]).toBeGreaterThan(marks[1]!.at[1]);
    expect(notes[0]).toMatch(/^no lake, river or other inland water/);
  });

  it("reads the same ground from a seed as the fixture does", () => {
    const g = islandGround(1, "weld");
    expect(g.w).toBe(ground.w);
    expect(g.height).toEqual(ground.height);
  });
});
