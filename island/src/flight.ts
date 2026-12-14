/**
 * The island flight: one continuous camera move over the miniature, a pure function of time. `cameraAt(t)` reads no clock and
 * no random number, so any frame can be drawn on its own, in any order, twice, and the viewer and the control pack draw the
 * same camera for the same `t`.
 *
 * The route is read off the world, not typed in: the seam's centre line, the coast where the seam leaves the island, the
 * highest peak and the centre of the land. It has six named beats (approach over the sea, the shore, the forest, along the
 * seam, the summit, the pull-out), and each beat is a camera key; the keys are joined by cubic Hermite curves, so position
 * and aim are C1.
 *
 * Height is not a key. The eye keeps a floor above the ground around it: `clearance` plus the highest ground within
 * `RING_M` of the eye. That floor is widened in time (a running maximum over `3 sigma` seconds) and then smoothed with a
 * Gaussian of `sigma` seconds, and a Gaussian of a function that is at least the floor everywhere in its window is at
 * least the floor, so the eye clears the ground by construction, with no pass that could miss a peak. The aim point rides
 * the same smoothing without the widening.
 *
 * Everything is in metres, on the scene's axes (x east, y up, z south; north is -z), the units of the control pack.
 */
import { FLIGHT_FOCAL_MM, FOV_DEG } from "@masia-media-lab/city/flight";
import { type TerrainFrame, gridPoint } from "../viewer/mesh.ts";
import { WATER_M } from "./world.ts";

export { FLIGHT_FOCAL_MM, FOV_DEG };

export type BeatId = "approach" | "shore" | "forest" | "seam" | "summit" | "pullout";
export type Vec3 = readonly [number, number, number];

/** The ground the flight reads: one weld variant's heights and the world's seam line, as the viewer and the pack hold them. */
export interface FlightGround extends TerrainFrame {
  /** heights, m, one per grid cell, row 0 at the north edge */
  height: ArrayLike<number>;
  /** the coast mask, > 0.5 on land */
  mask: ArrayLike<number>;
  /** x of the seam's centre line per row, in cells */
  centre: ArrayLike<number>;
}

export interface FlightSpec {
  readonly seconds: number;
  readonly fps: number;
  /** Gaussian width of the height smoothing, seconds. */
  readonly sigmaS: number;
}

/** 30 s at 24 fps = 720 frames. */
export const ISLAND_FLIGHT: FlightSpec = { seconds: 30, fps: 24, sigmaS: 0.4 };

/** The ground within this many metres of the eye must lie below the eye's floor. */
export const RING_M = 300;
/** The least clearance any key asks for, and the floor under the joined curve, metres. */
export const MIN_CLEARANCE_M = 60;
/** The far plane, metres: the sea plane is cut here, and what lies beyond reads as sky. */
export const FAR_M = 120_000;
/** The table the route is sampled into, per second; `cameraAt` interpolates between its rows. */
const TABLE_HZ = 120;
/** Half width of each beat's window, seconds. */
const BEAT_HALF_S = 0.75;

export interface FlightBeat {
  readonly id: BeatId;
  readonly start: number;
  readonly end: number;
  readonly at: number;
  readonly frameStart: number;
  readonly frameEnd: number;
  readonly frameAt: number;
}

export interface FlightCamera {
  readonly position: Vec3;
  readonly target: Vec3;
  readonly up: Vec3;
  readonly fovDeg: number;
  readonly near: number;
  readonly far: number;
  /** Eye-to-target distance, metres. */
  readonly distance: number;
  /** Metres between the eye and the highest ground within `RING_M` of it (never less than the beat's clearance). */
  readonly clearanceM: number;
}

export interface FlightKey {
  readonly id: BeatId;
  /** fraction of the flight's length */
  readonly at: number;
  /** eye and aim on the ground plane, metres */
  readonly eye: readonly [number, number];
  readonly look: readonly [number, number];
  /** metres of floor above the highest ground near the eye */
  readonly clearance: number;
  /** metres the aim sits above the ground under it */
  readonly lift: number;
}

export interface IslandFlight {
  readonly spec: FlightSpec;
  readonly frames: number;
  readonly keys: readonly FlightKey[];
  readonly beats: readonly FlightBeat[];
  readonly cameraAt: (t: number) => FlightCamera;
  readonly frameTime: (frame: number) => number;
  /** The ground the flight was made from, as the camera sees it: metres above the datum, the sea at `WATER_M`. */
  readonly groundAt: (x: number, z: number) => number;
}

