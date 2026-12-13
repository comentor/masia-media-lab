/**
 * Pixel helpers of the software raster. The output is a Uint8ClampedArray, so every write rounds and clamps the same way in
 * node and in a browser; there is no other state.
 */
import type { Rgba } from '@masia-media-lab/comic-flip';

export type Rgb = readonly [number, number, number];

export const hexRgb = (hex: string): Rgb => [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];

/** HSL (h in degrees, s and l 0..1) to RGB 0..255. */
export function hsl(h: number, s: number, l: number): Rgb {
  const k = (n: number): number => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n: number): number => 255 * (l - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1)));
  return [f(0), f(8), f(4)];
}

/** "Over": out = out * (1 - a) + c * a. */
export function over(d: Uint8ClampedArray, i: number, r: number, g: number, b: number, a: number): void {
  if (a <= 0) return;
  const k = a >= 1 ? 1 : a;
  d[i] = (d[i] as number) * (1 - k) + r * k;
  d[i + 1] = (d[i + 1] as number) * (1 - k) + g * k;
  d[i + 2] = (d[i + 2] as number) * (1 - k) + b * k;
}

/** Light: out = out + c * a (clamped). */
export function add(d: Uint8ClampedArray, i: number, r: number, g: number, b: number, a: number): void {
  if (a <= 0) return;
  d[i] = (d[i] as number) + r * a;
  d[i + 1] = (d[i + 1] as number) + g * a;
  d[i + 2] = (d[i + 2] as number) + b * a;
}

/** A soft round light around (cx, cy): strength `alpha * (1 - (d / r)^2)^2`, added or laid over. */
export function glow(img: Rgba, cx: number, cy: number, r: number, c: Rgb, alpha: number, mode: 'add' | 'over' = 'add'): void {
  if (alpha <= 0 || r <= 0) return;
  const d = img.data as Uint8ClampedArray;
  const x0 = Math.max(0, Math.floor(cx - r));
  const x1 = Math.min(img.width - 1, Math.ceil(cx + r));
  const y0 = Math.max(0, Math.floor(cy - r));
  const y1 = Math.min(img.height - 1, Math.ceil(cy + r));
  const f = mode === 'add' ? add : over;
  for (let y = y0; y <= y1; y += 1) {
    for (let x = x0; x <= x1; x += 1) {
      const q = ((x + 0.5 - cx) ** 2 + (y + 0.5 - cy) ** 2) / (r * r);
      if (q >= 1) continue;
      f(d, (y * img.width + x) * 4, c[0], c[1], c[2], alpha * (1 - q) ** 2);
    }
  }
}

/** A ring of width `w` px at radius r, antialiased by one pixel. */
export function ring(img: Rgba, cx: number, cy: number, r: number, w: number, c: Rgb, alpha: number): void {
  if (alpha <= 0) return;
  const d = img.data as Uint8ClampedArray;
  const R = r + w;
  for (let y = Math.max(0, Math.floor(cy - R)); y <= Math.min(img.height - 1, Math.ceil(cy + R)); y += 1) {
    for (let x = Math.max(0, Math.floor(cx - R)); x <= Math.min(img.width - 1, Math.ceil(cx + R)); x += 1) {
      const e = Math.abs(Math.hypot(x + 0.5 - cx, y + 0.5 - cy) - r) - w / 2;
      if (e < 1) add(d, (y * img.width + x) * 4, c[0], c[1], c[2], alpha * Math.min(1, 1 - e));
    }
  }
}

/** Nearest-pixel read of an RGB triple; null outside the image. */
export function pick(img: Rgba, x: number, y: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  if (xi < 0 || yi < 0 || xi >= img.width || yi >= img.height) return -1;
  return (yi * img.width + xi) * 4;
}

/** Bilinear read of channel 0 (a grey glyph atlas), 0..1; 0 outside. */
export function grey(img: Rgba, x: number, y: number): number {
  const fx = x - 0.5;
  const fy = y - 0.5;
  const x0 = Math.floor(fx);
  const y0 = Math.floor(fy);
  const ax = fx - x0;
  const ay = fy - y0;
  const at = (xx: number, yy: number): number => (xx < 0 || yy < 0 || xx >= img.width || yy >= img.height ? 0 : (img.data[(yy * img.width + xx) * 4] as number));
  const top = at(x0, y0) * (1 - ax) + at(x0 + 1, y0) * ax;
  const bottom = at(x0, y0 + 1) * (1 - ax) + at(x0 + 1, y0 + 1) * ax;
  return (top * (1 - ay) + bottom * ay) / 255;
}

/** Point inside a convex polygon given in either winding. */
export function insideConvex(xs: readonly number[], ys: readonly number[], x: number, y: number): boolean {
  let sign = 0;
  const n = xs.length;
  for (let i = 0; i < n; i += 1) {
    const j = (i + 1) % n;
    const c = ((xs[j] as number) - (xs[i] as number)) * (y - (ys[i] as number)) - ((ys[j] as number) - (ys[i] as number)) * (x - (xs[i] as number));
    if (c !== 0) {
      const s = c > 0 ? 1 : -1;
      if (sign === 0) sign = s;
      else if (s !== sign) return false;
    }
  }
  return true;
}

/** Distance from (x, y) to the nearest edge of a closed polygon. */
export function edgeDist(xs: readonly number[], ys: readonly number[], x: number, y: number): number {
  let best = Infinity;
  const n = xs.length;
  for (let i = 0; i < n; i += 1) {
    const j = (i + 1) % n;
    const ax = xs[i] as number, ay = ys[i] as number, dx = (xs[j] as number) - ax, dy = (ys[j] as number) - ay;
    const u = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
    best = Math.min(best, Math.hypot(ax + u * dx - x, ay + u * dy - y));
  }
  return best;
}
