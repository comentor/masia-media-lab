/**
 * The World explorer's rules, with no DOM and no WebGL in them (the page is `viewer/world.ts`): the ground under any point of the
 * film's world, the drone that flies it, the places it names, and the film's own flight as a camera at any second.
 *
 * The frame is the world model's and the film's (blender/README.md): +X east, +Y up, -Z north, 1 unit = 1 km, the film world's
 * origin, Earth curvature baked into the heights. Nothing here moves the origin.
 *
 * The drone is a port of a free-flight camera from the film's production (a drone over a large world, no walking): its cruise
 * speed is half its height above the ground each second, held between a floor and a ceiling, with an afterburner that multiplies it;
 * it eases toward the speed asked for, coasts when let go and brakes hard; a jump to a place takes longer the farther it goes,
 * on a log scale, held to a few seconds.
 */
import type { FlightFrames, FlightKeys, FlightVec3 } from "@masia-media-lab/spec";

export type V3 = FlightVec3;

/** The sea surface at the film world's origin, km (the world model's sea mesh). */
export const SEA_Y_KM = -0.012;
/** The Earth's radius the model's curvature is baked with, km: the sea outside the model's own sea mesh drops by d^2 / 2R. */
export const EARTH_R_KM = 6371;
/** The lowest the eye goes above the ground or the water under it, km: above the camera's near plane (0.02 km). */
export const MIN_CLEARANCE_KM = 0.03;
/** The cruise speed is this share of the eye's height above the ground, per second. */
export const SPEED_PER_CLEARANCE = 0.5;
/** The cruise speed's floor and ceiling, km/s. */
export const MIN_SPEED_KMS = 0.01;
export const MAX_SPEED_KMS = 1.65;
/** The afterburner (Shift): the cruise speed times this, reached over AFTERBURNER_RAMP_S. */
export const AFTERBURNER = 8;
export const AFTERBURNER_RAMP_S = 1.5;
/** A coasting drone stops below this share of its cruise speed. */
export const STOP_SHARE = 0.02;
/** How fast the velocity follows the keys (time constants, s): while a key is held, when all are let go, while braking (Space). */
export const ACCEL_TAU_S = 0.4;
export const COAST_TAU_S = 1.2;
export const BRAKE_TAU_S = 0.2;
/** The turn rate at full deflection (an arrow key, or the look stick dragged LOOK_STICK_PX away), degrees a second. */
export const TURN_DEG_S = 70;
export const LOOK_STICK_PX = 90;
/** The pitch stops short of straight up or down. */
export const MAX_PITCH_DEG = 85;
/** How far ahead of the eye a recorded aim point sits, km (the film's own flight aims 1 km ahead). */
export const AIM_KM = 1;

// ------------------------------------------------------------------------------------------------ the ground

/** One mesh's heights on its own square lattice (a world model mesh is a regular grid in x and z): NaN where it has no vertex. */
export interface HeightGrid {
  readonly x0: number;
  readonly z0: number;
  readonly step: number;
  readonly nx: number;
  readonly nz: number;
  readonly h: Float32Array;
}

/** The commonest gap between neighbouring distinct values: a lattice's spacing (rounded to a metre, so float noise does not split it). */
export function latticeStep(values: ArrayLike<number>, stride = 1, offset = 0): number {
  const seen = new Set<number>();
  for (let i = offset; i < values.length; i += stride) seen.add(Math.round(values[i]! * 1000));
  const sorted = [...seen].sort((a, b) => a - b);
  const count = new Map<number, number>();
  for (let i = 1; i < sorted.length; i++) {
    const d = sorted[i]! - sorted[i - 1]!;
    count.set(d, (count.get(d) ?? 0) + 1);
  }
  let best = 0;
  let n = 0;
  for (const [d, c] of count) if (c > n || (c === n && d < best)) [best, n] = [d, c];
  if (best <= 0) throw new Error("not a lattice: fewer than two distinct x values");
  return best / 1000;
}

/**
 * Where a lattice's lines are: the lattice point nearest the smallest value, on the phase most of the values share (to the metre).
 * A mesh whose edge row is cut off the lattice (a tile clipped half a cell in) keeps its other rows on their own lines.
 */
