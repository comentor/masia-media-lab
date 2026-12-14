/**
 * A clip's camera path: a seeded move around a focus point, and the check that keeps it out of the geometry.
 *
 * The move is one formula for every world. In spherical coordinates around a focus F that may itself drift:
 *
 *   eye(t)  = F + T t + D(t) dir(azimuth(t), elevation(t))      D(t) = D0 exp(rho t)
 *   look(t) = F + T t + P t
 *
 * with the azimuth and the elevation linear in t. Five kinds of shot set which terms move (orbit, dolly, truck, pan, and
 * all of them a little); the world's sampler picks the focus, D0 and the angle ranges, and every number comes from one
 * labelled random stream (`rngFor`), so a seed is a path. `t` is seconds, `frame / FPS`.
 *
 * Clearance is the world's: a function that returns a LOWER bound on the distance from a point to the nearest surface. A
 * path passes when every frame's eye keeps `margin` from the geometry, and when the eye's route between frames does too:
 * the route is cut into chords until the chord between two points with clearances c0 and c1 is at most
 * (c0 - margin) + (c1 - margin) long, and then every point of that chord lies in one of the two balls and keeps the margin.
 * A path that fails is redrawn from the same stream, so the attempt count is part of the seed's result, not a retry by time.
 */
import { add, cross, len, mul, norm, sub, type Vec3 } from '@masia-media-lab/city/vec3';

export const SHOT_KINDS = ['orbit', 'dolly', 'truck', 'pan', 'drift'] as const;
export type ShotKind = (typeof SHOT_KINDS)[number];

/** Everything a path is, as plain numbers: `meta.json` stores it, and `moveAt` turns it back into cameras. */
export interface Move {
  readonly kind: ShotKind;
  /** What the shot is about, as the world names it (a home, a node, the coast...). */
  readonly subject: string;
  readonly focus: Vec3;
  /** Eye-to-focus distance at t = 0, metres. */
  readonly distance0: number;
  /** Azimuth and elevation of the eye seen from the focus at t = 0, radians; elevation is from the horizontal (+Y up). */
  readonly azimuth0: number;
  readonly elevation0: number;
  /** Rates, per second: radians, radians, ln metres. */
  readonly azimuthRate: number;
  readonly elevationRate: number;
  readonly distanceRate: number;
  /** Metres per second: the whole rig (eye and look) and the look point alone. */
  readonly truck: Vec3;
  readonly pan: Vec3;
}

export interface ClipCamera {
  readonly position: Vec3;
  readonly target: Vec3;
  readonly up: Vec3;
  readonly fovDeg: number;
  readonly near: number;
  readonly far: number;
  /** Eye-to-target distance, metres. */
  readonly distance: number;
  /** Lower bound on the distance from the eye to the nearest surface, metres. */
  readonly clearanceM: number;
}

export const UP: Vec3 = [0, 1, 0];

const direction = (azimuth: number, elevation: number): Vec3 => [
  Math.cos(elevation) * Math.cos(azimuth),
  Math.sin(elevation),
  Math.cos(elevation) * Math.sin(azimuth),
];

/** Eye and look point of a move at `t` seconds. */
export function moveAt(m: Move, t: number): { readonly eye: Vec3; readonly look: Vec3 } {
  const rig = add(m.focus, mul(m.truck, t));
  const d = m.distance0 * Math.exp(m.distanceRate * t);
  const eye = add(rig, mul(direction(m.azimuth0 + m.azimuthRate * t, m.elevation0 + m.elevationRate * t), d));
  return { eye, look: add(rig, mul(m.pan, t)) };
}

/** A world, as far as a path is concerned. */
export interface PathWorld {
  /** Lower bound on the distance from `p` to the nearest surface, metres (negative or 0 inside). */
  readonly clearance: (p: Vec3) => number;
  /**
   * The same bound, made cheaper for the points one move can reach: a world with many bodies keeps only those near the
   * move. It must stay a lower bound for every eye of the move between its first and last frame.
   */
  readonly clearanceFor?: (m: Move, frames: number, fps: number) => (p: Vec3) => number;
  /** The least clearance any eye may have, metres. */
  readonly margin: number;
  /** Extra rule of the world: the eye has to stay over the ground, say. A string is the reason a point is refused. */
  readonly refuse?: (eye: Vec3, look: Vec3) => string | null;
  /** Near and far planes for an eye with this clearance, this far from what it looks at. */
  readonly planes: (distance: number, clearance: number) => { readonly near: number; readonly far: number };
  readonly fovDeg: number;
}

export interface PathCheck {
  readonly ok: boolean;
  readonly reason: string | null;
  /** Least clearance over every point the check evaluated (frames and chord ends), metres. */
  readonly minClearanceM: number;
  /** Clearance queries made. */
  readonly queries: number;
}

