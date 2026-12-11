import type { Rgba } from './png.ts';

/** Small deterministic generator (mulberry32), so every synthetic frame is the same bytes on every machine. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface RidgeOptions {
  width: number;
  height: number;
  /** Which landscape. Different seeds put the ridges in different places. */
  seed?: number;
  /** Move the whole picture sideways by this many pixels. */
  shiftPx?: number;
  /** Bend the ridges: a sideways wave of this amplitude (pixels) that grows down the frame. */
  warpPx?: number;
  /** Uniform noise amplitude, 0..255. */
  noise?: number;
  /** Brightness offset, -255..255: a re-grade that keeps every shape. */
  grade?: number;
}

/**
 * A stand-in for a keyframe: sky gradient and three ridge lines (far, middle, near), each filled darker than the one behind.
 * Enough structure for the shape score to have something to hold on to, no assets needed.
 */
export function ridgeFrame(o: RidgeOptions): Rgba {
  const { width, height } = o;
  const rand = rng(o.seed ?? 1);
  const layers = [0.45, 0.62, 0.8].map((base, i) => ({
    base: base * height,
    amp: (0.05 + 0.03 * i) * height,
    f1: 2 + rand() * 3 + i,
    f2: 7 + rand() * 6,
    p1: rand() * Math.PI * 2,
    p2: rand() * Math.PI * 2,
    tone: 150 - i * 45,
  }));
  const noiseRand = rng((o.seed ?? 1) * 7919 + 13);
  const clamped = new Uint8ClampedArray(width * height * 4); // clamps on write: noise and grade may leave 0..255
  for (let y = 0; y < height; y++) {
    const warp = (o.warpPx ?? 0) * (y / height) * Math.sin((y / height) * 9);
    for (let x = 0; x < width; x++) {
      const u = (x - (o.shiftPx ?? 0) - warp) / width;
      let v = 215 - 90 * (y / height); // sky
      for (const l of layers) {
        const top = l.base + l.amp * (0.7 * Math.sin(u * l.f1 * Math.PI * 2 + l.p1) + 0.3 * Math.sin(u * l.f2 * Math.PI * 2 + l.p2));
        if (y >= top) v = l.tone - 18 * ((y - top) / height);
      }
      v += (o.grade ?? 0) + (o.noise ? (noiseRand() - 0.5) * 2 * o.noise : 0);
      const i = (y * width + x) * 4;
      clamped[i] = v; clamped[i + 1] = v * 0.95; clamped[i + 2] = v * 0.9; clamped[i + 3] = 255;
    }
  }
  return { width, height, data: new Uint8Array(clamped.buffer) };
}

/** Shift an image sideways/down by whole pixels; the vacated edge repeats the border. */
export function shiftRgba(img: Rgba, dx: number, dy = 0): Rgba {
  const out = new Uint8Array(img.data.length);
  for (let y = 0; y < img.height; y++) {
    const sy = Math.min(img.height - 1, Math.max(0, y - Math.round(dy)));
    for (let x = 0; x < img.width; x++) {
      const sx = Math.min(img.width - 1, Math.max(0, x - Math.round(dx)));
      const s = (sy * img.width + sx) * 4, d = (y * img.width + x) * 4;
      out[d] = img.data[s] as number; out[d + 1] = img.data[s + 1] as number; out[d + 2] = img.data[s + 2] as number; out[d + 3] = img.data[s + 3] as number;
    }
  }
  return { width: img.width, height: img.height, data: out };
}

/** Linear blend: t = 0 gives `a`, t = 1 gives `b`. Same size required. */
export function blendRgba(a: Rgba, b: Rgba, t: number): Rgba {
  if (a.width !== b.width || a.height !== b.height) throw new Error('blendRgba: sizes differ');
  const out = new Uint8Array(a.data.length);
  for (let i = 0; i < out.length; i++) out[i] = Math.round((a.data[i] as number) * (1 - t) + (b.data[i] as number) * t);
  return { width: a.width, height: a.height, data: out };
}