const cellOf = (g: TerrainFrame, x: number, z: number): [number, number] => [x / g.cellM + (g.w - 1) / 2, z / g.cellM + (g.h - 1) / 2];
/** A grid position, in cells, as metres on the ground plane: [x, z]. */
export const metresOf = (g: TerrainFrame, cx: number, cy: number): [number, number] => {
  const [x, z] = gridPoint(g, cx, cy);
  return [x * 1000, z * 1000];
};

/**
 * The height of the miniature's surface at a ground position, metres: the same triangles the mesh draws (each quad is cut
 * along the diagonal that joins its north-east and south-west corners), the sea at `WATER_M`, and outside the grid the
 * nearest edge.
 */
export function surfaceAt(g: FlightGround, x: number, z: number): number {
  const [fx, fy] = cellOf(g, x, z);
  const cx = Math.min(g.w - 1 - 1e-9, Math.max(0, fx));
  const cy = Math.min(g.h - 1 - 1e-9, Math.max(0, fy));
  const x0 = Math.floor(cx);
  const y0 = Math.floor(cy);
  const u = cx - x0;
  const v = cy - y0;
  const at = (xx: number, yy: number) => g.height[yy * g.w + xx]!;
  const a = at(x0, y0);
  const b = at(x0 + 1, y0);
  const c = at(x0, y0 + 1);
  const d = at(x0 + 1, y0 + 1);
  const h = u + v <= 1 ? a + u * (b - a) + v * (c - a) : d + (1 - u) * (c - d) + (1 - v) * (b - d);
  return Math.max(WATER_M, h);
}

/** The highest ground (or the sea) among the grid points within `r` metres of a position, plus one cell: a bound on the surface within `r`. */
export function highestNear(g: FlightGround, x: number, z: number, r: number): number {
  const [fx, fy] = cellOf(g, x, z);
  const reach = r / g.cellM + 1;
  const x0 = Math.max(0, Math.floor(fx - reach));
  const x1 = Math.min(g.w - 1, Math.ceil(fx + reach));
  const y0 = Math.max(0, Math.floor(fy - reach));
  const y1 = Math.min(g.h - 1, Math.ceil(fy + reach));
  let top = WATER_M;
  for (let y = y0; y <= y1; y++) {
    for (let xx = x0; xx <= x1; xx++) {
      if ((xx - fx) ** 2 + (y - fy) ** 2 <= reach * reach) top = Math.max(top, g.height[y * g.w + xx]!);
    }
  }
  return top;
}

interface Landmarks {
  /** first and last land rows along the seam's centre line, south end then north end */
  rowSouth: number;
  rowNorth: number;
  /** highest cell, and the centre of the land, in cells */
  summit: readonly [number, number];
  centroid: readonly [number, number];
}

/** What the route is made from, read off the ground: no number in it is a cell of one particular seed. */
export function landmarks(g: FlightGround): Landmarks {
  let rowSouth = -1;
  let rowNorth = -1;
  for (let y = 0; y < g.h; y++) {
    if (g.mask[y * g.w + Math.round(g.centre[y]!)]! <= 0.5) continue;
    if (rowNorth < 0) rowNorth = y;
    rowSouth = y;
  }
  if (rowNorth < 0) throw new Error("flight: the seam's centre line crosses no land");
  let best = -Infinity;
  let summit: [number, number] = [0, 0];
  let sx = 0;
  let sy = 0;
  let n = 0;
  for (let y = 0; y < g.h; y++) {
    for (let x = 0; x < g.w; x++) {
      if (g.mask[y * g.w + x]! <= 0.5) continue;
      sx += x;
      sy += y;
      n++;
      const hh = g.height[y * g.w + x]!;
      if (hh > best) {
        best = hh;
        summit = [x, y];
      }
    }
  }
  return { rowSouth, rowNorth, summit, centroid: [sx / n, sy / n] };
}