export function latticeOrigin(values: ArrayLike<number>, stride: number, offset: number, step: number): { start: number; end: number } {
  const S = Math.round(step * 1000);
  const count = new Map<number, number>();
  let min = Infinity;
  let max = -Infinity;
  for (let i = offset; i < values.length; i += stride) {
    const v = values[i]!;
    min = Math.min(min, v);
    max = Math.max(max, v);
    const r = ((Math.round(v * 1000) % S) + S) % S;
    count.set(r, (count.get(r) ?? 0) + 1);
  }
  let phase = 0;
  let n = -1;
  for (const [r, c] of count) if (c > n) [phase, n] = [r, c];
  const at = phase / 1000;
  return { start: at + step * Math.round((min - at) / step), end: at + step * Math.round((max - at) / step) };
}

/** The heights of a mesh's vertices (x, y, z triples) on its lattice; a cell two vertices fall in keeps the higher. */
export function heightGridOf(positions: ArrayLike<number>, step = latticeStep(positions, 3, 0)): HeightGrid {
  const x = latticeOrigin(positions, 3, 0, step);
  const z = latticeOrigin(positions, 3, 2, step);
  const x0 = x.start;
  const z0 = z.start;
  const nx = Math.round((x.end - x0) / step) + 1;
  const nz = Math.round((z.end - z0) / step) + 1;
  const h = new Float32Array(nx * nz).fill(Number.NaN);
  for (let i = 0; i < positions.length; i += 3) {
    // a vertex off the lattice (a clipped edge) goes to the nearest line inside the grid
    const ix = Math.min(nx - 1, Math.max(0, Math.round((positions[i]! - x0) / step)));
    const iz = Math.min(nz - 1, Math.max(0, Math.round((positions[i + 2]! - z0) / step)));
    const k = iz * nx + ix;
    const y = positions[i + 1]!;
    if (!(h[k]! >= y)) h[k] = y;
  }
  return { x0, z0, step, nx, nz, h };
}

/** The grid's height at (x, z), bilinear between the four lattice points around it; null outside it or next to a point it lacks. */
export function gridHeight(g: HeightGrid, x: number, z: number): number | null {
  const fx = (x - g.x0) / g.step;
  const fz = (z - g.z0) / g.step;
  if (!(fx >= 0 && fz >= 0 && fx <= g.nx - 1 && fz <= g.nz - 1)) return null;
  const ix = Math.min(g.nx - 2, Math.floor(fx));
  const iz = Math.min(g.nz - 2, Math.floor(fz));
  const u = fx - ix;
  const v = fz - iz;
  const at = (i: number, j: number): number => g.h[(iz + j) * g.nx + ix + i]!;
  const a = at(0, 0);
  const b = at(1, 0);
  const c = at(0, 1);
  const d = at(1, 1);
  if (Number.isNaN(a) || Number.isNaN(b) || Number.isNaN(c) || Number.isNaN(d)) return null;
  return (a * (1 - u) + b * u) * (1 - v) + (c * (1 - u) + d * u) * v;
}

/** The world's ground: the land's grids, finest first (the first that covers a point answers), and the water's (sea, lakes). */
export interface Ground {
  readonly land: readonly HeightGrid[];
  readonly water: readonly HeightGrid[];
}

/** The sea where the model has no sea mesh: the level at the origin, dropping with the Earth's curve. */
export const curvedSea = (x: number, z: number): number => SEA_Y_KM - (x * x + z * z) / (2 * EARTH_R_KM);

/** The land's height at (x, z), or null where no land grid covers it. */
export function landAt(g: Ground, x: number, z: number): number | null {
  for (const grid of g.land) {
    const y = gridHeight(grid, x, z);
    if (y !== null) return y;
  }
  return null;
}

/** The surface under (x, z): the land or the water over it, whichever is higher; the curved sea where the model has neither. */
export function groundAt(g: Ground, x: number, z: number): number {
  let y = landAt(g, x, z) ?? -Infinity;
  let water = false;
  for (const grid of g.water) {
    const w = gridHeight(grid, x, z);
    if (w !== null) {
      water = true;
      y = Math.max(y, w);
    }
  }
  return water || Number.isFinite(y) ? y : curvedSea(x, z);
}

