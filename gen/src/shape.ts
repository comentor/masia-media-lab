import type { Rgba } from './png.ts';

/**
 * Shape retention: did the generated frame keep the shapes of the frame it was made from?
 *
 * The film's check scored an anchor against our own render with two numbers: the F1 of the two contour maps (a contour counts
 * as kept when the other image has one within a few pixels, contrast normalised so a grade or texture change does not
 * count) and the share of the picture whose structure moved by no more than a few pixels. This is the same idea in plain
 * TypeScript on a downscaled frame: contour F1 with a pixel tolerance + SSIM of the locally normalised luma. 100 = the same
 * shapes in the same places; mountains that move lower it fast, a re-grade does not.
 */
export interface Gray {
  width: number;
  height: number;
  data: Float32Array;
}

export type ShapeVerdict = 'aligned' | 'drifting' | 'moves';

export interface ShapeScore {
  /** 0..100. >= 70 aligned, 40..70 drifting, < 40 the shapes moved. */
  score: number;
  verdict: ShapeVerdict;
  /** Share of the reference's contours the other image keeps (within `tolPx`). */
  edgeRecall: number;
  /** Share of the other image's contours that exist in the reference. */
  edgePrecision: number;
  f1: number;
  /** Mean SSIM of the locally normalised luma, clamped at 0. */
  structure: number;
  /** Working size and tolerance, so a reader can reproduce the number. */
  width: number;
  height: number;
  tolPx: number;
}

export interface ShapeOptions {
  /** Both frames are scaled to this width first. Default 320. */
  width?: number;
  /** Contour tolerance in pixels at that width. Default 2 (about 0.6 % of the width). */
  tolPx?: number;
  /** Share of pixels kept as contour. Default 0.12. */
  edgeShare?: number;
}

export const ALIGNED_MIN = 70;
export const DRIFTING_MIN = 40;

export const verdictOf = (score: number): ShapeVerdict => (score >= ALIGNED_MIN ? 'aligned' : score >= DRIFTING_MIN ? 'drifting' : 'moves');

export function toGray(img: Rgba): Gray {
  const data = new Float32Array(img.width * img.height);
  for (let i = 0; i < data.length; i++) {
    const a = (img.data[i * 4 + 3] as number) / 255;
    // composite on black: a transparent pixel has no shape
    data[i] = (0.299 * (img.data[i * 4] as number) + 0.587 * (img.data[i * 4 + 1] as number) + 0.114 * (img.data[i * 4 + 2] as number)) * a;
  }
  return { width: img.width, height: img.height, data };
}

/** Area average down to `width` (no-op when already that narrow). */
export function downscale(g: Gray, width: number): Gray {
  if (g.width <= width) return g;
  const height = Math.max(1, Math.round((g.height * width) / g.width));
  const out = new Float32Array(width * height);
  const sx = g.width / width, sy = g.height / height;
  for (let y = 0; y < height; y++) {
    const y0 = y * sy, y1 = (y + 1) * sy;
    for (let x = 0; x < width; x++) {
      const x0 = x * sx, x1 = (x + 1) * sx;
      let sum = 0, wsum = 0;
      for (let yy = Math.floor(y0); yy < Math.ceil(y1); yy++) {
        const wy = Math.min(yy + 1, y1) - Math.max(yy, y0);
        for (let xx = Math.floor(x0); xx < Math.ceil(x1); xx++) {
          const w = wy * (Math.min(xx + 1, x1) - Math.max(xx, x0));
          sum += w * (g.data[Math.min(yy, g.height - 1) * g.width + Math.min(xx, g.width - 1)] as number);
          wsum += w;
        }
      }
      out[y * width + x] = sum / wsum;
    }
  }
  return { width, height, data: out };
}

/** Mean over a (2r+1)^2 window, edges clamped, through an integral image. */
export function boxMean(src: Float32Array, w: number, h: number, r: number): Float32Array {
  const I = new Float64Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y++) {
    let row = 0;
    for (let x = 0; x < w; x++) {
      row += src[y * w + x] as number;
      I[(y + 1) * (w + 1) + x + 1] = (I[y * (w + 1) + x + 1] as number) + row;
    }
  }
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - r), y1 = Math.min(h, y + r + 1);
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - r), x1 = Math.min(w, x + r + 1);
      const s = (I[y1 * (w + 1) + x1] as number) - (I[y0 * (w + 1) + x1] as number) - (I[y1 * (w + 1) + x0] as number) + (I[y0 * (w + 1) + x0] as number);
      out[y * w + x] = s / ((y1 - y0) * (x1 - x0));
    }
  }
  return out;
}

