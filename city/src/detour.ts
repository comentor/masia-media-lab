/**
 * Detours: the flight's way round things it would pass too close to. The nominal path is a pure function of time; a
 * detour is a smooth sideways shift of the EYE on top of it, planned once from samples of the nominal path. The target,
 * `up`, the beats and the timing are untouched, so the camera still looks at what it looked at and the zoom is the same;
 * only the eye steps aside by some hundreds of metres at 5 to 11 km from what it looks at.
 *
 * Two kinds of thing are kept away from:
 *  - the CENTRE of a node, to `nodeClearanceM`: a node's discs, cradles and gronos reach about 263 m from the centre, so
 *    600 m keeps the nearest surface 337 m from the eye and no cradle fills the frame;
 *  - the AXIS of a thick tube (an avenue), so that the tube takes at most `tubeFrameFraction` of the frame width: the eye
 *    stays at least `tubeClearanceM(r, aspect)` from the axis (about 10.9 r in 16:9, about 42 r in a phone portrait). A tube
 *    that cannot be in the frame (its nearest point is outside the view cone) takes none of it and is not kept away from.
 *
 * A detour is a cosine window of half width `DETOUR_BLEND_S` seconds, with a flat top for a tube the eye stays beside for
 * a while (one smooth shift, not a row of peaks). Planning samples the path every 1/240 s (30 m at 7 km/s, so a closest
 * approach is not lost between samples), finds every approach closer than needed, refines its minimum between samples, adds
 * a window that lifts the eye to the needed distance (plus 0.5 %), and repeats, because a shift away from one thing can
 * bring the eye nearer another.
 */
import { add, cross, dot, len, mul, norm, sub, type Vec3 } from './vec3';

/** Half width of a detour, seconds: a shift of the look direction over 11 km is then about 0.24 degrees per frame. */
export const DETOUR_BLEND_S = 0.5;
/** The nearest the eye comes to the centre of a node from the start of the node beat on, metres. */
export const NODE_CLEARANCE_M = 600;
/** The most of the frame width a tube may take, as a fraction. */
export const TUBE_FRAME_FRACTION = 0.15;
/** Slack added to the view cone round the frame before a tube counts as possibly in it, degrees. */
export const TUBE_VIEW_MARGIN_DEG = 10;

const PLAN_STEP_S = 1 / 240;
const PLAN_ROUNDS = 12;
const PLAN_SLACK = 1.005;
/** An approach within `need x (1 + this)` is looked at closely: between samples the distance to a tube sags by a few percent. */
const DETECT_MARGIN = 0.05;
const REFINE_STEPS = 16;

/** A tube: the axis from `a` to `b` and the radius `r`, metres. */
export interface Tube {
  readonly a: Vec3;
  readonly b: Vec3;
  readonly r: number;
}

/** What the eye keeps away from: a segment (a node is a segment of no length) and the least distance to it. */
export interface Obstacle {
  readonly a: Vec3;
  readonly b: Vec3;
  readonly need: number;
  readonly tube: boolean;
  readonly r: number;
  /** Half angle of the view cone (radians) a tube must be outside of to be ignored; unset for a node, which always counts. */
  readonly cone?: number;
}

/** One window of shift: centred on `t`, flat for `hold` seconds either side, peak shift `offset`. */
export interface Bump {
  readonly t: number;
  readonly hold: number;
  readonly offset: Vec3;
  readonly tube: boolean;
}

export interface DetourPlan {
  readonly bumps: readonly Bump[];
  /** Nearest the eye came to the centre of a node on the planned path, and on the nominal one, metres. */
  readonly nodeMinM: number;
  readonly nodeNominalMinM: number;
  /** Least distance over needed distance among the tubes that could be in the frame, planned and nominal. */
  readonly tubeMinRatio: number;
  readonly tubeNominalMinRatio: number;
  /** The same over every tube, in the frame or not. */
  readonly tubeMinRatioAll: number;
  readonly tubeNominalMinRatioAll: number;
}

const tanHalf = (fovDeg: number): number => Math.tan((fovDeg * Math.PI) / 360);

