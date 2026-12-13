/**
 * The flight: one continuous camera move, a pure function of time. `cameraAt(t)` never reads a clock, so any frame can be
 * rendered on its own, in any order, twice. Two laws: the film's (`zoomout`, `short`; one to one, what differs is listed in the
 * README, "The flight") and the first one, the miniature's (`mini`; below). `FlightVariant.law` says which a variant flies.
 *
 *  - DISTANCE is exponential. The scale grows about x10,000 from one home to the whole city and on out into space, so ln D is
 *    what moves evenly. ln D at the rungs is joined by a monotone cubic (PCHIP), so the zoom speed has no kink at a rung.
 *  - TIME is laid out in ln D, not per rung: every fly-out between two stops has the same MEAN zoom speed (`cruise`, ln D/s),
 *    and its duration is proportional to its ln D. Each fly-out is a cubic Hermite with slow ends.
 *  - BEATS are the moments the voice names a rung. The camera nearly parks there (a quarter of the cruise speed, not zero),
 *    so a beat is a short window `[start, end]` with a middle `at`. A rung without a beat is a pass-through: the path takes
 *    only its distance (the shape of ln D) and the framing glides straight from one stop to the next.
 *  - FRAMING (target, direction, up) is a smoother-step blend between neighbouring stops, driven by where the rung index u
 *    (the inverse of ln D(u)) is between them; `blendSpreadS` averages u over a window so a large turn is spread over the
 *    neighbouring half beats. Direction is a slerp, the camera orbits slowly about "up", quick in the hold and slowing to a
 *    cruise. `up` is kept in one hemisphere from stop to stop, so the blend never passes through zero and the frame never
 *    rolls half a turn.
 *  - DETOURS (optional, `detour.ts`): the eye steps aside from node centres and thick tubes on top of the nominal path.
 * Three variants are named: `zoomout` (40 s, the default), `short` (22.5 s, with the floor) and `mini` (6 s, four rungs).
 *
 * THE FIRST LAW (`mini`, and the film layers and the example, which fly four rungs in 6 s to 20 s) is the flight as it was before
 * the film's law came: the same times and keys, and the same blend, with four differences, all in how the framing follows ln D.
 * The rung index is linear in ln D between rungs (not the inverse of the monotone cubic), the orbit is one eased 0.3 rad turn
 * over the flight (not a speed that settles to a cruise), "up" is not turned into one hemisphere, and every middle rung is a stop,
 * even with a beat of 0 s. On four rungs the film's law turns the camera faster (README, "The flight"), so the miniature keeps
 * the first; its frames are the same as they were, to the pixel.
 */
import { detourOffset, planDetours, tubeClearanceM, tubeViewCone, type Bump, type Obstacle, type Tube } from './detour';
import { add, dot, len, lerp, mul, norm, rotateAround, slerp, sub, type Vec3 } from './vec3';

export const FLIGHT_FOCAL_MM = 35;
/** Vertical field of view of a 35 mm lens on a full-frame sensor (24 mm high), degrees. */
export const FOV_DEG = (2 * Math.atan(12 / FLIGHT_FOCAL_MM) * 180) / Math.PI;

/** The rungs in the order of the flight; a variant flies a subset. */
export const RUNG_IDS = ['sphere', 'grono', 'node', 'floor', 'dandelions', 'city', 'max'] as const;
export type RungId = (typeof RUNG_IDS)[number];

export interface Rung {
  readonly id: RungId;
  readonly target: Vec3;
  /** Unit vector from the target to the eye. */
  readonly dir: Vec3;
  readonly up: Vec3;
  /** Eye-to-target distance that frames the rung, metres. */
  readonly distance: number;
}

/** `film`: the film's law. `first`: the first law, the miniature's, kept as it was (see the head of this file). */
export type FlightLaw = 'film' | 'first';

