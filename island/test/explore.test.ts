import type { FlightFrames, FlightKeys } from "@masia-media-lab/spec";
import { describe, expect, it } from "vitest";
import FILM from "../flights/film.json";
import {
  AFTERBURNER,
  AFTERBURNER_RAMP_S,
  Drone,
  type Ground,
  MAX_SPEED_KMS,
  MIN_CLEARANCE_KM,
  MIN_SPEED_KMS,
  NO_INPUT,
  SEA_Y_KM,
  type V3,
  compassWord,
  cruiseSpeed,
  curvedSea,
  filmCameraAt,
  filmSeconds,
  gridHeight,
  groundAt,
  heightGridOf,
  jumpSeconds,
  latticeStep,
  lookDir,
  pickGround,
  poseLooking,
  withFilmLens,
  worldPlaces,
  yawPitchOf,
} from "../src/explore.ts";

const film = FILM as unknown as FlightFrames;

/** A mesh's positions on a square lattice: (x, f(x, z), z) for x0 .. x1, z0 .. z1, with an optional extra row off the lattice. */
function lattice(x0: number, x1: number, z0: number, z1: number, step: number, f: (x: number, z: number) => number, offRowZ?: number): Float32Array {
  const out: number[] = [];
  const zs: number[] = [];
  for (let z = z0; z <= z1 + 1e-9; z += step) zs.push(z);
  if (offRowZ !== undefined) zs.unshift(offRowZ);
  for (const z of zs) for (let x = x0; x <= x1 + 1e-9; x += step) out.push(x, f(x, z), z);
  return new Float32Array(out);
}

const near = (a: readonly number[], b: readonly number[], tol: number): void => a.forEach((v, i) => expect(Math.abs(v - b[i]!), `component ${i}: ${v} against ${b[i]}`).toBeLessThanOrEqual(tol));

describe("the ground: a world model's meshes as height grids", () => {
  it("finds a mesh's lattice and keeps each vertex's height on it", () => {
    const pos = lattice(-2, 2, -3, 1, 0.5, (x, z) => x + 10 * z);
    expect(latticeStep(pos, 3, 0)).toBe(0.5);
    const g = heightGridOf(pos);
    expect([g.x0, g.z0, g.nx, g.nz]).toEqual([-2, -3, 9, 9]);
    expect(gridHeight(g, 1, -2)).toBeCloseTo(1 - 20, 5);
    // bilinear between lattice points: the plane is exact
    expect(gridHeight(g, 0.3, -0.7)).toBeCloseTo(0.3 - 7, 5);
    expect(gridHeight(g, 2.01, 0)).toBeNull();
  });

  it("keeps a tile's rows on their lines when its edge row is cut off the lattice", () => {
    // the world model's middle tile: 0.32 km rows, its first row 0.16 km in (a clipped edge)
    const pos = lattice(-3.2, 3.2, -6.24, 0, 0.32, () => 1, -6.4);
    const g = heightGridOf(pos);
    let emptyRows = 0;
    for (let iz = 0; iz < g.nz; iz++) if (Array.from({ length: g.nx }, (_, ix) => g.h[iz * g.nx + ix]).every((v) => Number.isNaN(v))) emptyRows++;
    expect(emptyRows).toBe(0);
    expect(gridHeight(g, 0.1, -3.1)).toBeCloseTo(1, 6);
  });

  it("answers null next to a point the mesh lacks, so a coarser grid answers there", () => {
    // a 4 x 4 km tile at 2 km without its vertex at (2, 2)
    const all = lattice(0, 4, 0, 4, 1, () => 2);
    const kept: number[] = [];
    for (let i = 0; i < all.length; i += 3) if (!(all[i] === 2 && all[i + 2] === 2)) kept.push(all[i]!, all[i + 1]!, all[i + 2]!);
    const fine = heightGridOf(new Float32Array(kept), 1);
    expect(gridHeight(fine, 2, 2)).toBeNull();
    expect(gridHeight(fine, 0.5, 0.5)).toBeCloseTo(2, 6);
    const coarse = heightGridOf(lattice(-10, 10, -10, 10, 5, () => 7));
    const ground: Ground = { land: [fine, coarse], water: [] };
    expect(groundAt(ground, 2, 2)).toBeCloseTo(7, 6);
    expect(groundAt(ground, 0.5, 0.5)).toBeCloseTo(2, 6);
  });

  it("is the higher of land and water, and the curved sea where the model has neither", () => {
    const land = heightGridOf(lattice(0, 10, 0, 10, 1, (x) => x - 3));
    const water = heightGridOf(lattice(-20, 20, -20, 20, 5, () => 0));
    const g: Ground = { land: [land], water: [water] };
    expect(groundAt(g, 1, 5)).toBeCloseTo(0, 6);
    expect(groundAt(g, 8, 5)).toBeCloseTo(5, 6);
    expect(groundAt(g, 100, 0)).toBeCloseTo(SEA_Y_KM - 100 ** 2 / (2 * 6371), 9);
    expect(curvedSea(0, 0)).toBe(SEA_Y_KM);
  });

  it("picks where a ray meets the ground, to the metre", () => {
    const g: Ground = { land: [heightGridOf(lattice(-50, 50, -50, 50, 1, () => 1))], water: [] };
    const hit = pickGround(g, [0, 6, 0], [0, -0.5, -1])!;
    near(hit, [0, 1, -10], 1e-3);
    expect(pickGround(g, [0, 6, 0], [0, 0.1, -1])).toBeNull();
  });
});

