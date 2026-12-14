/**
 * `poseAt(params, t)`: where every moving part is at layer second t. A pure function of its two arguments: no clock, no timer, no
 * randomness. The mechanism itself is one function, `mechanism(open, eject, hatch)`; time only decides the three numbers that go
 * into it (a start value and, from a world second on, a smootherstep ramp to 1). The second sphere, when there is one, is the
 * same mechanism held at its own petals, under a placement of its own (`secondPlacement`).
 */
import { add, mul, norm, type Vec3 } from '@masia-media-lab/city/vec3';
import { EM, ET, N0, hatchHinge, petalHinges, type Hinge } from './geometry';
import { dims, type Dims } from './model';
import type { SphereParams, Subject } from './params';

/** x, y, z, w. */
export type Quat = readonly [number, number, number, number];

export const smootherstep = (u: number): number => {
  const x = Math.min(1, Math.max(0, u));
  return x * x * x * (x * (x * 6 - 15) + 10);
};

export function quatAxisAngle(axis: Vec3, ang: number): Quat {
  const s = Math.sin(ang / 2);
  return [axis[0] * s, axis[1] * s, axis[2] * s, Math.cos(ang / 2)];
}

export function quatMul(a: Quat, b: Quat): Quat {
  const [ax, ay, az, aw] = a;
  const [bx, by, bz, bw] = b;
  return [aw * bx + ax * bw + ay * bz - az * by, aw * by - ax * bz + ay * bw + az * bx, aw * bz + ax * by - ay * bx + az * bw, aw * bw - ax * bx - ay * by - az * bz];
}

/** A part turned about a hinge line: the line's point, its direction and the signed angle. */
export interface Turn {
  readonly at: Vec3;
  readonly axis: Vec3;
  readonly angle: number;
}

/** The share of `eject` spent on the rails; the rest is the free flight along the rim. */
export const RAIL_SHARE = 0.5;

/** The mechanism at three numbers in [0, 1]. Coordinates of the home sphere (capsule: its own when it is alone). */
export interface Mechanism {
  readonly open: number;
  readonly eject: number;
  readonly hatch: number;
  /** One turn per petal (pinwheel order of `PETALS`). */
  readonly petals: readonly Turn[];
  /** How far the rails are out, metres: knee 1 slides half of it, knee 2 and the sled all of it, along +n0. */
  readonly railExt: number;
  /** The capsule's centre in the nest's frame, and how far it has flown along the rim. */
  readonly ballCentre: Vec3;
  readonly flownM: number;
  /** The top hatch, in capsule coordinates. */
  readonly hatchTurn: Turn;
  /** The nest's lit seams show only while it is shut. */
  readonly seamsLit: boolean;
}

const clamp01 = (v: number): number => Math.min(1, Math.max(0, v));
const turn = (h: Hinge, angle: number): Turn => ({ at: h.at, axis: h.axis, angle: h.sign * angle });

let cache: { d: Dims; petals: Hinge[]; hatch: Hinge } | null = null;
function fixed(): { d: Dims; petals: Hinge[]; hatch: Hinge } {
  if (!cache) {
    const d = dims();
    cache = { d, petals: petalHinges(d), hatch: hatchHinge(d) };
  }
  return cache;
}

/** The one opening function: open 0..1 swings all four petals, eject 0..1 runs the rails then frees the capsule, hatch 0..1. */
export function mechanism(open: number, eject: number, hatch: number, releaseM: number): Mechanism {
  const { d, petals, hatch: hh } = fixed();
  const o = clamp01(open);
  const e = clamp01(eject);
  const h = clamp01(hatch);
  const onRails = Math.min(1, e / RAIL_SHARE);
  const flight = e <= RAIL_SHARE ? 0 : (e - RAIL_SHARE) / (1 - RAIL_SHARE);
  const railExt = d.stroke * onRails;
  const flownM = releaseM * flight;
  return {
    open: o, eject: e, hatch: h,
    petals: petals.map((p) => turn(p, d.openRad * o)),
    railExt,
    ballCentre: add(mul(N0, d.cDock + railExt), mul(ET, flownM)),
    flownM,
    hatchTurn: turn(hh, d.openRad * h),
    seamsLit: o < 1e-6,
  };
}

export interface CameraPose {
  readonly position: Vec3;
  readonly target: Vec3;
  readonly up: Vec3;
  readonly fovDeg: number;
  readonly near: number;
  readonly far: number;
  readonly distance: number;
}

/** The second sphere: where it stands, how it is turned and scaled, and its own nest held at `secondOpen`. */
export interface SecondPose {
  readonly centre: Vec3;
  /** Turn about its own axis (+Y), the spin phase. */
  readonly quat: Quat;
  readonly scale: number;
  /** Its own mechanism: the petals at `secondOpen`, the rails folded, no capsule. */
  readonly mech: Mechanism;
  /** Radius of its bounding sphere (petals and rails out), metres. */
  readonly radius: number;
}