/** Where a ray first meets the ground (march, then halve the last step), or null within `maxKm`. */
export function pickGround(g: Ground, origin: V3, dir: V3, maxKm = 400): V3 | null {
  const len = Math.hypot(dir[0], dir[1], dir[2]);
  if (!(len > 0)) return null;
  const d: V3 = [dir[0] / len, dir[1] / len, dir[2] / len];
  const at = (s: number): V3 => [origin[0] + d[0] * s, origin[1] + d[1] * s, origin[2] + d[2] * s];
  const above = (p: V3): boolean => p[1] > groundAt(g, p[0], p[2]);
  if (!above(origin)) return origin;
  let s0 = 0;
  let s = 0;
  while (s < maxKm) {
    // steps of a hundredth of the way so far, at least 20 m: fine near the eye, coarse far off
    s = Math.min(maxKm, s0 + Math.max(0.02, 0.01 * s0));
    if (!above(at(s))) {
      let lo = s0;
      let hi = s;
      for (let i = 0; i < 20; i++) {
        const mid = (lo + hi) / 2;
        if (above(at(mid))) lo = mid;
        else hi = mid;
      }
      return at(hi);
    }
    s0 = s;
  }
  return null;
}

/** The highest lattice point of the land grids (the first grid that covers it decides, as `landAt` does). */
export function highestLand(g: Ground, only?: HeightGrid): V3 {
  let best: V3 = [0, -Infinity, 0];
  for (const grid of only ? [only] : g.land) {
    for (let iz = 0; iz < grid.nz; iz++) {
      for (let ix = 0; ix < grid.nx; ix++) {
        const y = grid.h[iz * grid.nx + ix]!;
        if (!(y > best[1])) continue;
        const x = grid.x0 + ix * grid.step;
        const z = grid.z0 + iz * grid.step;
        // a coarser grid's point under a finer grid is not the ground there
        if (only || landAt(g, x, z) === null || Math.abs((landAt(g, x, z) ?? y) - y) < 1e-6) best = [x, y, z];
      }
    }
  }
  return best;
}

/** The middle of a grid's points: where a lake mesh is. */
export function gridCentre(grid: HeightGrid): V3 {
  let sx = 0;
  let sy = 0;
  let sz = 0;
  let n = 0;
  for (let iz = 0; iz < grid.nz; iz++) {
    for (let ix = 0; ix < grid.nx; ix++) {
      const y = grid.h[iz * grid.nx + ix]!;
      if (Number.isNaN(y)) continue;
      sx += grid.x0 + ix * grid.step;
      sy += y;
      sz += grid.z0 + iz * grid.step;
      n++;
    }
  }
  return n ? [sx / n, sy / n, sz / n] : [grid.x0, 0, grid.z0];
}

// ------------------------------------------------------------------------------------------------ the camera

/** A camera pose: the eye, the way it looks (yaw from north toward east, pitch up), and the lens. */
export interface DronePose {
  eye: V3;
  yawDeg: number;
  pitchDeg: number;
}

const rad = (d: number): number => (d * Math.PI) / 180;
const deg = (r: number): number => (r * 180) / Math.PI;

/** The unit vector a yaw and pitch look along: yaw 0 is north (-Z), 90 east (+X). */
export function lookDir(yawDeg: number, pitchDeg: number): V3 {
  const c = Math.cos(rad(pitchDeg));
  return [Math.sin(rad(yawDeg)) * c, Math.sin(rad(pitchDeg)), -Math.cos(rad(yawDeg)) * c];
}

/** The yaw and pitch of a direction. */
export function yawPitchOf(d: V3): { yawDeg: number; pitchDeg: number } {
  const h = Math.hypot(d[0], d[2]);
  return { yawDeg: ((deg(Math.atan2(d[0], -d[2])) % 360) + 360) % 360, pitchDeg: deg(Math.atan2(d[1], h)) };
}

/** A pose from an eye and a point it looks at. */
export function poseLooking(eye: V3, look: V3): DronePose {
  return { eye: [...eye], ...yawPitchOf([look[0] - eye[0], look[1] - eye[1], look[2] - eye[2]]) };
}

