import { hash2 } from "./rng.ts";

const fade = (t: number): number => t * t * t * (t * (t * 6 - 15) + 10);

/** Value noise on an integer lattice with a quintic fade. Returns [0, 1). */
export function valueNoise(x: number, y: number, seed: number): number {
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const u = fade(x - x0);
  const v = fade(y - y0);
  const a = hash2(x0, y0, seed);
  const b = hash2(x0 + 1, y0, seed);
  const c = hash2(x0, y0 + 1, seed);
  const d = hash2(x0 + 1, y0 + 1, seed);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

// Eight unit gradients. Gradient noise has no axis-aligned creases, which value noise does
// once it is folded into ridges (a straight line along a lattice edge reads as a fault).
const GX = [1, -1, 0, 0, 0.7071067811865476, -0.7071067811865476, 0.7071067811865476, -0.7071067811865476];
const GY = [0, 0, 1, -1, 0.7071067811865476, 0.7071067811865476, -0.7071067811865476, -0.7071067811865476];

/** Gradient (Perlin) noise, roughly in [-1, 1]. */
export function perlin(x: number, y: number, seed: number): number {
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const fx = x - x0;
  const fy = y - y0;
  const dot = (ix: number, iy: number, dx: number, dy: number) => {
    const k = Math.floor(hash2(ix, iy, seed) * 8);
    return GX[k]! * dx + GY[k]! * dy;
  };
  const u = fade(fx);
  const v = fade(fy);
  const n00 = dot(x0, y0, fx, fy);
  const n10 = dot(x0 + 1, y0, fx - 1, fy);
  const n01 = dot(x0, y0 + 1, fx, fy - 1);
  const n11 = dot(x0 + 1, y0 + 1, fx - 1, fy - 1);
  const r = n00 + (n10 - n00) * u + (n01 - n00) * v + (n00 - n10 - n01 + n11) * u * v;
  return Math.max(-1, Math.min(1, r * Math.SQRT2));
}

// A 3-4-5 rotation per octave: exact in floating point and it hides the lattice axes.
const rot = (x: number, y: number, k: number): [number, number] => [
  0.8 * x + 0.6 * y + 17.3 * k,
  -0.6 * x + 0.8 * y + 31.7 * k,
];

/** Fractal sum of value noise, normalised to [0, 1]. */
export function fbm(x: number, y: number, seed: number, octaves: number, gain = 0.5): number {
  let sum = 0;
  let norm = 0;
  let amp = 1;
  let px = x;
  let py = y;
  for (let o = 0; o < octaves; o++) {
    sum += amp * (0.5 + 0.5 * perlin(px, py, seed + o * 101));
    norm += amp;
    amp *= gain;
    [px, py] = rot(px * 2, py * 2, o + 1);
  }
  return sum / norm;
}

/** Ridged fractal: sharp crests, soft valleys. Normalised to [0, 1]. */
export function ridged(x: number, y: number, seed: number, octaves: number, gain = 0.5): number {
  let sum = 0;
  let norm = 0;
  let amp = 1;
  let px = x;
  let py = y;
  for (let o = 0; o < octaves; o++) {
    const r = 1 - Math.abs(perlin(px, py, seed + o * 101));
    sum += amp * r * r;
    norm += amp;
    amp *= gain;
    [px, py] = rot(px * 2, py * 2, o + 1);
  }
  return sum / norm;
}