/**
 * The least distance from the eye to the axis of a tube of radius `r` for the tube to take at most `fraction` of the frame
 * width: its angular width at distance d is 2r/d (in tangents) and the frame is 2 tan(half height) x aspect wide, so
 * d >= r / (fraction x tan(half height) x aspect).
 */
export function tubeClearanceM(r: number, aspect: number, fovDeg: number, fraction: number = TUBE_FRAME_FRACTION): number {
  return r / (fraction * tanHalf(fovDeg) * aspect);
}

/** Half angle (radians) of the cone round the frame: its half diagonal plus `TUBE_VIEW_MARGIN_DEG`. */
export function tubeViewCone(aspect: number, fovDeg: number): number {
  const v = tanHalf(fovDeg);
  return Math.atan(Math.hypot(v, v * aspect)) + (TUBE_VIEW_MARGIN_DEG * Math.PI) / 180;
}

/** The point of the segment `a` to `b` nearest `p` (`a` when the segment has no length). */
export function closestOnSegment(p: Vec3, a: Vec3, b: Vec3): Vec3 {
  const abx = b[0] - a[0]; const aby = b[1] - a[1]; const abz = b[2] - a[2];
  const l2 = abx * abx + aby * aby + abz * abz;
  if (l2 <= 0) return a;
  const k = Math.min(1, Math.max(0, ((p[0] - a[0]) * abx + (p[1] - a[1]) * aby + (p[2] - a[2]) * abz) / l2));
  return [a[0] + abx * k, a[1] + aby * k, a[2] + abz * k];
}

