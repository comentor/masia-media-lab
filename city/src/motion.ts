/**
 * Motion measures for a camera move: what a viewer feels as smooth or jerky, read off the path one frame at a time.
 *
 * `measureMotion` samples a camera at frame times and reports, as peak, time of the peak and mean:
 *  - the TURN of the view direction, deg/s, and its change, deg/s per second (the vector difference of the angular
 *    velocities, so a steady turn about a fixed axis has no acceleration and a sudden change of axis does);
 *  - the SLIDE of the target: the point looked at in one frame, seen through the next frame's camera, in frame heights per
 *    second. A target that stays centred has none; a pan has some;
 *  - the ZOOM: d(ln D)/dt of the eye-to-target distance, 1/s, and its derivative, 1/s per second;
 *  - the TWIST of the image about the view axis, deg/s, after the turn of the view direction is taken out (parallel
 *    transport of the camera's up), the signed sum of it over the flight, and how many times `up` turns by more than a
 *    right angle in one frame (a flip: the picture rolls half a turn).
 * It reads only the camera, never a clock or a renderer, so the same path gives the same numbers anywhere. The numbers
 * are the proof the README quotes; the tests pin them with tolerances, not digits.
 */
import { add, cross, dot, len, mul, norm, sub, type Vec3 } from './vec3';

/** What a camera has to give: where it is, what it looks at, which way is up, and the vertical field of view. */
export interface MotionCamera {
  readonly position: Vec3;
  readonly target: Vec3;
  readonly up: Vec3;
  readonly fovDeg: number;
}

/** One measure over the flight: the largest absolute value, when it happens (s), and the mean absolute value. */
export interface Peak {
  readonly peak: number;
  readonly at: number;
  readonly mean: number;
}

export interface MotionReport {
  readonly frames: number;
  readonly fps: number;
  /** Degrees per second the view direction turns by. */
  readonly turn: Peak;
  /** Degrees per second, per second: how fast the angular velocity vector of the view direction changes. */
  readonly turnAccel: Peak;
  /** Frame heights per second the previous frame's target slides across the screen. */
  readonly slide: Peak;
  /** d(ln D)/dt, 1/s (D is the eye-to-target distance). */
  readonly zoom: Peak;
  /** d2(ln D)/dt2, 1/s per second. */
  readonly zoomAccel: Peak;
  /** Degrees per second the image turns about the view axis, beyond what the turn of the view direction explains. */
  readonly twist: Peak;
  /** Sum of the signed twist over the flight, degrees: how far the frame has rolled by the end. */
  readonly twistTotal: number;
  /** The largest angle between the `up` of two successive frames, degrees. */
  readonly upStepMaxDeg: number;
  /** Frames at which `up` turns by more than 90 degrees from the frame before. */
  readonly upFlips: number;
  /** The per-frame series behind the peaks: `t[i]` is the time of frame i; a speed has one value less than there are frames. */
  readonly series: {
    readonly t: readonly number[];
    readonly turn: readonly number[];
    readonly turnAccel: readonly number[];
    readonly slide: readonly number[];
    readonly zoom: readonly number[];
    readonly zoomAccel: readonly number[];
    readonly twist: readonly number[];
  };
}

const DEG = 180 / Math.PI;

function peakOf(values: readonly number[], times: readonly number[]): Peak {
  let peak = 0;
  let at = times[0] ?? 0;
  let sum = 0;
  values.forEach((v, i) => {
    const a = Math.abs(v);
    sum += a;
    if (a > peak) { peak = a; at = times[i] ?? at; }
  });
  return { peak, at, mean: values.length > 0 ? sum / values.length : 0 };
}

/** Rotation vector (axis x angle, radians) that takes unit vector `a` to unit vector `b` the short way. */
function rotationVector(a: Vec3, b: Vec3): Vec3 {
  const c = cross(a, b);
  const s = len(c);
  if (s < 1e-15) return [0, 0, 0];
  return mul(c, Math.atan2(s, dot(a, b)) / s);
}

/** The camera's own basis: forward, right, up (up is the input `up` made perpendicular to forward). */
function basis(c: MotionCamera): { f: Vec3; r: Vec3; u: Vec3 } {
  const f = norm(sub(c.target, c.position));
  const r = norm(cross(f, c.up));
  return { f, r, u: cross(r, f) };
}

/** Rodrigues rotation of `v` about the unit axis `k` by `angle`. */
function rotate(v: Vec3, k: Vec3, angle: number): Vec3 {
  const cs = Math.cos(angle);
  const sn = Math.sin(angle);
  return add(add(mul(v, cs), mul(cross(k, v), sn)), mul(k, dot(k, v) * (1 - cs)));
}