/** Subtract the local mean and divide by the local deviation: grade and exposure changes drop out, shapes stay. */
export function localNormalize(g: Gray, r: number, floor = 6): Gray {
  const { width: w, height: h } = g;
  const mean = boxMean(g.data, w, h, r);
  const sq = new Float32Array(g.data.length);
  for (let i = 0; i < sq.length; i++) sq[i] = (g.data[i] as number) ** 2;
  const meanSq = boxMean(sq, w, h, r);
  const out = new Float32Array(g.data.length);
  for (let i = 0; i < out.length; i++) {
    const sd = Math.sqrt(Math.max(0, (meanSq[i] as number) - (mean[i] as number) ** 2));
    out[i] = ((g.data[i] as number) - (mean[i] as number)) / (sd + floor); // `floor` keeps flat sky from becoming contrast
  }
  return { width: w, height: h, data: out };
}

export function sobelMagnitude(g: Gray): Float32Array {
  const { width: w, height: h, data } = g;
  const out = new Float32Array(w * h);
  const at = (x: number, y: number) => data[Math.min(h - 1, Math.max(0, y)) * w + Math.min(w - 1, Math.max(0, x))] as number;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const gx = at(x + 1, y - 1) + 2 * at(x + 1, y) + at(x + 1, y + 1) - at(x - 1, y - 1) - 2 * at(x - 1, y) - at(x - 1, y + 1);
      const gy = at(x - 1, y + 1) + 2 * at(x, y + 1) + at(x + 1, y + 1) - at(x - 1, y - 1) - 2 * at(x, y - 1) - at(x + 1, y - 1);
      out[y * w + x] = Math.hypot(gx, gy);
    }
  }
  return out;
}

/** The strongest `share` of the gradient field, but nothing below `minMag` (a flat frame has no contours). */
export function edgeMap(mag: Float32Array, share: number, minMag: number): Uint8Array {
  const sorted = Float32Array.from(mag).sort();
  const cut = Math.max(minMag, sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * (1 - share)))] as number);
  const out = new Uint8Array(mag.length);
  for (let i = 0; i < mag.length; i++) out[i] = (mag[i] as number) > cut ? 1 : 0;
  return out;
}

/** Distance to the nearest set pixel (chamfer 3-4, in pixels). Infinity where the mask is empty. */
export function distanceToMask(mask: Uint8Array, w: number, h: number): Float32Array {
  const INF = 1e9;
  const d = new Float32Array(w * h);
  for (let i = 0; i < d.length; i++) d[i] = mask[i] ? 0 : INF;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      let v = d[i] as number;
      if (x > 0) v = Math.min(v, (d[i - 1] as number) + 3);
      if (y > 0) {
        v = Math.min(v, (d[i - w] as number) + 3);
        if (x > 0) v = Math.min(v, (d[i - w - 1] as number) + 4);
        if (x < w - 1) v = Math.min(v, (d[i - w + 1] as number) + 4);
      }
      d[i] = v;
    }
  }
  for (let y = h - 1; y >= 0; y--) {
    for (let x = w - 1; x >= 0; x--) {
      const i = y * w + x;
      let v = d[i] as number;
      if (x < w - 1) v = Math.min(v, (d[i + 1] as number) + 3);
      if (y < h - 1) {
        v = Math.min(v, (d[i + w] as number) + 3);
        if (x < w - 1) v = Math.min(v, (d[i + w + 1] as number) + 4);
        if (x > 0) v = Math.min(v, (d[i + w - 1] as number) + 4);
      }
      d[i] = v;
    }
  }
  for (let i = 0; i < d.length; i++) d[i] = (d[i] as number) >= INF ? Infinity : (d[i] as number) / 3;
  return d;
}

/** Mean SSIM over 8x8 windows on a 4-pixel stride. Inputs are expected to be roughly unit scale (locally normalised). */
export function meanSsim(a: Gray, b: Gray, win = 8, stride = 4): number {
  const L = 4; // dynamic range of a normalised field
  const C1 = (0.01 * L) ** 2, C2 = (0.03 * L) ** 2;
  let total = 0, n = 0;
  for (let y = 0; y + win <= a.height; y += stride) {
    for (let x = 0; x + win <= a.width; x += stride) {
      let ma = 0, mb = 0;
      for (let j = 0; j < win; j++) for (let i = 0; i < win; i++) { ma += a.data[(y + j) * a.width + x + i] as number; mb += b.data[(y + j) * b.width + x + i] as number; }
      ma /= win * win; mb /= win * win;
      let va = 0, vb = 0, cov = 0;
      for (let j = 0; j < win; j++) {
        for (let i = 0; i < win; i++) {
          const da = (a.data[(y + j) * a.width + x + i] as number) - ma, db = (b.data[(y + j) * b.width + x + i] as number) - mb;
          va += da * da; vb += db * db; cov += da * db;
        }
      }
      const k = win * win - 1;
      va /= k; vb /= k; cov /= k;
      total += ((2 * ma * mb + C1) * (2 * cov + C2)) / ((ma * ma + mb * mb + C1) * (va + vb + C2));
      n++;
    }
  }
  return n === 0 ? 1 : total / n;
}

