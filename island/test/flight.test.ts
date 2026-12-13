import { describe, expect, it } from "vitest";
import { gridPoint } from "../viewer/mesh.ts";
import {
  FAR_M, FOV_DEG, ISLAND_FLIGHT, MIN_CLEARANCE_M, type FlightCamera, type FlightGround, type Vec3, islandFlight, landmarks, surfaceAt,
} from "../src/flight.ts";
import { WATER_M } from "../src/world.ts";
import { demoWorld, groundOf } from "./fixture.ts";

const world = demoWorld();
const ground = groundOf(world, "weld");
const flight = islandFlight(ground);

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const len = (a: Vec3): number => Math.hypot(a[0], a[1], a[2]);
const deg = (r: number): number => (r * 180) / Math.PI;
/** Yaw (from north, towards east) and pitch of where the camera looks, degrees. North is -z. */
const aim = (c: FlightCamera): { yaw: number; pitch: number } => {
  const d = sub(c.target, c.position);
  return { yaw: deg(Math.atan2(d[0], -d[2])), pitch: deg(Math.atan2(d[1], Math.hypot(d[0], d[2]))) };
};
const wrap = (a: number): number => ((((a + 180) % 360) + 360) % 360) - 180;

/** Every 1/48 s of the flight: twice the frame rate, so a step between two frames is seen at its midpoint too. */
const times = Array.from({ length: ISLAND_FLIGHT.seconds * 48 + 1 }, (_, i) => i / 48);

describe("the flight is a pure function of time", () => {
  it("has 720 frames: 30 s at 24 fps, frame i at i / 24 s", () => {
    expect(flight.frames).toBe(720);
    expect(flight.spec).toEqual({ seconds: 30, fps: 24, sigmaS: 0.4 });
    expect(flight.frameTime(0)).toBe(0);
    expect(flight.frameTime(24)).toBe(1);
    expect(flight.frameTime(719)).toBeCloseTo(719 / 24, 12);
  });

  it("gives the same camera for the same time, in any order, from a second flight built from the same ground", () => {
    const again = islandFlight(groundOf(demoWorld(), "weld"));
    const order = [29.9, 0, 14.3, 7.7, 0.01, 22, 14.3];
    for (const t of order) {
      expect(flight.cameraAt(t)).toEqual(again.cameraAt(t));
      expect(flight.cameraAt(t)).toEqual(flight.cameraAt(t));
    }
    expect(flight.beats).toEqual(again.beats);
    expect(flight.keys).toEqual(again.keys);
  });

  it("holds the first camera before 0 and the last after the end, and has no jump anywhere", () => {
    expect(flight.cameraAt(-5)).toEqual(flight.cameraAt(0));
    expect(flight.cameraAt(99)).toEqual(flight.cameraAt(30));
    // continuity: 1/48 s steps are small next to the fastest the route goes
    let prev = flight.cameraAt(0);
    for (const t of times.slice(1)) {
      const c = flight.cameraAt(t);
      expect(len(sub(c.position, prev.position)) * 48).toBeLessThan(6000);
      prev = c;
    }
  });

  it("uses the city's lens: 35 mm on a 24 mm sensor", () => {
    expect(FOV_DEG).toBeCloseTo(37.85, 2);
    for (const t of [0, 10, 30]) expect(flight.cameraAt(t).fovDeg).toBe(FOV_DEG);
  });
});