/**
 * Sample `cameraAt` at `i / fps` for i in 0 .. frames - 1 and measure the motion. The frames are the frames a render would
 * draw, so the numbers are what the film shows, not what the continuous path does between frames.
 */
export function measureMotion(cameraAt: (t: number) => MotionCamera, frames: number, fps: number): MotionReport {
  if (!Number.isInteger(frames) || frames < 4) throw new Error('measureMotion: at least four frames');
  if (!(fps > 0)) throw new Error('measureMotion: fps must be positive');
  const t = Array.from({ length: frames }, (_, i) => i / fps);
  const cams = t.map((s) => cameraAt(s));
  const bases = cams.map(basis);
  const lnD = cams.map((c) => Math.log(len(sub(c.position, c.target))));

  const omega: Vec3[] = [];
  const turn: number[] = [];
  const slide: number[] = [];
  const zoom: number[] = [];
  const twist: number[] = [];
  let upFlips = 0;
  let upStep = 0;
  let twistTotal = 0;
  for (let i = 0; i + 1 < frames; i += 1) {
    const a = bases[i] as ReturnType<typeof basis>;
    const b = bases[i + 1] as ReturnType<typeof basis>;
    const ca = cams[i] as MotionCamera;
    const cb = cams[i + 1] as MotionCamera;
    const w = rotationVector(a.f, b.f);
    omega.push(mul(w, DEG * fps));
    turn.push(len(w) * DEG * fps);
    // The point looked at in frame i, seen from frame i + 1: how far it is from the centre, in frame heights.
    const rel = sub(ca.target, cb.position);
    const depth = dot(rel, b.f);
    const half = Math.tan((cb.fovDeg * Math.PI) / 360);
    slide.push(depth > 0 ? (Math.hypot(dot(rel, b.r), dot(rel, b.u)) / (depth * half) / 2) * fps : Number.POSITIVE_INFINITY);
    zoom.push(((lnD[i + 1] as number) - (lnD[i] as number)) * fps);
    // Twist: carry frame i's up along the shortest turn to frame i + 1's view direction; what is left is the roll.
    const angle = len(w);
    const carried = angle < 1e-15 ? a.u : rotate(a.u, norm(w), angle);
    const roll = Math.atan2(dot(cross(carried, b.u), b.f), dot(carried, b.u));
    twist.push(roll * DEG * fps);
    twistTotal += roll * DEG;
    const upCos = Math.min(1, Math.max(-1, dot(norm(ca.up), norm(cb.up))));
    upStep = Math.max(upStep, Math.acos(upCos) * DEG);
    if (upCos < 0) upFlips += 1;
  }
  const turnAccel = omega.slice(1).map((w, i) => len(sub(w, omega[i] as Vec3)) * fps);
  const zoomAccel = zoom.slice(1).map((z, i) => (z - (zoom[i] as number)) * fps);

  const mid = t.slice(0, -1).map((s) => s + 0.5 / fps);
  const centre = t.slice(1, -1);
  return {
    frames, fps,
    turn: peakOf(turn, mid), turnAccel: peakOf(turnAccel, centre), slide: peakOf(slide, mid),
    zoom: peakOf(zoom, mid), zoomAccel: peakOf(zoomAccel, centre), twist: peakOf(twist, mid),
    twistTotal, upStepMaxDeg: upStep, upFlips,
    series: { t, turn, turnAccel, slide, zoom, zoomAccel, twist },
  };
}

const row = (name: string, unit: string, p: Peak, digits: number): string =>
  `${name.padEnd(22)}${p.peak.toFixed(digits).padStart(10)}  ${unit.padEnd(14)}at ${p.at.toFixed(2).padStart(6)} s   mean ${p.mean.toFixed(digits)}`;

/** The report as the plain table the README quotes. */
export function formatMotion(r: MotionReport): string {
  return [
    `${r.frames} frames at ${r.fps} fps`,
    row('view turn', 'deg/s', r.turn, 2),
    row('view turn change', 'deg/s per s', r.turnAccel, 2),
    row('target slide', 'heights/s', r.slide, 3),
    row('zoom d(lnD)/dt', '1/s', r.zoom, 3),
    row('zoom change', '1/s per s', r.zoomAccel, 3),
    row('image twist', 'deg/s', r.twist, 2),
    `${'twist over the flight'.padEnd(22)}${r.twistTotal.toFixed(1).padStart(10)}  deg`,
    `${'up, largest step'.padEnd(22)}${r.upStepMaxDeg.toFixed(1).padStart(10)}  deg/frame   flips ${r.upFlips}`,
  ].join('\n');
}