/** The six camera keys of the route, in metres. */
export function routeKeys(g: FlightGround): FlightKey[] {
  const m = landmarks(g);
  const seam = (row: number, west = 0): [number, number] => {
    const r = Math.min(g.h - 1, Math.max(0, Math.round(row)));
    return [g.centre[r]! - west, row];
  };
  const span = m.rowSouth - m.rowNorth;
  const mid = m.rowSouth - 0.5 * span;
  const at = (p: readonly [number, number]) => metresOf(g, p[0], p[1]);
  const [sx, sy] = m.summit;
  const [cx, cy] = m.centroid;
  return [
    // over the sea south of the island, low, looking up at the mountains west of the seam
    { id: "approach", at: 0, eye: at(seam(m.rowSouth + 70, 24)), look: at(seam(m.rowSouth - 40, 30)), clearance: 70, lift: 0 },
    // across the shore, the coast ramp underneath
    { id: "shore", at: 0.14, eye: at(seam(m.rowSouth + 2, 18)), look: at(seam(m.rowSouth - 70, 30)), clearance: 130, lift: 0 },
    // up the lowland, west of the seam, looking at the tree line (the cold field's ramp lies about half way up the island)
    { id: "forest", at: 0.3, eye: at(seam(m.rowSouth - 0.2 * span, 50)), look: at(seam(m.rowSouth - 0.5 * span, 40)), clearance: 140, lift: 0 },
    // low and close, west of the seam, looking up it: the seam crosses the frame towards the horizon
    { id: "seam", at: 0.48, eye: at(seam(mid + 22, 22)), look: at(seam(mid - 38)), clearance: 110, lift: 0 },
    // over the highest peak, from the south-west
    { id: "summit", at: 0.68, eye: at([sx - 20, sy + 24]), look: at([sx, sy]), clearance: 200, lift: 0 },
    // the camera backs out and climbs until the whole island is in the frame, looking north-east across it
    { id: "pullout", at: 1, eye: at([cx - 220, cy + 280]), look: at([cx, cy]), clearance: 11_000, lift: 0 },
  ];
}

type Channel = readonly number[];

/** Cubic Hermite through (t, y) with finite-difference tangents (Catmull-Rom for uneven times); the first and last tangents are zero. */
function hermite(times: readonly number[], values: Channel): (t: number) => number {
  const n = times.length;
  const slope = values.map((_, i) => (i === 0 || i === n - 1 ? 0 : (values[i + 1]! - values[i - 1]!) / (times[i + 1]! - times[i - 1]!)));
  return (t) => {
    if (t <= times[0]!) return values[0]!;
    if (t >= times[n - 1]!) return values[n - 1]!;
    let i = 0;
    while (i < n - 2 && t >= times[i + 1]!) i++;
    const h = times[i + 1]! - times[i]!;
    const s = (t - times[i]!) / h;
    const s2 = s * s;
    const s3 = s2 * s;
    return (2 * s3 - 3 * s2 + 1) * values[i]! + (s3 - 2 * s2 + s) * h * slope[i]! + (-2 * s3 + 3 * s2) * values[i + 1]! + (s3 - s2) * h * slope[i + 1]!;
  };
}

/** A Gaussian of `sigma` samples, cut at three sigma and normalised; edges repeat their last value. */
function smooth(series: Float64Array, sigma: number): Float64Array {
  const r = Math.ceil(3 * sigma);
  const k = new Float64Array(2 * r + 1);
  let sum = 0;
  for (let i = -r; i <= r; i++) {
    k[i + r] = Math.exp(-(i * i) / (2 * sigma * sigma));
    sum += k[i + r]!;
  }
  for (let i = 0; i < k.length; i++) k[i] = k[i]! / sum;
  const out = new Float64Array(series.length);
  for (let j = 0; j < series.length; j++) {
    let acc = 0;
    for (let i = -r; i <= r; i++) acc += k[i + r]! * series[Math.min(series.length - 1, Math.max(0, j + i))]!;
    out[j] = acc;
  }
  return out;
}

/** The running maximum over `r` samples either side; edges repeat their last value. */
function widen(series: Float64Array, r: number): Float64Array {
  const out = new Float64Array(series.length);
  for (let j = 0; j < series.length; j++) {
    let top = -Infinity;
    for (let i = Math.max(0, j - r); i <= Math.min(series.length - 1, j + r); i++) top = Math.max(top, series[i]!);
    out[j] = top;
  }
  return out;
}