function prepare(img: Rgba, width: number): { norm: Gray; mag: Float32Array } {
  const g = downscale(toGray(img), width);
  const smooth: Gray = { ...g, data: boxMean(g.data, g.width, g.height, 1) };
  const norm = localNormalize(smooth, Math.max(4, Math.round(g.width * 0.03)));
  return { norm, mag: sobelMagnitude(norm) };
}

/** Score how well `other` keeps the shapes of `reference`. Both are decoded RGBA frames of the same aspect ratio. */
export function scoreShape(reference: Rgba, other: Rgba, opts: ShapeOptions = {}): ShapeScore {
  const width = opts.width ?? 320;
  const tolPx = opts.tolPx ?? 2;
  const share = opts.edgeShare ?? 0.12;
  const a = prepare(reference, width);
  let b = prepare(other, width);
  if (b.norm.width !== a.norm.width || b.norm.height !== a.norm.height) {
    // a different size at the same aspect: bring it to the reference grid
    const g = downscale(toGray(other), width);
    const resized = resizeNearest(g, a.norm.width, a.norm.height);
    const smooth: Gray = { ...resized, data: boxMean(resized.data, resized.width, resized.height, 1) };
    const norm = localNormalize(smooth, Math.max(4, Math.round(resized.width * 0.03)));
    b = { norm, mag: sobelMagnitude(norm) };
  }
  const { width: w, height: h } = a.norm;
  const minMag = 1.2; // below this a "contour" is only noise on a flat field
  const ea = edgeMap(a.mag, share, minMag), eb = edgeMap(b.mag, share, minMag);
  const na = ea.reduce((s, v) => s + v, 0), nb = eb.reduce((s, v) => s + v, 0);
  let recall: number, precision: number;
  if (na === 0 && nb === 0) { recall = 1; precision = 1; }
  else {
    const da = distanceToMask(ea, w, h), db = distanceToMask(eb, w, h);
    let ka = 0, kb = 0;
    for (let i = 0; i < ea.length; i++) {
      if (ea[i] && (db[i] as number) <= tolPx) ka++;
      if (eb[i] && (da[i] as number) <= tolPx) kb++;
    }
    recall = na === 0 ? 0 : ka / na;
    precision = nb === 0 ? 0 : kb / nb;
  }
  const f1 = recall + precision === 0 ? 0 : (2 * recall * precision) / (recall + precision);
  const structure = Math.max(0, meanSsim(a.norm, b.norm));
  const score = Math.round(100 * (0.5 * f1 + 0.5 * structure));
  return { score, verdict: verdictOf(score), edgeRecall: round3(recall), edgePrecision: round3(precision), f1: round3(f1), structure: round3(structure), width: w, height: h, tolPx };
}

const round3 = (v: number) => Math.round(v * 1000) / 1000;

function resizeNearest(g: Gray, w: number, h: number): Gray {
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) out[y * w + x] = g.data[Math.min(g.height - 1, Math.floor((y * g.height) / h)) * g.width + Math.min(g.width - 1, Math.floor((x * g.width) / w))] as number;
  return { width: w, height: h, data: out };
}

export interface RetentionReport {
  scores: number[];
  min: number;
  median: number;
  mean: number;
  /** Share of frames at or above `minScore`. */
  passRatio: number;
  /** Index of the first frame under `minScore`, or null. */
  firstBelow: number | null;
  verdict: ShapeVerdict;
}

/** Pair each generated frame with the reference frame at the same relative time. */
export function pairByTime<T>(reference: T[], count: number): T[] {
  if (reference.length === 0) throw new Error('pairByTime: no reference frames');
  return Array.from({ length: count }, (_, i) => reference[count <= 1 ? 0 : Math.round((i / (count - 1)) * (reference.length - 1))] as T);
}

/** Score every generated frame against the reference at the same relative time: the curve says WHEN the shapes left. */
export function retentionCurve(reference: Rgba[], generated: Rgba[], opts: ShapeOptions & { minScore?: number } = {}): RetentionReport {
  const minScore = opts.minScore ?? ALIGNED_MIN;
  const refs = pairByTime(reference, generated.length);
  const scores = generated.map((g, i) => scoreShape(refs[i] as Rgba, g, opts).score);
  const sorted = [...scores].sort((p, q) => p - q);
  const median = sorted.length === 0 ? 0 : (sorted[Math.floor((sorted.length - 1) / 2)] as number) / 2 + (sorted[Math.ceil((sorted.length - 1) / 2)] as number) / 2;
  const below = scores.findIndex((s) => s < minScore);
  const min = sorted[0] ?? 0;
  return {
    scores, min, median,
    mean: scores.length ? Math.round((scores.reduce((s, v) => s + v, 0) / scores.length) * 10) / 10 : 0,
    passRatio: scores.length ? scores.filter((s) => s >= minScore).length / scores.length : 0,
    firstBelow: below < 0 ? null : below,
    verdict: verdictOf(min),
  };
}