describe("the route is low and close over the relief", () => {
  it("keeps the eye clear of the ground around it by at least the floor, all the way", () => {
    for (const t of times) {
      const c = flight.cameraAt(t);
      expect(c.clearanceM, `t=${t}`).toBeGreaterThanOrEqual(MIN_CLEARANCE_M - 0.5);
    }
  });

  it("agrees with a sampling of the surface itself: no sampled point within 250 m of the eye reaches it", () => {
    // an independent measurement: the exact triangulated surface (surfaceAt), on rings round the eye, not the grid points the route used
    let worst = Infinity;
    for (const t of times) {
      const c = flight.cameraAt(t);
      let top = WATER_M;
      for (let r = 0; r <= 250; r += 50) {
        for (let k = 0; k < 16; k++) {
          const a = (k * Math.PI) / 8;
          top = Math.max(top, surfaceAt(ground, c.position[0] + r * Math.cos(a), c.position[2] + r * Math.sin(a)));
        }
      }
      worst = Math.min(worst, c.position[1] - top);
    }
    expect(worst).toBeGreaterThanOrEqual(MIN_CLEARANCE_M - 1);
  });

  it("flies low: a few hundred metres over the ground for most of the route, and above the island's highest point only over the summit and the pull-out", () => {
    const peak = world.height.weld.data.reduce((m, v) => Math.max(m, v), 0);
    expect(peak).toBeGreaterThan(2000);
    const above = times.filter((t) => flight.cameraAt(t).position[1] > peak);
    // it is not above the peak's height until the last stretch of the route, the climb over the summit
    expect(Math.min(...above)).toBeGreaterThan(flight.beats.find((b) => b.id === "seam")!.at);
    // height over the surface straight below the eye: about 480 m in the median, 80 m at the lowest (the clearance floor), 11 km in the pull-out
    const agl = times.map((t) => {
      const c = flight.cameraAt(t);
      return c.position[1] - surfaceAt(ground, c.position[0], c.position[2]);
    });
    const sorted = [...agl].sort((a, b) => a - b);
    expect(sorted[sorted.length >> 1]!).toBeLessThan(800);
    // everything before the pull-out's climb (the first 21 s) stays under 1.2 km over the ground
    const climb = flight.beats.find((b) => b.id === "summit")!.at + 1;
    const before = agl.filter((_, i) => times[i]! <= climb);
    expect(Math.max(...before)).toBeLessThan(1200);
  });

  it("looks where it flies: the aim is on the ground and the pitch and turn rates stay gentle", () => {
    let prev = aim(flight.cameraAt(0));
    let maxYaw = 0;
    let maxPitch = 0;
    for (const t of times.slice(1)) {
      const c = flight.cameraAt(t);
      const a = aim(c);
      maxYaw = Math.max(maxYaw, Math.abs(wrap(a.yaw - prev.yaw)) * 48);
      maxPitch = Math.max(maxPitch, Math.abs(a.pitch - prev.pitch) * 48);
      expect(a.pitch).toBeGreaterThan(-40);
      expect(a.pitch).toBeLessThan(20);
      prev = a;
    }
    expect(maxYaw).toBeLessThan(35); // degrees per second; one run measures about 20
    expect(maxPitch).toBeLessThan(20); // about 10
  });

  it("covers a path of tens of kilometres at up to a few km/s, mostly slower", () => {
    let dist = 0;
    let maxSpeed = 0;
    let prev = flight.cameraAt(0);
    for (const t of times.slice(1)) {
      const c = flight.cameraAt(t);
      const d = len(sub(c.position, prev.position));
      dist += d;
      maxSpeed = Math.max(maxSpeed, d * 48);
      prev = c;
    }
    expect(dist).toBeGreaterThan(30_000);
    expect(dist).toBeLessThan(80_000);
    expect(maxSpeed).toBeLessThan(6000);
  });

  it("sets near and far so nothing solid is cut: near under half the clearance, far past the whole island", () => {
    for (const t of times) {
      const c = flight.cameraAt(t);
      expect(c.near).toBeGreaterThanOrEqual(20);
      expect(c.near).toBeLessThanOrEqual(150);
      expect(c.near).toBeLessThanOrEqual(0.5 * Math.max(c.clearanceM, 40) + 1e-9);
      expect(c.far).toBe(FAR_M);
      expect(c.distance).toBeCloseTo(len(sub(c.target, c.position)), 6);
    }
  });
});