/** Longest the chord check may cut a frame step, as a power of two: past that the route is refused, not trusted. */
const MAX_SPLIT_DEPTH = 12;

/** The checks a path must pass, from frame 0 to frame `frames - 1` at `fps`. */
export function checkPath(world: PathWorld, m: Move, frames: number, fps: number): PathCheck {
  let minClearance = Infinity;
  let queries = 0;
  const clearance = world.clearanceFor ? world.clearanceFor(m, frames, fps) : world.clearance;
  const clear = (t: number): { eye: Vec3; c: number; look: Vec3 } => {
    const { eye, look } = moveAt(m, t);
    const c = clearance(eye);
    queries += 1;
    if (c < minClearance) minClearance = c;
    return { eye, c, look };
  };
  const fail = (reason: string): PathCheck => ({ ok: false, reason, minClearanceM: minClearance, queries });

  let prev = clear(0);
  for (let i = 0; i < frames; i += 1) {
    const t = i / fps;
    const here = i === 0 ? prev : clear(t);
    if (here.c < world.margin) return fail(`frame ${i}: the eye is ${here.c.toFixed(2)} m from a surface, under ${world.margin} m`);
    const refused = world.refuse?.(here.eye, here.look) ?? null;
    if (refused) return fail(`frame ${i}: ${refused}`);
    const sep = len(sub(here.look, here.eye));
    if (!(sep > 1)) return fail(`frame ${i}: the eye sits on the point it looks at`);
    const dir = mul(sub(here.look, here.eye), 1 / sep);
    if (Math.abs(dir[1]) > 0.97) return fail(`frame ${i}: the camera looks straight up or down, so +Y cannot be its up`);
    if (i > 0) {
      // the route between the previous frame and this one, chord by chord
      const stack: { a: { eye: Vec3; c: number }; b: { eye: Vec3; c: number }; ta: number; tb: number; depth: number }[] = [
        { a: prev, b: here, ta: (i - 1) / fps, tb: t, depth: 0 },
      ];
      while (stack.length > 0) {
        const s = stack.pop() as (typeof stack)[number];
        if (len(sub(s.b.eye, s.a.eye)) <= s.a.c - world.margin + (s.b.c - world.margin)) continue;
        if (s.depth >= MAX_SPLIT_DEPTH) return fail(`between frames ${i - 1} and ${i}: the route cannot be shown to keep ${world.margin} m`);
        const tm = (s.ta + s.tb) / 2;
        const mid = clear(tm);
        if (mid.c < world.margin) return fail(`between frames ${i - 1} and ${i}: the eye passes ${mid.c.toFixed(2)} m from a surface`);
        stack.push({ a: s.a, b: mid, ta: s.ta, tb: tm, depth: s.depth + 1 }, { a: mid, b: s.b, ta: tm, tb: s.tb, depth: s.depth + 1 });
      }
    }
    prev = here;
  }
  return { ok: true, reason: null, minClearanceM: minClearance, queries };
}

/** The cameras of a clip: the move's eye and look per frame, the world's lens and planes, +Y up. */
export function clipCameras(world: PathWorld, m: Move, frames: number, fps: number): ClipCamera[] {
  const clearance = world.clearanceFor ? world.clearanceFor(m, frames, fps) : world.clearance;
  return Array.from({ length: frames }, (_, i) => {
    const { eye, look } = moveAt(m, i / fps);
    const distance = len(sub(look, eye));
    const clearanceM = clearance(eye);
    const { near, far } = world.planes(distance, clearanceM);
    return { position: eye, target: look, up: UP, fovDeg: world.fovDeg, near, far, distance, clearanceM };
  });
}

/**
 * A ball around everywhere a move's eye goes between its first and last frame: the eye sampled eight times a frame, and
 * the radius grown by the longest step between samples, so the route between two samples is inside it too.
 */
export function moveBounds(m: Move, frames: number, fps: number): { readonly centre: Vec3; readonly radius: number } {
  const n = Math.max(1, (frames - 1) * 8);
  const eyes = Array.from({ length: n + 1 }, (_, k) => moveAt(m, ((frames - 1) / fps) * (k / n)).eye);
  const centre = mul(eyes.reduce((a, e) => add(a, e), [0, 0, 0] as Vec3), 1 / eyes.length);
  let radius = 0;
  let step = 0;
  eyes.forEach((e, k) => {
    radius = Math.max(radius, len(sub(e, centre)));
    if (k > 0) step = Math.max(step, len(sub(e, eyes[k - 1] as Vec3)));
  });
  return { centre, radius: radius + step + 1 };
}

// -- sampling ---------------------------------------------------------------------------------------------------------

export type Rng = () => number;