/** The aim point AIM_KM ahead of a pose. */
export function aimOf(p: DronePose, km = AIM_KM): V3 {
  const d = lookDir(p.yawDeg, p.pitchDeg);
  return [p.eye[0] + d[0] * km, p.eye[1] + d[1] * km, p.eye[2] + d[2] * km];
}

/** A compass word for a heading in degrees. */
export function compassWord(yawDeg: number): string {
  const words = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];
  return words[Math.round((((yawDeg % 360) + 360) % 360) / 45) % 8]!;
}

/** The cruise speed at a height above the ground, km/s: half the height a second, between the floor and the ceiling. */
export const cruiseSpeed = (clearanceKm: number): number => Math.min(MAX_SPEED_KMS, Math.max(MIN_SPEED_KMS, SPEED_PER_CLEARANCE * clearanceKm));

/** How long a jump of `distanceKm` takes, s: 1.2 + 0.8 ln(1 + d / 1 km), held to 1.5 .. 9 s. */
export const jumpSeconds = (distanceKm: number): number => Math.min(9, Math.max(1.5, 1.2 + 0.8 * Math.log1p(Math.max(0, distanceKm))));

/** What the hands ask of the drone this frame: each axis -1 .. 1 (forward, right, up), turn rates as a share of full, and the two buttons. */
export interface DroneInput {
  forward: number;
  right: number;
  up: number;
  yaw: number;
  pitch: number;
  boost: boolean;
  brake: boolean;
}

export const NO_INPUT: DroneInput = { forward: 0, right: 0, up: 0, yaw: 0, pitch: 0, boost: false, brake: false };

/** A pose part of the way from one to another: the eye on a raised arc (so a long jump goes over the hills, not through them), the view turned the short way round. */
export function blendPose(a: DronePose, b: DronePose, u: number): DronePose {
  const e = u < 0.5 ? 4 * u * u * u : 1 - (-2 * u + 2) ** 3 / 2;
  const d = Math.hypot(b.eye[0] - a.eye[0], b.eye[2] - a.eye[2]);
  const lift = Math.min(8, 0.2 * d) * Math.sin(Math.PI * e);
  const dy = ((((b.yawDeg - a.yawDeg) % 360) + 540) % 360) - 180;
  return {
    eye: [a.eye[0] + (b.eye[0] - a.eye[0]) * e, a.eye[1] + (b.eye[1] - a.eye[1]) * e + lift, a.eye[2] + (b.eye[2] - a.eye[2]) * e],
    yawDeg: (((a.yawDeg + dy * e) % 360) + 360) % 360,
    pitchDeg: a.pitchDeg + (b.pitchDeg - a.pitchDeg) * e,
  };
}

/**
 * The drone: a pose and a velocity, stepped by the frame's time. Height above the ground sets the pace, the ground stops it
 * (the eye never goes under MIN_CLEARANCE_KM above the surface), and a jump flies it to a pose on its own.
 */
export class Drone {
  pose: DronePose;
  /** km/s, in the world's axes */
  vel: V3 = [0, 0, 0];
  /** seconds the afterburner has been held */
  private boostS = 0;
  private jump: { from: DronePose; to: DronePose; seconds: number; t: number } | null = null;
  private readonly ground: (x: number, z: number) => number;

  constructor(pose: DronePose, ground: (x: number, z: number) => number) {
    this.ground = ground;
    this.pose = { eye: [...pose.eye], yawDeg: pose.yawDeg, pitchDeg: pose.pitchDeg };
    this.keepAbove();
  }

  /** km above the surface under the eye. */
  get clearance(): number {
    return this.pose.eye[1] - this.ground(this.pose.eye[0], this.pose.eye[2]);
  }

  get speed(): number {
    return Math.hypot(...this.vel);
  }

  get jumping(): boolean {
    return this.jump !== null;
  }

  /** Fly to a pose on its own, taking `jumpSeconds` of the distance; the hands take over again when it lands (or when they move). */
  jumpTo(to: DronePose): number {
    const d = Math.hypot(to.eye[0] - this.pose.eye[0], to.eye[1] - this.pose.eye[1], to.eye[2] - this.pose.eye[2]);
    const seconds = jumpSeconds(d);
    this.jump = { from: { ...this.pose, eye: [...this.pose.eye] }, to: { ...to, eye: [...to.eye] }, seconds, t: 0 };
    this.vel = [0, 0, 0];
    return seconds;
  }