describe("the camera's angles", () => {
  it("looks north at yaw 0 and east at yaw 90, and reads its angles back", () => {
    near(lookDir(0, 0), [0, 0, -1], 1e-12);
    near(lookDir(90, 0), [1, 0, 0], 1e-12);
    near(lookDir(0, 90), [0, 1, 0], 1e-12);
    const back = yawPitchOf(lookDir(217, -23));
    expect(back.yawDeg).toBeCloseTo(217, 9);
    expect(back.pitchDeg).toBeCloseTo(-23, 9);
    expect(poseLooking([0, 6, 0], [0, 6, -1])).toEqual({ eye: [0, 6, 0], yawDeg: 0, pitchDeg: 0 });
    expect([0, 44, 90, 180, 270, 337, 359].map(compassWord)).toEqual(["N", "NE", "E", "S", "W", "NW", "N"]);
  });
});

describe("the drone", () => {
  const flat = (y: number) => (): number => y;
  const fly = (d: Drone, seconds: number, input = NO_INPUT, dt = 1 / 60): void => {
    for (let t = 0; t < seconds - 1e-9; t += dt) d.step(dt, input);
  };

  it("cruises at half its height above the ground a second, between a floor and a ceiling", () => {
    expect(cruiseSpeed(1)).toBe(0.5);
    expect(cruiseSpeed(0)).toBe(MIN_SPEED_KMS);
    expect(cruiseSpeed(100)).toBe(MAX_SPEED_KMS);
    const d = new Drone({ eye: [0, 2, 0], yawDeg: 0, pitchDeg: 0 }, flat(0));
    fly(d, 3, { ...NO_INPUT, forward: 1 });
    // the velocity has eased to the cruise speed at 2 km up: 1 km/s, northward
    expect(d.speed).toBeCloseTo(1, 2);
    expect(d.vel[2]).toBeLessThan(0);
    expect(d.pose.eye[1]).toBeCloseTo(2, 9);
  });

  it("goes eight times faster on the afterburner once it has ramped in", () => {
    const d = new Drone({ eye: [0, 0.2, 0], yawDeg: 90, pitchDeg: 0 }, flat(0));
    fly(d, AFTERBURNER_RAMP_S + 3, { ...NO_INPUT, forward: 1, boost: true });
    expect(d.speed).toBeCloseTo(AFTERBURNER * cruiseSpeed(0.2), 2);
    expect(d.vel[0]).toBeGreaterThan(0);
  });

  it("never goes under the ground: diving into a hill leaves it 30 m above it", () => {
    const hill = (x: number, z: number): number => Math.max(0, 3 - Math.hypot(x, z + 5) * 0.5);
    const d = new Drone({ eye: [0, 4, 0], yawDeg: 0, pitchDeg: -40 }, hill);
    let lowest = Infinity;
    for (let i = 0; i < 600; i++) {
      d.step(1 / 60, { ...NO_INPUT, forward: 1, up: -1, boost: true });
      lowest = Math.min(lowest, d.clearance);
    }
    expect(lowest).toBeGreaterThanOrEqual(MIN_CLEARANCE_KM - 1e-9);
    // put under the ground, it is lifted at once
    const under = new Drone({ eye: [0, -1, -5], yawDeg: 0, pitchDeg: 0 }, hill);
    expect(under.clearance).toBeCloseTo(MIN_CLEARANCE_KM, 9);
  });

  it("coasts when let go and stands still in the end; Space brakes harder", () => {
    const coast = new Drone({ eye: [0, 1, 0], yawDeg: 0, pitchDeg: 0 }, flat(0));
    fly(coast, 2, { ...NO_INPUT, forward: 1 });
    const brake = new Drone({ eye: [0, 1, 0], yawDeg: 0, pitchDeg: 0 }, flat(0));
    fly(brake, 2, { ...NO_INPUT, forward: 1 });
    fly(coast, 0.5);
    fly(brake, 0.5, { ...NO_INPUT, brake: true });
    expect(brake.speed).toBeLessThan(coast.speed / 3);
    fly(coast, 10);
    expect(coast.speed).toBe(0);
  });

  it("turns with the arrows (or the stick), the pitch held short of straight up", () => {
    const d = new Drone({ eye: [0, 1, 0], yawDeg: 0, pitchDeg: 0 }, flat(0));
    fly(d, 1, { ...NO_INPUT, yaw: 1 });
    expect(d.pose.yawDeg).toBeCloseTo(70, 6);
    fly(d, 5, { ...NO_INPUT, pitch: 1 });
    expect(d.pose.pitchDeg).toBe(85);
  });

  it("flies a jump in the seconds its distance gives, over the hills, and a key takes over", () => {
    expect(jumpSeconds(0)).toBe(1.5);
    expect(jumpSeconds(100)).toBeCloseTo(1.2 + 0.8 * Math.log(101), 9);
    expect(jumpSeconds(1e9)).toBe(9);
    const d = new Drone({ eye: [0, 6, 0], yawDeg: 0, pitchDeg: 0 }, flat(0));
    const to = poseLooking([10, 2, -40], [10, 1, -45]);
    const s = d.jumpTo(to);
    expect(s).toBeCloseTo(jumpSeconds(Math.hypot(10, 4, 40)), 9);
    let highest = 0;
    for (let t = 0; t < s + 0.1; t += 1 / 60) {
      d.step(1 / 60, NO_INPUT);
      highest = Math.max(highest, d.pose.eye[1]);
    }
    expect(d.jumping).toBe(false);
    near(d.pose.eye, to.eye, 1e-9);
    expect(highest).toBeGreaterThan(6);
    d.jumpTo(poseLooking([0, 6, 0], [0, 6, -1]));
    d.step(1 / 60, { ...NO_INPUT, forward: 1 });
    expect(d.jumping).toBe(false);
  });
});

