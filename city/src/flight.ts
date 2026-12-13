/**
 * The flight: one continuous camera move, a pure function of time. `cameraAt(t)` never reads a clock, so any frame can be
 * rendered on its own, in any order, twice.
 *
 *  - DISTANCE is exponential. The scale grows about x1000 from one home to the whole city, so ln D is what moves evenly.
 *    Time is laid out in ln D, not per rung: every fly-out between two stops has the same MEAN zoom speed (`cruise`, ln D/s),
 *    and its duration is proportional to its ln D. Each fly-out is a cubic Hermite with slow ends.
 *  - BEATS are the moments the voice names a rung. The camera nearly parks there (a quarter of cruise speed, not zero), so a
 *    beat is a short window `[start, end]` with a middle `at`. `frameAt` etc. are the frames that window lands on at `fps`.
 *  - FRAMING (target, direction, up) is a smoother-step blend between neighbouring rungs, driven by where the current ln D
 *    sits between their ln D values; the camera slowly orbits around "up".
 * The same shape as the full flight (sphere, grono, node, floor, wide, city; 22.5 s); here four rungs and 6 s.
 */
import { add, len, lerp, mul, norm, rotateAround, slerp, sub, type Vec3 } from './vec3';

export const FLIGHT_FOCAL_MM = 35;
/** Vertical field of view of a 35 mm lens on a full-frame sensor (24 mm high), degrees. */
export const FOV_DEG = (2 * Math.atan(12 / FLIGHT_FOCAL_MM) * 180) / Math.PI;

export type RungId = 'sphere' | 'grono' | 'node' | 'city';

export interface Rung {
  readonly id: RungId;
  readonly target: Vec3;
  /** Unit vector from the target to the eye. */
  readonly dir: Vec3;
  readonly up: Vec3;
  /** Eye-to-target distance that frames the rung, metres. */
  readonly distance: number;
}

export interface FlightVariant {
  readonly seconds: number;
  readonly fps: number;
  /** Hold on the first rung, seconds. */
  readonly holdS: number;
  /** Length of the beat of each middle rung; the first rung is the hold, the last is the arrival. */
  readonly beatS: Readonly<Partial<Record<RungId, number>>>;
  /** From arrival on the last rung to the end, seconds. */
  readonly finalS: number;
  /** How much further (in ln D) the camera drifts back during the final. */
  readonly finalDriftLn: number;
  /** Speed at the very end, as a fraction of beat speed (0: the frame settles and stops). */
  readonly endPace: number;
}

/** 6 s at 30 fps = 180 frames. */
export const MINI_FLIGHT: FlightVariant = {
  seconds: 6, fps: 30, holdS: 0.6, beatS: { grono: 0.5, node: 0.5 }, finalS: 1.2, finalDriftLn: 0.06, endPace: 0,
};

export interface FlightBeat {
  readonly id: RungId;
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
  /** Fractional rung index: 0 = first rung ... last = arrival. */
  readonly rung: number;
}

export interface FlightPath {
  readonly variant: FlightVariant;
  readonly rungs: readonly Rung[];
  readonly beats: readonly FlightBeat[];
  /** Mean zoom speed of the fly-outs, ln D per second. */
  readonly cruise: number;
  /** Zoom speed inside a beat, ln D per second. */
  readonly beatSpeed: number;
  readonly frames: number;
  readonly lnDistanceAt: (t: number) => number;
  readonly cameraAt: (t: number) => FlightCamera;
  readonly frameTime: (frame: number) => number;
}

/** Fraction of cruise speed the camera keeps inside a beat. */
const BEAT_PACE = 0.25;
/** How close (ln D) to the last rung the camera arrives before the final drift. */
const ARRIVE_LN = 0.01;
/** How far (ln D per second of hold, in units of beat speed) the hold creeps back. */
const HOLD_LN_PER_S = 0.4;
/** Total orbit around "up" over the flight, radians; it eases out, so it shows in the hold and has settled by the end. */
const ORBIT_TOTAL = 0.3;