  /** Put the drone at a pose at once (no flight there), standing still. */
  place(p: DronePose): void {
    this.jump = null;
    this.vel = [0, 0, 0];
    this.pose = { eye: [...p.eye], yawDeg: p.yawDeg, pitchDeg: p.pitchDeg };
    this.keepAbove();
  }

  step(dtS: number, input: DroneInput): void {
    const dt = Math.min(0.1, Math.max(0, dtS));
    const moving = input.forward !== 0 || input.right !== 0 || input.up !== 0 || input.yaw !== 0 || input.pitch !== 0;
    if (this.jump && moving) this.jump = null;
    if (this.jump) {
      const j = this.jump;
      j.t = Math.min(j.seconds, j.t + dt);
      this.pose = blendPose(j.from, j.to, j.t / j.seconds);
      if (j.t >= j.seconds) this.jump = null;
      this.keepAbove();
      return;
    }
    // turning
    this.pose.yawDeg = (((this.pose.yawDeg + input.yaw * TURN_DEG_S * dt) % 360) + 360) % 360;
    this.pose.pitchDeg = Math.min(MAX_PITCH_DEG, Math.max(-MAX_PITCH_DEG, this.pose.pitchDeg + input.pitch * TURN_DEG_S * dt));
    // the speed asked for: the cruise speed at this height, the afterburner ramping in while Shift is held
    this.boostS = input.boost ? Math.min(AFTERBURNER_RAMP_S, this.boostS + dt) : 0;
    const pace = cruiseSpeed(this.clearance) * (1 + (AFTERBURNER - 1) * (this.boostS / AFTERBURNER_RAMP_S));
    const f = lookDir(this.pose.yawDeg, this.pose.pitchDeg);
    const r: V3 = [Math.cos(rad(this.pose.yawDeg)), 0, Math.sin(rad(this.pose.yawDeg))];
    const want: V3 = [0, 1, 2].map((i) => (f[i]! * input.forward + r[i]! * input.right + (i === 1 ? input.up : 0)) * pace) as unknown as V3;
    const thrust = input.forward !== 0 || input.right !== 0 || input.up !== 0;
    const tau = input.brake ? BRAKE_TAU_S : thrust ? ACCEL_TAU_S : COAST_TAU_S;
    const k = 1 - Math.exp(-dt / tau);
    const target: V3 = input.brake ? [0, 0, 0] : thrust ? want : [0, 0, 0];
    this.vel = [0, 1, 2].map((i) => this.vel[i]! + (target[i]! - this.vel[i]!) * k) as unknown as V3;
    // a coast ends: below a fiftieth of the cruise speed the drone stands still (an exponential never gets there by itself)
    if (!thrust && this.speed < STOP_SHARE * cruiseSpeed(this.clearance)) this.vel = [0, 0, 0];
    this.pose.eye = [this.pose.eye[0] + this.vel[0] * dt, this.pose.eye[1] + this.vel[1] * dt, this.pose.eye[2] + this.vel[2] * dt];
    if (this.keepAbove() && this.vel[1] < 0) this.vel[1] = 0;
  }

  /** Lift the eye to MIN_CLEARANCE_KM above the surface if it went lower; true when it did. */
  private keepAbove(): boolean {
    const floor = this.ground(this.pose.eye[0], this.pose.eye[2]) + MIN_CLEARANCE_KM;
    if (this.pose.eye[1] >= floor) return false;
    this.pose.eye[1] = floor;
    return true;
  }
}

// ------------------------------------------------------------------------------------------------ the film's flight and the places

/** The film's camera at `t` s: the frames' eye and aim blended between the two frames around it, their lens and shift. */
export function filmCameraAt(film: FlightFrames, t: number): { eye: V3; look: V3; fovDeg: number; shiftY: number; frame: number } {
  const fr = film.frames;
  const last = fr.length - 1;
  const x = Math.min(last, Math.max(0, t * film.fps));
  const i = Math.min(last, Math.floor(x + 1e-9));
  const j = Math.min(last, i + 1);
  const u = Math.max(0, Math.min(1, x - i));
  const a = fr[i]!;
  const b = fr[j]!;
  const mix = (p: V3, q: V3): V3 => [p[0] + (q[0] - p[0]) * u, p[1] + (q[1] - p[1]) * u, p[2] + (q[2] - p[2]) * u];
  return { eye: mix(a.eye, b.eye), look: mix(a.look, b.look), fovDeg: a.fovDeg, shiftY: a.shiftY ?? 0, frame: Math.round(x) };
}

