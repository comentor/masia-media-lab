/** Tiny vector helpers. Plain tuples keep the generator free of three.js, so it runs in node tests and in the page alike. */
export type Vec3 = readonly [number, number, number];

export const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const mul = (a: Vec3, k: number): Vec3 => [a[0] * k, a[1] * k, a[2] * k];
export const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const len = (a: Vec3): number => Math.hypot(a[0], a[1], a[2]);
export const dist = (a: Vec3, b: Vec3): number => len(sub(a, b));

export function norm(a: Vec3): Vec3 {
  const l = len(a);
  return l > 0 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 0];
}

export const lerp = (a: Vec3, b: Vec3, w: number): Vec3 => add(mul(a, 1 - w), mul(b, w));

/** Spherical interpolation of two unit vectors. */
export function slerp(a: Vec3, b: Vec3, w: number): Vec3 {
  const th = Math.acos(Math.min(1, Math.max(-1, dot(a, b))));
  if (th < 1e-6) return a;
  const s = Math.sin(th);
  return norm(add(mul(a, Math.sin((1 - w) * th) / s), mul(b, Math.sin(w * th) / s)));
}

/** Rodrigues rotation of `v` around the unit axis `k` by `angle` radians. */
export function rotateAround(v: Vec3, k: Vec3, angle: number): Vec3 {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return add(add(mul(v, c), mul(cross(k, v), s)), mul(k, dot(k, v) * (1 - c)));
}

/** Any unit vector perpendicular to the unit vector `a` (stable: never the vertical axis itself). */
export function perpendicular(a: Vec3): Vec3 {
  const ref: Vec3 = Math.abs(a[1]) < 0.99 ? [0, 1, 0] : [1, 0, 0];
  return norm(cross(a, ref));
}