export const smoother = (x: number): number => {
  const c = Math.min(1, Math.max(0, x));
  return c * c * c * (c * (c * 6 - 15) + 10);
};

type Key = readonly [t: number, lnD: number, slope: number];

/** y(t) between keys [t, y, dy/dt] by cubic Hermite; the slopes live in the keys, so the joins are C1. */
function hermite(keys: readonly Key[], t: number): number {
  const first = keys[0] as Key;
  const last = keys[keys.length - 1] as Key;
  if (t <= first[0]) return first[1];
  if (t >= last[0]) return last[1] + last[2] * (t - last[0]);
  let i = 0;
  while (i < keys.length - 2 && t >= (keys[i + 1] as Key)[0]) i += 1;
  const [t0, y0, v0] = keys[i] as Key;
  const [t1, y1, v1] = keys[i + 1] as Key;
  const h = t1 - t0;
  const s = (t - t0) / h;
  const s2 = s * s;
  const s3 = s2 * s;
  return (2 * s3 - 3 * s2 + 1) * y0 + (s3 - 2 * s2 + s) * h * v0 + (-2 * s3 + 3 * s2) * y1 + (s3 - s2) * h * v1;
}

export function flightPath(rungs: readonly Rung[], variant: FlightVariant = MINI_FLIGHT): FlightPath {
  if (rungs.length < 2) throw new Error('flightPath: at least two rungs');
  const lnD = rungs.map((r) => Math.log(r.distance));
  for (let i = 1; i < lnD.length; i += 1) {
    if ((lnD[i] as number) <= (lnD[i - 1] as number)) throw new Error(`flightPath: rung "${rungs[i]?.id}" is not further out than "${rungs[i - 1]?.id}"`);
  }
  const last = rungs.length - 1;
  const stops = rungs.map((_, i) => i).filter((i) => i > 0 && i < last);
  const dur = (i: number): number => variant.beatS[(rungs[i] as Rung).id] ?? 0;
  const beatsS = stops.reduce((a, i) => a + dur(i), 0);
  const flyS = variant.seconds - variant.holdS - beatsS - variant.finalS;
  if (flyS <= 0) throw new Error('flightPath: hold + beats + final leave no time to fly');

  // Beat speed from the total zoom, so the average speed of the fly-outs lands near cruise.
  const vb = (BEAT_PACE * ((lnD[last] as number) - (lnD[0] as number))) / flyS;
  const holdLn = HOLD_LN_PER_S * variant.holdS * vb;
  const seg: number[] = [];
  let from = (lnD[0] as number) + holdLn;
  for (const i of stops) {
    seg.push(Math.max(1e-6, (lnD[i] as number) - (vb * dur(i)) / 2 - from));
    from = (lnD[i] as number) + (vb * dur(i)) / 2;
  }
  seg.push(Math.max(1e-6, (lnD[last] as number) - ARRIVE_LN - from));
  const cruise = seg.reduce((a, b) => a + b, 0) / flyS;

  const keys: Key[] = [[0, lnD[0] as number, 0], [variant.holdS, (lnD[0] as number) + holdLn, vb]];
  const spans: { id: RungId; start: number; end: number }[] = [{ id: (rungs[0] as Rung).id, start: 0, end: variant.holdS }];
  let t = variant.holdS;
  stops.forEach((i, k) => {
    const start = t + (seg[k] as number) / cruise;
    const end = start + dur(i);
    keys.push([start, (lnD[i] as number) - (vb * dur(i)) / 2, vb], [end, (lnD[i] as number) + (vb * dur(i)) / 2, vb]);
    spans.push({ id: (rungs[i] as Rung).id, start, end });
    t = end;
  });
  const arrive = t + (seg[stops.length] as number) / cruise;
  // The last segment covers little zoom in a long time; a slope above 3 x (rise / run) at either end would overshoot and
  // come back (Fritsch-Carlson), so the slopes there are capped and ln D stays monotone.
  const cap = (0.97 * 3 * (ARRIVE_LN + variant.finalDriftLn)) / (variant.seconds - arrive);
  keys.push([arrive, (lnD[last] as number) - ARRIVE_LN, Math.min(0.4 * vb, cap)], [variant.seconds, (lnD[last] as number) + variant.finalDriftLn, Math.min(variant.endPace * vb, cap)]);
  spans.push({ id: (rungs[last] as Rung).id, start: arrive, end: variant.seconds });

  const frames = Math.round(variant.seconds * variant.fps);
  const frameOf = (s: number): number => Math.min(frames - 1, Math.max(0, Math.round(s * variant.fps)));
  const beats: FlightBeat[] = spans.map((s) => {
    const at = s.id === (rungs[last] as Rung).id ? s.start + 0.5 : (s.start + s.end) / 2;
    return {
      id: s.id, start: s.start, end: s.end, at,
      frameStart: Math.min(frames - 1, Math.ceil(s.start * variant.fps - 1e-9)),
      frameEnd: Math.min(frames - 1, Math.floor(s.end * variant.fps + 1e-9)),
      frameAt: frameOf(at),
    };
  });

  const lnDistanceAt = (s: number): number => hermite(keys, s);

  const cameraAt = (s: number): FlightCamera => {
    const u = rungIndexAt(lnD, lnDistanceAt(s));
    const i = Math.min(last - 1, Math.floor(u));
    const w = smoother(u - i);
    const a = rungs[i] as Rung;
    const b = rungs[i + 1] as Rung;
    const target = lerp(a.target, b.target, w);
    const up = norm(lerp(a.up, b.up, w));
    const d = Math.exp(lnDistanceAt(s));
    const x = Math.min(1, Math.max(0, s / variant.seconds));
    const dir = rotateAround(slerp(a.dir, b.dir, w), up, ORBIT_TOTAL * x * (2 - x));
    const position = add(target, mul(dir, d));
    return { position, target, up, fovDeg: FOV_DEG, ...clipPlanes(d), distance: len(sub(position, target)), rung: u };
  };

  return { variant, rungs, beats, cruise, beatSpeed: vb, frames, lnDistanceAt, cameraAt, frameTime: (frame) => frame / variant.fps };
}