/** Where the second sphere stands: `secondDist` from the home sphere's centre, `secondAz` around its axis, `secondEl` up. */
export function secondPlacement(p: Pick<SphereParams, 'secondDist' | 'secondAz' | 'secondEl'>): Vec3 {
  const az = p.secondAz * DEG;
  const el = p.secondEl * DEG;
  return mul([Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el)], p.secondDist);
}

export interface SpherePose {
  /** Layer second and world second (w = (t + timeOffsetMs/1000) / slowmo). */
  readonly t: number;
  readonly w: number;
  readonly subject: Subject;
  readonly mech: Mechanism;
  /** The capsule in scene coordinates, or null when it is not drawn ('city'). */
  readonly ball: { readonly centre: Vec3; readonly quat: Quat } | null;
  /** The second sphere, or null when there is none (`second` off, or the capsule drawn alone). */
  readonly second: SecondPose | null;
  readonly roll: number;
  readonly heat: number;
  readonly charge: number;
  readonly camera: CameraPose;
}

/** A knob that, from world second `at` (unless at < 0), eases from its start value to 1 over `dur` world seconds. */
export function ramp(start: number, at: number, dur: number, w: number): number {
  if (at < 0 || w <= at) return clamp01(start);
  return clamp01(start + (1 - clamp01(start)) * smootherstep((w - at) / dur));
}

/** The capsule's orientation in the nest: its top toward the core (-n0), its front along the rim (+eT), its right +eM. */
export const NEST_QUAT: Quat = quatAxisAngle([1, 0, 0], -Math.PI / 2);

const DEG = Math.PI / 180;
/** The re-entry halo around the capsule, in capsule radii. */
export const HALO_PER_R = 1.45;

export function poseAt(p: SphereParams, tS: number): SpherePose {
  const t = tS + p.timeOffsetMs / 1000;
  const w = t / p.slowmo;
  const mech = mechanism(ramp(p.open, p.openAtS, p.openS, w), ramp(p.eject, p.ejectAtS, p.ejectS, w), ramp(p.hatch, p.hatchAtS, p.hatchS, w), p.releaseM);
  const roll = p.roll + p.rollRate * w;
  const rollAxis: Vec3 = [Math.sin(p.rollAxis), 0, Math.cos(p.rollAxis)];
  const rollQ = quatAxisAngle(rollAxis, roll);
  const ball = p.subject === 'city' ? null
    : p.subject === 'capsule' ? { centre: [0, 0, 0] as Vec3, quat: rollQ }
    : { centre: mech.ballCentre, quat: quatMul(NEST_QUAT, rollQ) };

  const { d } = fixed();
  const second: SecondPose | null = p.second && p.subject !== 'capsule'
    ? {
      centre: secondPlacement(p),
      quat: quatAxisAngle(EM, p.secondSpin * DEG),
      scale: p.secondScale,
      mech: mechanism(p.secondOpen, 0, 0, 0),
      radius: (p.secondNest ? d.rRelease + d.T : d.R) * p.secondScale,
    }
    : null;
  const nestMouth = mul(N0, d.R);
  const target: Vec3 = p.subject === 'capsule' ? [0, 0, 0]
    : p.camTarget === 'ball' && ball ? ball.centre
    : p.camTarget === 'nest' ? nestMouth
    : [0, 0, 0];
  const distance = p.camDistFrom > 0 && p.camMoveS > 0
    ? p.camMoveEase === 'linear'
      ? p.camDistFrom + (p.camDist - p.camDistFrom) * smootherstep(w / p.camMoveS)
      : Math.exp(Math.log(p.camDistFrom) + (Math.log(p.camDist) - Math.log(p.camDistFrom)) * smootherstep(w / p.camMoveS))
    : p.camDist;
  const az = (p.camAz + p.camAzRate * w) * DEG;
  const el = p.camEl * DEG;
  const dir = norm([Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el)]);
  const position = add(target, mul(dir, distance));
  // Clip planes from the bodies' bounding spheres: the home sphere with petals and rails out, and the capsule with its halo.
  const bodies: { c: Vec3; r: number }[] = [];
  if (p.subject !== 'capsule') bodies.push({ c: [0, 0, 0], r: d.rRelease + d.T });
  if (ball) bodies.push({ c: ball.centre, r: d.cr * HALO_PER_R });
  if (second) bodies.push({ c: second.centre, r: second.radius });
  const gaps = bodies.map((b) => Math.hypot(position[0] - b.c[0], position[1] - b.c[1], position[2] - b.c[2]));
  const nearest = Math.min(...gaps.map((g, i) => g - (bodies[i] as { r: number }).r));
  const farthest = Math.max(...gaps.map((g, i) => g + (bodies[i] as { r: number }).r));
  return {
    t, w, subject: p.subject, mech, ball, second, roll, heat: p.heat, charge: p.charge,
    camera: { position, target, up: EM, fovDeg: p.camFov, near: Math.max(0.05, 0.8 * nearest), far: farthest * 1.05, distance },
  };
}