export interface FlightVariant {
  /** Its name: what `--flight` and `?flight=` take. */
  readonly id: string;
  /** The law it flies. */
  readonly law: FlightLaw;
  /**
   * Whether the viewer offers it for `?flight=`. The bake, the control pack and the measure fly every flight; `short` is not offered
   * because its turn to the floor's "up" rolls the picture at up to 183 deg/s (README, "How smooth it is").
   */
  readonly inViewer: boolean;
  readonly seconds: number;
  readonly fps: number;
  /** The rungs it flies, in order; the last is the one it arrives at and drifts on. */
  readonly rungs: readonly RungId[];
  /** Hold on the first rung, seconds. */
  readonly holdS: number;
  /** Length of the beat of each middle rung that has one; a middle rung with no entry is a pass-through (the first law: a stop of 0 s). */
  readonly beatS: Readonly<Partial<Record<RungId, number>>>;
  /** From arrival on the last rung to the end, seconds. */
  readonly finalS: number;
  /** How much further (in ln D) the camera drifts back during the final. */
  readonly finalDriftLn: number;
  /** Speed at the very end, as a fraction of beat speed (0: the frame settles and stops). */
  readonly endPace: number;
  /** Extra air round the grono at its beat (the grono's distance is multiplied by it; the rung planner applies it). */
  readonly gronoAir: number;
  /** Half width of the window over which the rung index is averaged for target, direction and up, seconds; 0 for none. */
  readonly blendSpreadS: number;
  /** Least distance of the eye from the centre of any node from the node beat on, metres; unset: no detour for nodes. */
  readonly nodeClearanceM?: number;
  /** Most of the frame width a tube may take from the node beat on; unset: no detour for tubes. */
  readonly tubeFrameFraction?: number;
}

/** Hold on the first rung, seconds. */
export const FLIGHT_HOLD_S = 3;
/** The beat of the grono and of the node, seconds. */
export const FLIGHT_BEAT_S = 1;
/** The beat on the floor of the city, seconds. */
export const FLIGHT_FLOOR_S = 2.5;
/** The beats on the dandelions (the wide view) and on the whole city, seconds. */
export const FLIGHT_WIDE_S = 2.5;
export const FLIGHT_CITY_S = 2.5;
/** From arrival on the last rung to the end, seconds. */
export const FLIGHT_FINAL_S = 3.5;

/** The zoom-out: sphere, grono, node, dandelions, city, then out into space. 40 s at 30 fps = 1200 frames. */
export const ZOOMOUT_FLIGHT: FlightVariant = {
  id: 'zoomout', law: 'film', inViewer: true, seconds: 40, fps: 30, rungs: ['sphere', 'grono', 'node', 'dandelions', 'city', 'max'],
  holdS: FLIGHT_HOLD_S, beatS: { grono: FLIGHT_BEAT_S, node: FLIGHT_BEAT_S, dandelions: FLIGHT_WIDE_S, city: FLIGHT_CITY_S },
  finalS: FLIGHT_FINAL_S, finalDriftLn: 0.05, endPace: 0.2, gronoAir: 1.35, blendSpreadS: 0,
};

/** The short one: 20 s and the floor's 2.5 s, ends on the whole city; the dandelions are only passed. 22.5 s = 675 frames. */
export const SHORT_FLIGHT: FlightVariant = {
  id: 'short', law: 'film', inViewer: false, seconds: 20 + FLIGHT_FLOOR_S, fps: 30, rungs: ['sphere', 'grono', 'node', 'floor', 'dandelions', 'city'],
  holdS: 1.5, beatS: { grono: FLIGHT_BEAT_S, node: FLIGHT_BEAT_S, floor: FLIGHT_FLOOR_S },
  finalS: 4, finalDriftLn: 0.1, endPace: 0, gronoAir: 1.2, blendSpreadS: 1, nodeClearanceM: 600, tubeFrameFraction: 0.15,
};

/** The miniature: four rungs in 6 s at 30 fps = 180 frames, for tests and for a quick look; the first law. */
export const MINI_FLIGHT: FlightVariant = {
  id: 'mini', law: 'first', inViewer: true, seconds: 6, fps: 30, rungs: ['sphere', 'grono', 'node', 'city'], holdS: 0.6, beatS: { grono: 0.5, node: 0.5 },
  finalS: 1.2, finalDriftLn: 0.06, endPace: 0, gronoAir: 1, blendSpreadS: 0,
};

