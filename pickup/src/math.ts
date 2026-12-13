/** Small pure helpers shared by the scene: easing, a seeded hash and value noise. No real time, no unseeded random. */

export const DEG = Math.PI / 180;

export const clamp = (x: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, x));
export const clamp01 = (x: number): number => clamp(x, 0, 1);

/** smoothstep on [0, 1] */
export const smoothstep01 = (x: number): number => {
  const t = clamp01(x);
  return t * t * (3 - 2 * t);
};

/** GLSL smoothstep; works with e0 > e1 too (falls instead of rises) */
export const smoothstep = (e0: number, e1: number, x: number): number => smoothstep01((x - e0) / (e1 - e0));

/** 0 → 1 with an overshoot: a damped cosine; x is age / entrance time */
export const springIn = (x: number, decay: number, freqHz: number): number =>
  x >= 1 ? 1 : x <= 0 ? 0 : 1 - Math.exp(-decay * x) * Math.cos(2 * Math.PI * freqHz * x);

/** integer (x, y, seed) → [0, 1); 32-bit integer arithmetic only, so node and every browser give the same value */
export function hash2(x: number, y: number, seed: number): number {
  let h = Math.imul(x | 0, 0x27d4eb2d) ^ Math.imul(y | 0, 0x165667b1) ^ Math.imul(seed | 0, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

const fade = (t: number): number => t * t * t * (t * (t * 6 - 15) + 10);

/** 1D value noise in [-1, 1], quintic between integer knots */
export function noise1(x: number, seed: number): number {
  const i = Math.floor(x);
  const f = fade(x - i);
  const a = hash2(i, 0, seed) * 2 - 1;
  const b = hash2(i + 1, 0, seed) * 2 - 1;
  return a + (b - a) * f;
}

/** ease-out-back with strength s; it overshoots 1 by 4s³ / (27 (s+1)²) */
export const backOut = (u: number, s: number): number => 1 + (s + 1) * (u - 1) ** 3 + s * (u - 1) ** 2;
const backOvershoot = (s: number): number => (4 * s ** 3) / (27 * (s + 1) ** 2);

/** the strength s whose overshoot is `frac` of the way (bisection; the overshoot grows with s) */
export function backFor(frac: number): number {
  let lo = 0;
  let hi = 4;
  for (let n = 0; n < 60; n += 1) {
    const mid = (lo + hi) / 2;
    if (backOvershoot(mid) < frac) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

/** a 2D affine matrix in canvas `setTransform(a, b, c, d, e, f)` order: x' = a x + c y + e, y' = b x + d y + f */
export type Mat = readonly [number, number, number, number, number, number];

export const IDENTITY: Mat = [1, 0, 0, 1, 0, 0];

export function mul(m: Mat, n: Mat): Mat {
  return [
    m[0] * n[0] + m[2] * n[1],
    m[1] * n[0] + m[3] * n[1],
    m[0] * n[2] + m[2] * n[3],
    m[1] * n[2] + m[3] * n[3],
    m[0] * n[4] + m[2] * n[5] + m[4],
    m[1] * n[4] + m[3] * n[5] + m[5],
  ];
}
export const translate = (m: Mat, x: number, y: number): Mat => mul(m, [1, 0, 0, 1, x, y]);
export const rotate = (m: Mat, rad: number): Mat => mul(m, [Math.cos(rad), Math.sin(rad), -Math.sin(rad), Math.cos(rad), 0, 0]);
export const scale = (m: Mat, sx: number, sy: number): Mat => mul(m, [sx, 0, 0, sy, 0, 0]);
export const apply = (m: Mat, x: number, y: number): [number, number] => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