/**
 * Fractional rung index at ln D `L`, given the rungs' ln D in order: linear between neighbours, 0 below the first, the last
 * index above the last. The flight blends its framing by it (smoothed afterwards); the viewer names the rung by it.
 */
export function rungIndexAt(lnD: readonly number[], L: number): number {
  const last = lnD.length - 1;
  if (L <= (lnD[0] as number)) return 0;
  if (L >= (lnD[last] as number)) return last;
  let i = 0;
  while (i < last - 1 && L >= (lnD[i + 1] as number)) i += 1;
  return i + (L - (lnD[i] as number)) / ((lnD[i + 1] as number) - (lnD[i] as number));
}

/** Near and far planes for an eye `distance` metres from what it looks at, so depth keeps its precision from 57 m to 60 km. */
export function clipPlanes(distance: number): { readonly near: number; readonly far: number } {
  return { near: Math.max(0.3, distance / 200), far: Math.max(distance * 3, 40_000) };
}

/** Distance at which a sphere-like thing of `radius` fills `fill` of the frame height with a lens of `fovDeg`. */
export function fitDistance(radius: number, fill = 0.85, fovDeg = FOV_DEG): number {
  return radius / Math.tan((fovDeg * Math.PI) / 360) / fill;
}

/** Same for a whole sphere: the silhouette of a ball of `radius` is tangent to the view cone. */
export function fitSphere(radius: number, margin = 1.12, fovDeg = FOV_DEG): number {
  return (radius / Math.sin((fovDeg * Math.PI) / 360)) * margin;
}