describe("the film's flight and the places", () => {
  it("is the film's frames at their times, blended between them", () => {
    expect(film.frames).toHaveLength(900);
    expect(filmSeconds(film)).toBeCloseTo(899 / 30, 3);
    for (const i of [0, 60, 165, 270, 390, 450, 600, 899]) {
      const c = filmCameraAt(film, film.frames[i]!.t);
      expect(c.frame).toBe(i);
      near(c.eye, film.frames[i]!.eye, 1e-9);
      near(c.look, film.frames[i]!.look, 1e-9);
      expect(c.fovDeg).toBe(film.frames[i]!.fovDeg);
      expect(c.shiftY).toBe(-0.04);
    }
    const a = film.frames[100]!;
    const b = film.frames[101]!;
    const mid = filmCameraAt(film, (a.t + b.t) / 2);
    near(mid.eye, a.eye.map((v, i) => (v + b.eye[i]!) / 2), 1e-6);
  });

  it("names its places from the data: the flight's ends, its landfall, the peaks and the lakes", () => {
    // a sea at 0 with an island north of z = -30 whose top is a cone at (5, -60)
    const land = heightGridOf(lattice(-40, 40, -120, 2, 1, (x, z) => (z < -30 ? Math.max(0.05, 4 - 0.15 * Math.hypot(x - 5, z + 60)) : -0.5)));
    const near1 = heightGridOf(lattice(-10, 10, -50, -20, 0.5, (x, z) => (z < -30 ? Math.max(0.05, 4 - 0.15 * Math.hypot(x - 5, z + 60)) + (Math.abs(x + 3) < 0.6 && Math.abs(z + 40) < 0.6 ? 2.5 : 0) : -0.5)));
    const lakes = heightGridOf(lattice(14, 16, -38, -36, 0.5, () => 0.6));
    const sea = heightGridOf(lattice(-200, 200, -200, 200, 10, () => SEA_Y_KM));
    const g: Ground = { land: [near1, land], water: [sea, lakes] };
    const places = worldPlaces(film, g, near1, lakes);
    expect(places.map((p) => p.id)).toEqual(["film-start", "coast", "window-peak", "lakes", "summit", "film-end"]);
    const by = Object.fromEntries(places.map((p) => [p.id, p]));
    near(by["film-start"]!.at, film.frames[0]!.eye, 0);
    near(by["film-end"]!.at, film.frames[899]!.eye, 0);
    // the first frame whose eye is over land: the island starts north of z = -30, its shore inside the half-kilometre cell there (frames are 0.11 km apart)
    const landfall = Number(/frame (\d+)/.exec(by["coast"]!.note)![1]);
    expect(film.frames[landfall]!.eye[2]).toBeLessThan(-30);
    expect(film.frames[landfall]!.eye[2]).toBeGreaterThan(-30.7);
    expect(film.frames[landfall - 1]!.eye[2]).toBeGreaterThan(-30.5);
    near(by["coast"]!.pose.eye, film.frames[landfall]!.eye, 0);
    near([by["window-peak"]!.at[0], by["window-peak"]!.at[2]], [-3, -40], 0.5);
    near(by["summit"]!.at, [5, 4, -60], 1e-6);
    near(by["lakes"]!.at, [15, 0.6, -37], 1e-6);
    // every place's camera looks at its point and stands clear of the ground
    for (const p of places.slice(2, 5)) {
      const d: V3 = [p.at[0] - p.pose.eye[0], p.at[1] - p.pose.eye[1], p.at[2] - p.pose.eye[2]];
      expect(yawPitchOf(d).yawDeg).toBeCloseTo(p.pose.yawDeg, 6);
      expect(p.pose.eye[1] - groundAt(g, p.pose.eye[0], p.pose.eye[2])).toBeGreaterThanOrEqual(0.3 - 1e-9);
    }
  });

  it("gives a recording the film's lens: the field of view on the first key and the shift", () => {
    const keys: FlightKeys = { version: 1, scene: "island", interpolation: "hermite", keys: [{ at: 0, eye: [0, 1, 0], look: [0, 1, -1] }, { at: 1, eye: [0, 1, -1], look: [0, 1, -2] }] };
    const lensed = withFilmLens(keys, 58.7155, -0.04);
    expect(lensed.keys[0]!.fovDeg).toBe(58.7155);
    expect(lensed.keys[1]!.fovDeg).toBeUndefined();
    expect(lensed.shiftY).toBe(-0.04);
    expect(withFilmLens(keys, 50, 0).shiftY).toBeUndefined();
  });
});