/** Distance from `p` to the segment `a` to `b`; the hot loop of the planner, so it allocates nothing. */
export function distToSegment(p: Vec3, a: Vec3, b: Vec3): number {
  const abx = b[0] - a[0]; const aby = b[1] - a[1]; const abz = b[2] - a[2];
  const apx = p[0] - a[0]; const apy = p[1] - a[1]; const apz = p[2] - a[2];
  const l2 = abx * abx + aby * aby + abz * abz;
  const k = l2 > 0 ? Math.min(1, Math.max(0, (apx * abx + apy * aby + apz * abz) / l2)) : 0;
  const dx = apx - abx * k; const dy = apy - aby * k; const dz = apz - abz * k;
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

/**
 * Whether the tube can be in the frame of an eye that looks at `target`: the direction to its nearest point lies in the
 * cone `cone` (`tubeViewCone`) widened by the tube's own angular radius.
 */
export function tubeMayBeInFrame(eye: Vec3, target: Vec3, tube: Tube, cone: number): boolean {
  const v = sub(closestOnSegment(eye, tube.a, tube.b), eye);
  const l = len(v);
  if (l < 1e-9) return true;
  const limit = cone + Math.asin(Math.min(1, tube.r / l));
  return limit >= Math.PI || dot(norm(sub(target, eye)), v) / l >= Math.cos(limit);
}

const weight = (b: Bump, t: number): number => {
  const x = (Math.abs(t - b.t) - b.hold) / DETOUR_BLEND_S;
  if (x <= 0) return 1;
  return x >= 1 ? 0 : 0.5 * (1 + Math.cos(Math.PI * x));
};

/** The sum of every window's shift at time `t`. */
export function detourOffset(bumps: readonly Bump[], t: number): Vec3 {
  let o: Vec3 = [0, 0, 0];
  for (const b of bumps) {
    const w = weight(b, t);
    if (w > 0) o = add(o, mul(b.offset, w));
  }
  return o;
}

/**
 * Plan the detours of a path over `[t0, t1]` from the eye and the target of its nominal version. Every approach to an
 * obstacle closer than its `need` gets a window along the unit vector from the nearest point of the obstacle to the eye,
 * as deep as is missing; a node's window is at the moment of closest approach, a tube's flat across the whole approach.
 */
export function planDetours(
  eyeAt: (t: number) => Vec3,
  targetAt: (t: number) => Vec3,
  obstacles: readonly Obstacle[],
  t0: number,
  t1: number,
): DetourPlan {
  const n = Math.max(1, Math.ceil((t1 - t0) / PLAN_STEP_S));
  const times = Array.from({ length: n + 1 }, (_, i) => Math.min(t1, t0 + i * PLAN_STEP_S));
  const base = times.map(eyeAt);
  const targets = times.map(targetAt);
  const bumps: Bump[] = [];
  let nodeMinM = Infinity; let nodeNominalMinM = Infinity;
  let tubeMinRatio = Infinity; let tubeNominalMinRatio = Infinity;
  let tubeMinRatioAll = Infinity; let tubeNominalMinRatioAll = Infinity;
  for (let round = 0; round <= PLAN_ROUNDS; round += 1) {
    const eye = base.map((p, i) => add(p, detourOffset(bumps, times[i] as number)));
    const fresh: Bump[] = [];
    nodeMinM = Infinity; tubeMinRatio = Infinity; tubeMinRatioAll = Infinity;
    for (const o of obstacles) {
      const detect = o.need * (1 + DETECT_MARGIN);
      const trigger = o.need * (1 + (PLAN_SLACK - 1) / 2);
      const want = o.need * PLAN_SLACK;
      let runFrom = -1; let runTo = -1; let runAt = -1; let runD = Infinity;
      const note = (d: number): void => {
        if (o.tube) tubeMinRatio = Math.min(tubeMinRatio, d / o.need); else nodeMinM = Math.min(nodeMinM, d);
      };
      const inView = (e: Vec3, tg: Vec3): boolean => o.cone === undefined || tubeMayBeInFrame(e, tg, { a: o.a, b: o.b, r: o.r }, o.cone);
      // End of a run of samples that are too close: find its true minimum between samples and, if short of `trigger`, add a window.
      const close = (): void => {
        if (runAt < 0) return;
        let bestT = times[runAt] as number; let bestE = eye[runAt] as Vec3; let bestD = runD;
        const lo = times[Math.max(0, runAt - 1)] as number; const hi = times[Math.min(n, runAt + 1)] as number;
        for (let k = 0; k <= REFINE_STEPS; k += 1) {
          const t = lo + ((hi - lo) * k) / REFINE_STEPS;
          const e = add(eyeAt(t), detourOffset(bumps, t));
          const d = distToSegment(e, o.a, o.b);
          if (d < bestD) { bestD = d; bestT = t; bestE = e; }
        }
        note(bestD);
        if (bestD < trigger) {
          const q = closestOnSegment(bestE, o.a, o.b);
          let away = sub(bestE, q);
          if (len(away) < 1e-6) {
            // The eye is on the axis itself: any perpendicular to it will do (to the axis and to the vertical).
            const axis = norm(sub(o.b, o.a));
            const side = cross(axis, [0, 1, 0]);
            away = len(side) > 1e-6 ? side : cross(axis, [1, 0, 0]);
          }
          const at = o.tube ? ((times[runFrom] as number) + (times[runTo] as number)) / 2 : bestT;
          const hold = o.tube ? ((times[runTo] as number) - (times[runFrom] as number)) / 2 : 0;
          fresh.push({ t: at, hold, offset: mul(norm(away), want - bestD), tube: o.tube });
        }
        runFrom = -1; runTo = -1; runAt = -1; runD = Infinity;
      };
      for (let i = 0; i <= n; i += 1) {
        const d = distToSegment(eye[i] as Vec3, o.a, o.b);
        if (o.tube) tubeMinRatioAll = Math.min(tubeMinRatioAll, d / o.need);
        if (d < detect && inView(eye[i] as Vec3, targets[i] as Vec3)) {
          note(d);
          if (runFrom < 0) runFrom = i;
          runTo = i;
          if (d < runD) { runD = d; runAt = i; }
        } else {
          if (d >= detect) note(d);
          close();
        }
      }
      close();
    }
    if (round === 0) { nodeNominalMinM = nodeMinM; tubeNominalMinRatio = tubeMinRatio; tubeNominalMinRatioAll = tubeMinRatioAll; }
    if (fresh.length === 0 || round === PLAN_ROUNDS) break;
    bumps.push(...fresh);
  }
  return { bumps, nodeMinM, nodeNominalMinM, tubeMinRatio, tubeNominalMinRatio, tubeMinRatioAll, tubeNominalMinRatioAll };
}