/** The film's flight length, s (its last frame's time). */
export const filmSeconds = (film: FlightFrames): number => film.frames[film.frames.length - 1]!.t;

export interface Place {
  readonly id: string;
  readonly title: string;
  /** what the place is and where its numbers come from */
  readonly note: string;
  /** the point the place is about (a peak, a lake's middle, where the film's camera is) */
  readonly at: V3;
  /** the camera that shows it */
  readonly pose: DronePose;
}

/** A camera `back` km south of a point and `rise` km above it, looking at it, lifted clear of the ground under it. */
function viewOf(g: Ground, at: V3, back: number, rise: number): DronePose {
  const eye: V3 = [at[0], at[1] + rise, at[2] + back];
  eye[1] = Math.max(eye[1], groundAt(g, eye[0], eye[2]) + 0.3);
  return poseLooking(eye, at);
}

/**
 * The named places, all from data: the film's flight (its first and last frame, and the frame where it first crosses from sea
 * to land), the highest point of the model's land and of its near tile (the window the film was shot over), and the middle of
 * the model's lakes. No place is typed in by hand.
 */
export function worldPlaces(film: FlightFrames, g: Ground, near: HeightGrid | null, lakes: HeightGrid | null): Place[] {
  const out: Place[] = [];
  const f0 = film.frames[0]!;
  const fl = film.frames[film.frames.length - 1]!;
  out.push({ id: "film-start", title: "Film start", note: `the first frame of the film's flight (frame 0, ${f0.eye[1].toFixed(1)} km up)`, at: f0.eye, pose: poseLooking(f0.eye, f0.look) });
  // land under the eye that stands above the water there (the surface under it is the land's own) and above the sea level
  const onLand = (x: number, z: number): boolean => {
    const land = landAt(g, x, z);
    return land !== null && land > SEA_Y_KM + 0.002 && land >= groundAt(g, x, z);
  };
  const landfall = film.frames.findIndex((f) => onLand(f.eye[0], f.eye[2]));
  if (landfall > 0) {
    const f = film.frames[landfall]!;
    out.push({ id: "coast", title: "Coast", note: `where the film's flight first crosses from sea to land (frame ${landfall}, ${f.t.toFixed(1)} s)`, at: [f.eye[0], groundAt(g, f.eye[0], f.eye[2]), f.eye[2]], pose: poseLooking(f.eye, f.look) });
  }
  if (near) {
    const p = highestLand(g, near);
    out.push({ id: "window-peak", title: "Window peak", note: `the highest point of the near tile, the window the film was shot over (${p[1].toFixed(2)} km)`, at: p, pose: viewOf(g, p, 6, 1.2) });
  }
  if (lakes) {
    const c = gridCentre(lakes);
    out.push({ id: "lakes", title: "Lakes", note: `the middle of the model's two lakes (${c[1].toFixed(2)} km above the sea)`, at: c, pose: viewOf(g, c, 3, 0.9) });
  }
  const top = highestLand(g);
  out.push({ id: "summit", title: "Summit", note: `the highest point of the model's land (${top[1].toFixed(2)} km)`, at: top, pose: viewOf(g, top, 12, 1.5) });
  out.push({ id: "film-end", title: "Film end", note: `the last frame of the film's flight (frame ${film.frames.length - 1}, ${fl.eye[1].toFixed(1)} km up)`, at: fl.eye, pose: poseLooking(fl.eye, fl.look) });
  return out;
}

/** A recording's keys with the film's lens: `fovDeg` on the first key (the tools ask for one) and the path's vertical shift. */
export function withFilmLens(keys: FlightKeys, fovDeg: number, shiftY: number): FlightKeys {
  const [first, ...rest] = keys.keys;
  if (!first) return keys;
  return { ...keys, keys: [{ ...first, fovDeg: first.fovDeg ?? fovDeg }, ...rest], ...(shiftY !== 0 ? { shiftY } : {}) };
}