describe("the six beats", () => {
  it("are named, in order, each with a window inside the flight and a frame that is that moment", () => {
    expect(flight.beats.map((b) => b.id)).toEqual(["approach", "shore", "forest", "seam", "summit", "pullout"]);
    let last = -1;
    for (const b of flight.beats) {
      expect(b.start).toBeGreaterThanOrEqual(0);
      expect(b.end).toBeLessThanOrEqual(flight.spec.seconds);
      expect(b.start).toBeLessThanOrEqual(b.at);
      expect(b.at).toBeLessThanOrEqual(b.end);
      expect(b.frameAt).toBe(Math.round(b.at * flight.spec.fps));
      expect(b.frameStart).toBeLessThanOrEqual(b.frameAt);
      expect(b.frameEnd).toBeGreaterThanOrEqual(b.frameAt);
      expect(b.frameEnd).toBeLessThan(flight.frames);
      expect(b.at).toBeGreaterThan(last);
      last = b.at;
    }
  });

  it("put the seam in front of the camera at its own beat, and over the sea at the start", () => {
    const m = landmarks(ground);
    // the seam's centre line, projected into the seam beat's camera (a 16:9 frame): some of it is inside the frame
    const beat = flight.beats.find((b) => b.id === "seam")!;
    const cam = flight.cameraAt(beat.at);
    const fwd = sub(cam.target, cam.position);
    const f = fwd.map((x) => x / len(fwd)) as unknown as Vec3;
    const right: Vec3 = [-f[2], 0, f[0]];
    const rl = len(right);
    const r = right.map((x) => x / rl) as unknown as Vec3;
    const up: Vec3 = [r[1] * f[2] - r[2] * f[1], r[2] * f[0] - r[0] * f[2], r[0] * f[1] - r[1] * f[0]];
    const tanV = Math.tan((cam.fovDeg * Math.PI) / 360);
    const tanH = tanV * (16 / 9);
    let inFrame = 0;
    for (let row = m.rowNorth; row <= m.rowSouth; row += 4) {
      const [gx, gz] = gridPoint(ground, ground.centre[row]!, row);
      const p: Vec3 = [gx * 1000, surfaceAt(ground, gx * 1000, gz * 1000), gz * 1000];
      const q = sub(p, cam.position);
      const depth = q[0] * f[0] + q[1] * f[1] + q[2] * f[2];
      if (depth <= cam.near) continue;
      const sx = (q[0] * r[0] + q[1] * r[1] + q[2] * r[2]) / (depth * tanH);
      const sy = (q[0] * up[0] + q[1] * up[1] + q[2] * up[2]) / (depth * tanV);
      if (Math.abs(sx) <= 1 && Math.abs(sy) <= 1) inFrame++;
    }
    // the centre line is 74 rows long here, sampled every 4 rows: a good part of it is in the frame
    expect(inFrame).toBeGreaterThanOrEqual(5);
    // the approach starts over water
    expect(flight.groundAt(flight.cameraAt(0).position[0], flight.cameraAt(0).position[2])).toBe(WATER_M);
  });

  it("are read off the ground: another seed gives another route, with the same six beats", () => {
    const other = islandFlight(groundOf(demoWorld(2), "weld"));
    expect(other.beats.map((b) => b.id)).toEqual(flight.beats.map((b) => b.id));
    expect(other.cameraAt(14.4).position).not.toEqual(flight.cameraAt(14.4).position);
    for (const t of [0, 5, 10, 15, 20, 25, 30]) expect(other.cameraAt(t).clearanceM).toBeGreaterThanOrEqual(MIN_CLEARANCE_M - 0.5);
  });
});

describe("the three weld variants fly over their own ground", () => {
  it("keep the clearance on each, and only differ where the ground does", () => {
    const g = (v: "paste" | "crossfade"): FlightGround => groundOf(world, v);
    for (const v of ["paste", "crossfade"] as const) {
      const f = islandFlight(g(v));
      for (let t = 0; t <= 30; t += 0.25) expect(f.cameraAt(t).clearanceM).toBeGreaterThanOrEqual(MIN_CLEARANCE_M - 0.5);
      // the x and z of the route are keyed to the seam's line and the landmarks, which the variants share
      expect(f.cameraAt(10).position[0]).toBeCloseTo(flight.cameraAt(10).position[0], 6);
      expect(f.cameraAt(10).position[2]).toBeCloseTo(flight.cameraAt(10).position[2], 6);
    }
  });
});