/** The flight the viewer, the bake, the control pack and the example play unless told otherwise. */
export const DEFAULT_FLIGHT: FlightVariant = ZOOMOUT_FLIGHT;

export const FLIGHTS: Readonly<Record<string, FlightVariant>> = {
  [ZOOMOUT_FLIGHT.id]: ZOOMOUT_FLIGHT, [SHORT_FLIGHT.id]: SHORT_FLIGHT, [MINI_FLIGHT.id]: MINI_FLIGHT,
};

/** A named flight, or an error that lists the names. */
export function flightNamed(name: string): FlightVariant {
  const v = FLIGHTS[name];
  if (!v) throw new Error(`unknown flight "${name}"; the flights are ${Object.keys(FLIGHTS).join(', ')}`);
  return v;
}

/**
 * The flight the viewer plays for `?flight=<name>`: the named one, or the default one when the name is unknown, as an unknown size
 * is, or when the flight is one the viewer does not offer (`short`).
 */
export function viewerFlight(name: string | null): FlightVariant {
  const v = name !== null && Object.hasOwn(FLIGHTS, name) ? FLIGHTS[name] : undefined;
  return v?.inViewer ? v : DEFAULT_FLIGHT;
}

export interface FlightBeat {
  readonly id: RungId;
  /** Index of the rung in the flight's rungs. */
  readonly rung: number;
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
  /** Fractional rung index: 0 = first rung ... last = arrival, then past it while the camera drifts on. */
  readonly rung: number;
}

/** What the detours did (only for a variant that asks for them, over a city that gives obstacles). */
export interface FlightDetours {
  /** The least distance asked of the eye to any node centre, metres. */
  readonly requiredM: number;
  /** The least distance planned and the least on the nominal path, metres. */
  readonly minM: number;
  readonly nominalMinM: number;
  /** Windows added, for nodes and tubes together. */
  readonly bumps: number;
  readonly tubes?: {
    readonly count: number;
    readonly frameFraction: number;
    /** Least distance over needed distance for the tubes that could be in the frame; planned and nominal. */
    readonly minRatio: number;
    readonly nominalMinRatio: number;
    /** The most of the frame width any tube takes, planned and nominal. */
    readonly maxFrameFraction: number;
    readonly nominalMaxFrameFraction: number;
    readonly bumps: number;
  };
}

export interface FlightPath {
  readonly variant: FlightVariant;
  readonly seconds: number;
  readonly rungs: readonly Rung[];
  readonly beats: readonly FlightBeat[];
  /** Mean zoom speed of the fly-outs, ln D per second. */
  readonly cruise: number;
  /** Zoom speed inside a beat, ln D per second. */
  readonly beatSpeed: number;
  readonly frames: number;
  readonly lnDistanceAt: (t: number) => number;
  /** Fractional rung index at time `t`. */
  readonly rungAt: (t: number) => number;
  readonly cameraAt: (t: number) => FlightCamera;
  readonly frameTime: (frame: number) => number;
  readonly detours?: FlightDetours;
}

export interface FlightOptions {
  /** Width over height of the frame (16/9): what the tubes' clearance depends on. */
  readonly aspect?: number;
  /** Centres of the nodes the eye keeps `variant.nodeClearanceM` from. */
  readonly avoid?: readonly Vec3[];
  /** Thick tubes the eye keeps off, so that each takes at most `variant.tubeFrameFraction` of the frame width. */
  readonly tubes?: readonly Tube[];
}

