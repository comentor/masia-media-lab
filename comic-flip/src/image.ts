/** 8-bit RGBA, row-major, no padding: what a decoded PNG or a canvas `ImageData` holds. */
export interface Rgba {
  width: number;
  height: number;
  data: Uint8Array | Uint8ClampedArray;
}

export function blank(width: number, height: number): Rgba {
  return { width, height, data: new Uint8ClampedArray(width * height * 4) };
}

/** A copy of the rectangle (integer px) of `img`. */
export function crop(img: Rgba, x: number, y: number, w: number, h: number): Rgba {
  const out = new Uint8ClampedArray(w * h * 4);
  for (let r = 0; r < h; r += 1) out.set(img.data.subarray(((y + r) * img.width + x) * 4, ((y + r) * img.width + x + w) * 4), r * w * 4);
  return { width: w, height: h, data: out };
}

/**
 * Bilinear sample at (x, y) in pixel units where pixel i covers [i, i + 1) (its centre is i + 0.5), edges clamped, written to
 * `out[0..2]` as floats. The same arithmetic in every runtime, so the same bytes after rounding.
 */
export function sampleInto(img: Rgba, x: number, y: number, out: Float64Array): void {
  const W = img.width;
  const H = img.height;
  const d = img.data;
  const fx = Math.min(W - 1, Math.max(0, x - 0.5));
  const fy = Math.min(H - 1, Math.max(0, y - 0.5));
  const x0 = Math.floor(fx);
  const y0 = Math.floor(fy);
  const x1 = Math.min(W - 1, x0 + 1);
  const y1 = Math.min(H - 1, y0 + 1);
  const ax = fx - x0;
  const ay = fy - y0;
  const i00 = (y0 * W + x0) * 4;
  const i10 = (y0 * W + x1) * 4;
  const i01 = (y1 * W + x0) * 4;
  const i11 = (y1 * W + x1) * 4;
  for (let c = 0; c < 3; c += 1) {
    const top = (d[i00 + c] as number) * (1 - ax) + (d[i10 + c] as number) * ax;
    const bottom = (d[i01 + c] as number) * (1 - ax) + (d[i11 + c] as number) * ax;
    out[c] = top * (1 - ay) + bottom * ay;
  }
}

/** Largest absolute channel difference (RGB) between two images of one size, and how many pixels differ at all. */
export function maxDiff(a: Rgba, b: Rgba): { max: number; pixels: number } {
  if (a.width !== b.width || a.height !== b.height) throw new Error(`maxDiff: ${a.width}x${a.height} vs ${b.width}x${b.height}`);
  let max = 0;
  let pixels = 0;
  for (let i = 0; i < a.data.length; i += 4) {
    let m = 0;
    for (let c = 0; c < 3; c += 1) m = Math.max(m, Math.abs((a.data[i + c] as number) - (b.data[i + c] as number)));
    if (m > 0) pixels += 1;
    if (m > max) max = m;
  }
  return { max, pixels };
}