export function islandFlight(g: FlightGround, spec: FlightSpec = ISLAND_FLIGHT): IslandFlight {
  const keys = routeKeys(g);
  const times = keys.map((k) => k.at * spec.seconds);
  const chan = (pick: (k: FlightKey) => number) => hermite(times, keys.map(pick));
  const eyeX = chan((k) => k.eye[0]);
  const eyeZ = chan((k) => k.eye[1]);
  const lookX = chan((k) => k.look[0]);
  const lookZ = chan((k) => k.look[1]);
  // The clearance runs over a factor of 150, so it is joined in its logarithm: a Hermite curve of the plain metres would dip below zero before the climb.
  const clearLn = chan((k) => Math.log(k.clearance));
  const clear = (t: number) => Math.max(MIN_CLEARANCE_M, Math.exp(clearLn(t)));
  const lift = chan((k) => k.lift);

  const rows = Math.round(spec.seconds * TABLE_HZ) + 1;
  const floor = new Float64Array(rows);
  const ringTop = new Float64Array(rows);
  const aim = new Float64Array(rows);
  for (let j = 0; j < rows; j++) {
    const t = j / TABLE_HZ;
    ringTop[j] = highestNear(g, eyeX(t), eyeZ(t), RING_M);
    floor[j] = ringTop[j]! + clear(t);
    aim[j] = surfaceAt(g, lookX(t), lookZ(t));
  }
  const sigma = spec.sigmaS * TABLE_HZ;
  const eyeY = smooth(widen(floor, Math.ceil(3 * sigma)), sigma);
  const aimY = smooth(aim, sigma);
  const x = new Float64Array(rows);
  const z = new Float64Array(rows);
  const lx = new Float64Array(rows);
  const lz = new Float64Array(rows);
  const ly = new Float64Array(rows);
  const gap = new Float64Array(rows);
  for (let j = 0; j < rows; j++) {
    const t = j / TABLE_HZ;
    x[j] = eyeX(t);
    z[j] = eyeZ(t);
    lx[j] = lookX(t);
    lz[j] = lookZ(t);
    ly[j] = aimY[j]! + lift(t);
    gap[j] = eyeY[j]! - ringTop[j]!;
  }

  const frames = Math.round(spec.seconds * spec.fps);
  const frameOf = (s: number) => Math.min(frames - 1, Math.max(0, Math.round(s * spec.fps)));
  const beats: FlightBeat[] = keys.map((k, i) => {
    // a window of its own, so the first and last beats sit inside the flight
    const at = Math.min(spec.seconds - BEAT_HALF_S, Math.max(BEAT_HALF_S, times[i]!));
    const start = at - BEAT_HALF_S;
    const end = at + BEAT_HALF_S;
    return {
      id: k.id,
      start,
      end,
      at,
      frameStart: Math.min(frames - 1, Math.ceil(start * spec.fps - 1e-9)),
      frameEnd: Math.min(frames - 1, Math.floor(end * spec.fps + 1e-9)),
      frameAt: frameOf(at),
    };
  });

  const lerpAt = (series: Float64Array, f: number, i: number) => series[i]! + (series[i + 1]! - series[i]!) * f;
  const cameraAt = (t: number): FlightCamera => {
    const s = Math.min(spec.seconds, Math.max(0, t)) * TABLE_HZ;
    const i = Math.min(rows - 2, Math.floor(s));
    const f = s - i;
    const position: Vec3 = [lerpAt(x, f, i), lerpAt(eyeY, f, i), lerpAt(z, f, i)];
    const target: Vec3 = [lerpAt(lx, f, i), lerpAt(ly, f, i), lerpAt(lz, f, i)];
    const clearanceM = lerpAt(gap, f, i);
    return {
      position,
      target,
      up: [0, 1, 0],
      fovDeg: FOV_DEG,
      // Half the way to the nearest ground (and never past the ring), so nothing solid is cut by the near plane and a
      // low eye keeps its depth precision for the far coast.
      near: Math.min(150, Math.max(20, 0.5 * Math.min(clearanceM, RING_M))),
      far: FAR_M,
      distance: Math.hypot(target[0] - position[0], target[1] - position[1], target[2] - position[2]),
      clearanceM,
    };
  };

  return { spec, frames, keys, beats, cameraAt, frameTime: (frame) => frame / spec.fps, groundAt: (px, pz) => surfaceAt(g, px, pz) };
}