/** Fraction of cruise speed the camera keeps inside a beat. */
const BEAT_PACE = 0.25;
/** How close (ln D) to the last rung the camera arrives before the final drift. */
const ARRIVE_LN = 0.01;
/** How far (ln D per second of hold, in units of beat speed) the hold creeps back. */
const HOLD_LN_PER_S = 0.4;
/** Samples of the rung index in the blend window, evenly spaced. */
const BLEND_SAMPLES = 9;
/** Orbit speed about "up", radians per second: quick in the hold, then easing to the cruise speed between 1.5 s and 4.5 s. */
export const FLIGHT_ORBIT_HOLD = 0.035;
export const FLIGHT_ORBIT_CRUISE = 0.012;
/** The first law's orbit about "up": this many radians over the whole flight, eased out, so it shows in the hold and has settled by the end. */
const ORBIT_TOTAL_FIRST = 0.3;

export const smoother = (x: number): number => {
  const c = Math.min(1, Math.max(0, x));
  return c * c * c * (c * (c * 6 - 15) + 10);
};

/** The orbit angle at time `t`: the integral of the speed, which is closed-form (the integral of smoother is x^6 - 3x^5 + 2.5x^4). */
export function orbitAngle(t: number): number {
  const tt = Math.max(0, t);
  const s = Math.min(4.5, tt);
  const x = Math.min(1, Math.max(0, (s - 1.5) / 3));
  const fade = s <= 1.5 ? s : s - 3 * (x ** 6 - 3 * x ** 5 + 2.5 * x ** 4);
  return FLIGHT_ORBIT_CRUISE * tt + (FLIGHT_ORBIT_HOLD - FLIGHT_ORBIT_CRUISE) * fade;
}

type Key = readonly [t: number, lnD: number, slope: number];

/** A beat before it is put on frames. */
type BeatSpan = Omit<FlightBeat, 'frameStart' | 'frameEnd' | 'frameAt'>;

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

/** Slopes of the monotone cubic through points at u = 0, 1, ..., n - 1 (Fritsch-Carlson): monotone data give a monotone curve. */
function pchipSlopes(y: readonly number[]): number[] {
  const n = y.length;
  const d = y.slice(1).map((v, i) => v - (y[i] as number));
  const m = new Array<number>(n).fill(0);
  m[0] = d[0] as number;
  m[n - 1] = d[n - 2] as number;
  for (let i = 1; i < n - 1; i += 1) {
    const a = d[i - 1] as number;
    const b = d[i] as number;
    m[i] = a * b <= 0 ? 0 : (2 * a * b) / (a + b);
  }
  return m;
}

/**
 * ln D as a smooth function of the rung index u, and its inverse. Past the last rung ln D goes on with the last slope, so
 * the camera can drift on beyond it and the index stays defined.
 */
function ladder(lnD: readonly number[], law: FlightLaw): { readonly uAt: (L: number) => number } {
  const last = lnD.length - 1;
  if (law === 'first') return { uAt: (L) => linearIndexAt(lnD, L) };
  const slope = pchipSlopes(lnD);
  const lnDAt = (u: number): number => {
    const uc = Math.min(last, Math.max(0, u));
    const i = Math.min(last - 1, Math.floor(uc));
    const s = uc - i;
    const s2 = s * s;
    const s3 = s2 * s;
    const base = (2 * s3 - 3 * s2 + 1) * (lnD[i] as number) + (s3 - 2 * s2 + s) * (slope[i] as number)
      + (-2 * s3 + 3 * s2) * (lnD[i + 1] as number) + (s3 - s2) * (slope[i + 1] as number);
    return u > last ? base + (u - last) * (slope[last] as number) : base;
  };
  const uAt = (L: number): number => {
    if (L <= (lnD[0] as number)) return 0;
    if (L >= (lnD[last] as number)) return last + (L - (lnD[last] as number)) / Math.max(1e-9, slope[last] as number);
    let i = 0;
    while (i < last - 1 && L >= (lnD[i + 1] as number)) i += 1;
    if (L === (lnD[i] as number)) return i;
    // ln D(u) is monotone, so the root is bracketed by the segment L falls in.
    let lo = i;
    let hi = i + 1;
    for (let k = 0; k < 50; k += 1) {
      const mid = (lo + hi) / 2;
      if (lnDAt(mid) < L) lo = mid; else hi = mid;
    }
    return (lo + hi) / 2;
  };
  return { uAt };
}

