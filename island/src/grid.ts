import { sha256Hex } from "./rng.ts";

export interface Grid {
  readonly w: number;
  readonly h: number;
  readonly data: Float32Array;
}

export const makeGrid = (w: number, h: number, fill = 0): Grid => {
  const data = new Float32Array(w * h);
  if (fill !== 0) data.fill(fill);
  return { w, h, data };
};

export const smoothstep = (a: number, b: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

export const clamp = (x: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, x));

/** Apply f to every cell; returns a new grid. */
export function mapGrid(g: Grid, f: (v: number, x: number, y: number) => number): Grid {
  const out = makeGrid(g.w, g.h);
  for (let y = 0; y < g.h; y++) for (let x = 0; x < g.w; x++) out.data[y * g.w + x] = f(g.data[y * g.w + x]!, x, y);
  return out;
}

/** Separable Gaussian blur with clamped edges. sigma is in cells. */
export function gaussBlur(g: Grid, sigma: number): Grid {
  if (sigma <= 0) return { w: g.w, h: g.h, data: Float32Array.from(g.data) };
  const r = Math.max(1, Math.ceil(3 * sigma));
  const k = new Float64Array(2 * r + 1);
  let s = 0;
  for (let i = -r; i <= r; i++) {
    const v = Math.exp(-(i * i) / (2 * sigma * sigma));
    k[i + r] = v;
    s += v;
  }
  for (let i = 0; i < k.length; i++) k[i] = k[i]! / s;
  const { w, h } = g;
  const tmp = makeGrid(w, h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let acc = 0;
      for (let i = -r; i <= r; i++) acc += k[i + r]! * g.data[y * w + Math.min(w - 1, Math.max(0, x + i))]!;
      tmp.data[y * w + x] = acc;
    }
  }
  const out = makeGrid(w, h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let acc = 0;
      for (let i = -r; i <= r; i++) acc += k[i + r]! * tmp.data[Math.min(h - 1, Math.max(0, y + i)) * w + x]!;
      out.data[y * w + x] = acc;
    }
  }
  return out;
}

/** Percentile (0..1) of the values selected by `pick`. */
export function percentile(values: ArrayLike<number>, p: number): number {
  const a = Float64Array.from(values as ArrayLike<number>).sort();
  if (a.length === 0) return 0;
  return a[Math.min(a.length - 1, Math.floor(p * (a.length - 1) + 0.5))]!;
}

/**
 * Content hash of a height grid. Values are quantised to `quantum` (1 cm by
 * default) and written little-endian, so two runs agree even if the last float
 * bit differs between machines.
 */
export function hashGrid(g: Grid, quantum = 0.01): string {
  return sha256Hex(hashGridBytes(g, quantum));
}

/** The bytes `hashGrid` digests. The viewer digests them with WebCrypto, where node:crypto does not exist. */
export function hashGridBytes(g: Grid, quantum = 0.01): Uint8Array<ArrayBuffer> {
  const buf = new DataView(new ArrayBuffer(g.data.length * 4 + 8));
  buf.setUint32(0, g.w, true);
  buf.setUint32(4, g.h, true);
  for (let i = 0; i < g.data.length; i++) buf.setInt32(8 + i * 4, Math.round(g.data[i]! / quantum), true);
  return new Uint8Array(buf.buffer);
}