export const uniform = (rng: Rng, a: number, b: number): number => a + (b - a) * rng();
export const logUniform = (rng: Rng, a: number, b: number): number => Math.exp(uniform(rng, Math.log(a), Math.log(b)));
export const signed = (rng: Rng, a: number, b: number): number => (rng() < 0.5 ? -1 : 1) * uniform(rng, a, b);
export const pick = <T>(rng: Rng, items: readonly T[]): T => items[Math.min(items.length - 1, Math.floor(rng() * items.length))] as T;

/** A direction in the horizontal plane at a random heading, scaled to `speed`. */
export function horizontal(rng: Rng, speed: number): Vec3 {
  const a = uniform(rng, 0, 2 * Math.PI);
  return [Math.cos(a) * speed, 0, Math.sin(a) * speed];
}

/** A random direction perpendicular to `d` (unit), scaled to `speed`. */
export function sideways(rng: Rng, d: Vec3, speed: number): Vec3 {
  const a = Math.abs(d[1]) < 0.9 ? UP : ([1, 0, 0] as Vec3);
  const x = norm(cross(d, a));
  const y = cross(d, x);
  const w = uniform(rng, 0, 2 * Math.PI);
  return mul(add(mul(x, Math.cos(w)), mul(y, Math.sin(w))), speed);
}

/** What a world's sampler decides; the kind's motion terms are drawn by `shotMotion`. */
export interface Framing {
  readonly subject: string;
  readonly focus: Vec3;
  readonly distance0: number;
  readonly azimuth0: number;
  readonly elevation0: number;
  /** How far the elevation may climb or sink over the clip, radians per second (orbit and drift). */
  readonly elevationRate: number;
}

/**
 * The motion of a kind of shot, in proportion to the framing's distance so a home and the whole city move alike on screen.
 * Speeds are per second; a clip of F frames lasts (F - 1) / FPS seconds of it.
 */
export function shotMotion(rng: Rng, kind: ShotKind, f: Framing): Move {
  const d = f.distance0;
  const toEye = direction(f.azimuth0, f.elevation0);
  const still: Vec3 = [0, 0, 0];
  const base = { kind, subject: f.subject, focus: f.focus, distance0: d, azimuth0: f.azimuth0, elevation0: f.elevation0 };
  switch (kind) {
    case 'orbit':
      return { ...base, azimuthRate: signed(rng, 0.06, 0.22), elevationRate: signed(rng, 0, f.elevationRate), distanceRate: 0, truck: still, pan: still };
    case 'dolly':
      return { ...base, azimuthRate: 0, elevationRate: 0, distanceRate: signed(rng, 0.05, 0.18), truck: still, pan: still };
    case 'truck':
      return { ...base, azimuthRate: 0, elevationRate: 0, distanceRate: 0, truck: sideways(rng, toEye, d * uniform(rng, 0.04, 0.12)), pan: still };
    case 'pan':
      return { ...base, azimuthRate: 0, elevationRate: 0, distanceRate: 0, truck: still, pan: sideways(rng, toEye, d * uniform(rng, 0.06, 0.16)) };
    case 'drift':
      return {
        ...base,
        azimuthRate: signed(rng, 0.01, 0.08),
        elevationRate: signed(rng, 0, f.elevationRate / 2),
        distanceRate: signed(rng, 0.01, 0.06),
        truck: sideways(rng, toEye, d * uniform(rng, 0.01, 0.04)),
        pan: sideways(rng, toEye, d * uniform(rng, 0.01, 0.04)),
      };
  }
}

export interface PlannedPath {
  readonly move: Move;
  /** Paths drawn before this one passed (1 = the first did). */
  readonly attempts: number;
  readonly check: PathCheck;
  /** Why each refused attempt was refused, in order (the last few). */
  readonly refusals: readonly string[];
}

/** How many paths a clip may draw before the generator gives up on its seed and says so. */
export const MAX_ATTEMPTS = 400;

/** Draw framings from `sample` until one passes `checkPath`; the same stream gives the same path, attempts included. */
export function planPath(world: PathWorld, rng: Rng, sample: (rng: Rng) => Framing, frames: number, fps: number): PlannedPath {
  const refusals: string[] = [];
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    const framing = sample(rng);
    const kind = pick(rng, SHOT_KINDS);
    const move = shotMotion(rng, kind, framing);
    const check = checkPath(world, move, frames, fps);
    if (check.ok) return { move, attempts: attempt, check, refusals: refusals.slice(-5) };
    refusals.push(`${kind} on ${framing.subject}: ${check.reason}`);
  }
  throw new Error(`no path passed in ${MAX_ATTEMPTS} attempts; the last refusals:\n  ${refusals.slice(-5).join('\n  ')}`);
}