/** The first law's rung index: linear in ln D between neighbours, 0 below the first rung and the last index above the last. */
function linearIndexAt(lnD: readonly number[], L: number): number {
  const last = lnD.length - 1;
  if (L <= (lnD[0] as number)) return 0;
  if (L >= (lnD[last] as number)) return last;
  let i = 0;
  while (i < last - 1 && L >= (lnD[i + 1] as number)) i += 1;
  return i + (L - (lnD[i] as number)) / ((lnD[i + 1] as number) - (lnD[i] as number));
}

/** Indices of the middle rungs that have a beat: the stops. A middle rung without one is passed through (the first law: all are stops). */
function stopRungs(v: FlightVariant): number[] {
  const stops: number[] = [];
  for (let i = 1; i < v.rungs.length - 1; i += 1) if (v.law === 'first' || (v.beatS[v.rungs[i] as RungId] ?? 0) > 0) stops.push(i);
  return stops;
}

/** The rungs that frame the picture: the first, every stop, the last. A pass-through gives distance only. */
function framingAnchors(v: FlightVariant): number[] {
  return [0, ...stopRungs(v), v.rungs.length - 1];
}

/**
 * Beats and time keys from the rungs' ln D. A key is [t, ln D, d ln D/dt]. Each fly-out between stops lasts its delta ln D
 * over ONE cruise speed, so x4, x2.5, x22 take time in proportion, not equally. The ends of a fly-out, at the beats, have
 * the beat speed, a quarter of the cruise: between them the Hermite peaks at about 1.4 x cruise, a gentle ease in and out.
 */
function timeline(lnD: readonly number[], v: FlightVariant): { readonly beats: readonly BeatSpan[]; readonly keys: readonly Key[]; readonly cruise: number; readonly beatSpeed: number } {
  const last = lnD.length - 1;
  const l = (i: number): number => lnD[i] as number;
  const dur = (i: number): number => v.beatS[v.rungs[i] as RungId] ?? 0;
  const stops = stopRungs(v);
  const beatsS = stops.reduce((a, i) => a + dur(i), 0);
  const flyS = v.seconds - v.holdS - beatsS - v.finalS;
  if (flyS <= 0) throw new Error('flightPath: hold + beats + final leave no time to fly');
  const vb = (BEAT_PACE * Math.max(1e-6, l(last) - l(0))) / flyS;
  // The hold creeps back by 0.4 x beat speed per second, so the Hermite from the hold to the first fly-out stays monotone.
  const holdLn = HOLD_LN_PER_S * v.holdS * vb;
  const eps = 1e-6;
  const seg: number[] = [];
  let from = l(0) + holdLn;
  for (const i of stops) {
    seg.push(Math.max(eps, l(i) - (vb * dur(i)) / 2 - from));
    from = l(i) + (vb * dur(i)) / 2;
  }
  seg.push(Math.max(eps, l(last) - ARRIVE_LN - from));
  const cruise = seg.reduce((a, b) => a + b, 0) / flyS;
  const keys: Key[] = [[0, l(0), 0], [v.holdS, l(0) + holdLn, vb]];
  const beats: BeatSpan[] = [{ id: v.rungs[0] as RungId, rung: 0, start: 0, end: v.holdS, at: v.holdS / 2 }];
  let t = v.holdS;
  stops.forEach((i, k) => {
    const start = t + (seg[k] as number) / cruise;
    const end = start + dur(i);
    keys.push([start, l(i) - (vb * dur(i)) / 2, vb], [end, l(i) + (vb * dur(i)) / 2, vb]);
    beats.push({ id: v.rungs[i] as RungId, rung: i, start, end, at: (start + end) / 2 });
    t = end;
  });
  const arrive = t + (seg[stops.length] as number) / cruise;
  // A slope above 3 x (rise / run) at either end of a Hermite overshoots and comes back (Fritsch-Carlson). The film's two
  // variants stay under it by themselves; the miniature's last segment is short on zoom and long in time, so it is capped.
  const cap = (0.97 * 3 * (ARRIVE_LN + v.finalDriftLn)) / (v.seconds - arrive);
  keys.push([arrive, l(last) - ARRIVE_LN, Math.min(0.4 * vb, cap)], [v.seconds, l(last) + v.finalDriftLn, Math.min(v.endPace * vb, cap)]);
  beats.push({ id: v.rungs[last] as RungId, rung: last, start: arrive, end: v.seconds, at: arrive + 0.5 });
  return { beats, keys, cruise, beatSpeed: vb };
}

/**
 * The flight over `rungsIn` (every rung of the variant, in any order; the rest are ignored). `options` carry what the
 * detours keep away from: without `avoid` and `tubes`, or for a variant without `nodeClearanceM` and `tubeFrameFraction`,
 * the path is the nominal one.
 */
export function flightPath(rungsIn: readonly Rung[], variant: FlightVariant = DEFAULT_FLIGHT, options: FlightOptions = {}): FlightPath {
  if (variant.rungs.length < 2) throw new Error('flightPath: at least two rungs');
  const picked = variant.rungs.map((id) => {
    const r = rungsIn.find((x) => x.id === id);
    if (!r) throw new Error(`flightPath: the flight "${variant.id}" needs the rung "${id}", and there is only ${rungsIn.map((x) => x.id).join(', ')}`);
    return r;
  });
  const lnD = picked.map((r) => Math.log(r.distance));
  for (let i = 1; i < lnD.length; i += 1) {
    if ((lnD[i] as number) <= (lnD[i - 1] as number)) throw new Error(`flightPath: rung "${picked[i]?.id}" is not further out than "${picked[i - 1]?.id}"`);
  }
  // Keep "up" of neighbouring framing rungs in one hemisphere: a blend of opposite ups passes through zero and the frame
  // would turn half a turn in one step. Each is compared with the one before it that frames the picture.
  const anchors = framingAnchors(variant);
  let refUp: Vec3 | undefined;
  const rungs: readonly Rung[] = picked.map((r, i) => {
    if (variant.law === 'first' || !anchors.includes(i)) return r;
    const out = refUp && dot(refUp, r.up) < 0 ? { ...r, up: mul(r.up, -1) } : r;
    refUp = out.up;
    return out;
  });

  const last = rungs.length - 1;
  const lad = ladder(lnD, variant.law);
  const tl = timeline(lnD, variant);
  const frames = Math.round(variant.seconds * variant.fps);
  const frameOf = (s: number): number => Math.min(frames - 1, Math.max(0, Math.round(s * variant.fps)));
  const beats: FlightBeat[] = tl.beats.map((b) => ({
    ...b,
    frameStart: Math.min(frames - 1, Math.ceil(b.start * variant.fps - 1e-9)),
    frameEnd: Math.min(frames - 1, Math.floor(b.end * variant.fps + 1e-9)),
    frameAt: frameOf(b.at),
  }));

  const lnDistanceAt = (s: number): number => hermite(tl.keys, s);
  const rungAt = (s: number): number => lad.uAt(lnDistanceAt(s));
  /** The rung index the framing follows: the index averaged over +-blendSpreadS, so a large turn is spread over the half beats beside it. */
  const framingU = (s: number): number => {
    const h = variant.blendSpreadS;
    if (!(h > 0)) return rungAt(s);
    let sum = 0;
    for (let k = 0; k < BLEND_SAMPLES; k += 1) sum += rungAt(Math.min(variant.seconds, Math.max(0, s + h * ((2 * (k + 0.5)) / BLEND_SAMPLES - 1))));
    return sum / BLEND_SAMPLES;
  };

  const nominalAt = (s: number): FlightCamera => {
    const u = rungAt(s);
    const uc = Math.min(last, Math.max(0, framingU(s)));
    let k = 0;
    while (k < anchors.length - 2 && uc >= (anchors[k + 1] as number)) k += 1;
    const ia = anchors[k] as number;
    const ib = anchors[k + 1] as number;
    const w = smoother((uc - ia) / (ib - ia));
    const a = rungs[ia] as Rung;
    const b = rungs[ib] as Rung;
    const target = lerp(a.target, b.target, w);
    const up = norm(lerp(a.up, b.up, w));
    const d = Math.exp(lnDistanceAt(s));
    const x = Math.min(1, Math.max(0, s / variant.seconds));
    const orbit = variant.law === 'first' ? ORBIT_TOTAL_FIRST * x * (2 - x) : orbitAngle(s);
    const dir = rotateAround(slerp(a.dir, b.dir, w), up, orbit);
    const position = add(target, mul(dir, d));
    return { position, target, up, fovDeg: FOV_DEG, ...clipPlanes(d), distance: len(sub(position, target)), rung: u };
  };

  // Detours: only the eye moves, from the start of the node beat to the end.
  const aspect = options.aspect ?? 16 / 9;
  const obstacles: Obstacle[] = [];
  if (variant.nodeClearanceM !== undefined) for (const c of options.avoid ?? []) obstacles.push({ a: c, b: c, need: variant.nodeClearanceM, tube: false, r: 0 });
  const tubeCount = variant.tubeFrameFraction !== undefined ? (options.tubes?.length ?? 0) : 0;
  if (variant.tubeFrameFraction !== undefined) {
    const cone = tubeViewCone(aspect, FOV_DEG);
    for (const tube of options.tubes ?? []) {
      obstacles.push({ a: tube.a, b: tube.b, need: tubeClearanceM(tube.r, aspect, FOV_DEG, variant.tubeFrameFraction), tube: true, r: tube.r, cone });
    }
  }
  const plan = obstacles.length > 0
    ? planDetours((s) => nominalAt(s).position, (s) => nominalAt(s).target, obstacles, beats.find((b) => b.id === 'node')?.start ?? 0, variant.seconds)
    : undefined;
  const bumps: readonly Bump[] = plan?.bumps ?? [];
  const cameraAt = (s: number): FlightCamera => {
    const c = nominalAt(s);
    if (bumps.length === 0) return c;
    const o = detourOffset(bumps, s);
    if (o[0] === 0 && o[1] === 0 && o[2] === 0) return c;
    const position = add(c.position, o);
    return { ...c, position, distance: len(sub(position, c.target)) };
  };
  const fraction = variant.tubeFrameFraction;
  const detours: FlightDetours | undefined = plan
    ? {
      requiredM: variant.nodeClearanceM ?? 0, minM: plan.nodeMinM, nominalMinM: plan.nodeNominalMinM, bumps: bumps.length,
      ...(fraction !== undefined && tubeCount > 0
        ? {
          tubes: {
            count: tubeCount, frameFraction: fraction, minRatio: plan.tubeMinRatio, nominalMinRatio: plan.tubeNominalMinRatio,
            maxFrameFraction: fraction / plan.tubeMinRatio, nominalMaxFrameFraction: fraction / plan.tubeNominalMinRatio,
            bumps: bumps.filter((b) => b.tube).length,
          },
        }
        : {}),
    }
    : undefined;

  return {
    variant, seconds: variant.seconds, rungs, beats, cruise: tl.cruise, beatSpeed: tl.beatSpeed, frames, lnDistanceAt, rungAt, cameraAt,
    frameTime: (frame) => frame / variant.fps, ...(detours ? { detours } : {}),
  };
}

/**
 * Fractional rung index at ln D `L`, given the rungs' ln D in order. The film's law: the inverse of the smooth curve the flight
 * draws ln D through the rungs (so a rung's own ln D is its own index), 0 below the first, past the last index above the last.
 * The first law: linear between neighbours, the last index above the last. The flight blends its framing by it; the viewer
 * names the rung by it.
 */
export function rungIndexAt(lnD: readonly number[], L: number, law: FlightLaw = 'film'): number {
  return ladder(lnD, law).uAt(L);
}

/** Near and far planes for an eye `distance` metres from what it looks at, so depth keeps its precision from 57 m to 500 km. */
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
