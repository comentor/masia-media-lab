import { PNG } from "pngjs";
import { type Grid, clamp } from "./grid.ts";

export type Rgb = readonly [number, number, number];

export function encodePng(w: number, h: number, rgba: Uint8Array): Uint8Array {
  const png = new PNG({ width: w, height: h });
  png.data = Buffer.from(rgba.buffer, rgba.byteOffset, rgba.byteLength);
  return PNG.sync.write(png);
}

export function newImage(w: number, h: number, fill: Rgb = [0, 0, 0]): { w: number; h: number; px: Uint8Array } {
  const px = new Uint8Array(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    px[i * 4] = fill[0];
    px[i * 4 + 1] = fill[1];
    px[i * 4 + 2] = fill[2];
    px[i * 4 + 3] = 255;
  }
  return { w, h, px };
}

export type Image = ReturnType<typeof newImage>;

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const mixRgb = (a: Rgb, b: Rgb, t: number): Rgb => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];

const STOPS: readonly (readonly [number, Rgb])[] = [
  [0.0, [74, 112, 64]],
  [0.35, [128, 140, 84]],
  [0.65, [150, 132, 110]],
  [0.85, [186, 180, 174]],
  [1.0, [244, 244, 246]],
];

function hypsometric(t: number): Rgb {
  const x = clamp(t, 0, 1);
  for (let i = 1; i < STOPS.length; i++) {
    const [t1, c1] = STOPS[i]!;
    const [t0, c0] = STOPS[i - 1]!;
    if (x <= t1) return mixRgb(c0, c1, (x - t0) / (t1 - t0));
  }
  return STOPS[STOPS.length - 1]![1];
}

/** Hillshaded, tinted height map. Sea (mask 0) is flat blue. Light from the north-west. */
export function shade(g: Grid, cellM: number, mask: Grid | null, hMax: number, exag = 2): Image {
  const { w, h } = g;
  const img = newImage(w, h);
  const at = (x: number, y: number) => g.data[Math.min(h - 1, Math.max(0, y)) * w + Math.min(w - 1, Math.max(0, x))]!;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      let c: Rgb;
      if (mask && mask.data[i]! < 0.5) {
        c = [34, 62, 98];
      } else {
        const gx = ((at(x + 1, y) - at(x - 1, y)) / (2 * cellM)) * exag;
        const gy = ((at(x, y + 1) - at(x, y - 1)) / (2 * cellM)) * exag;
        const inv = 1 / Math.sqrt(gx * gx + gy * gy + 1);
        const lam = clamp((-gx * -0.57 + -gy * -0.57 + 0.59) * inv, 0, 1.2);
        const k = 0.35 + 0.75 * lam;
        const base = hypsometric(g.data[i]! / hMax);
        c = [base[0] * k, base[1] * k, base[2] * k];
      }
      img.px[i * 4] = clamp(c[0], 0, 255);
      img.px[i * 4 + 1] = clamp(c[1], 0, 255);
      img.px[i * 4 + 2] = clamp(c[2], 0, 255);
    }
  }
  return img;
}

/** Dark-to-yellow-to-red ramp for a value map; `vMax` maps to the hot end. */
export function heat(g: Grid, vMax: number, mask: Grid | null = null): Image {
  const img = newImage(g.w, g.h);
  for (let i = 0; i < g.data.length; i++) {
    const t = clamp(g.data[i]! / vMax, 0, 1);
    let c: Rgb = t < 0.5 ? mixRgb([16, 18, 30], [236, 190, 60], t / 0.5) : mixRgb([236, 190, 60], [220, 40, 40], (t - 0.5) / 0.5);
    if (mask && mask.data[i]! < 0.5) c = [34, 62, 98];
    img.px[i * 4] = c[0];
    img.px[i * 4 + 1] = c[1];
    img.px[i * 4 + 2] = c[2];
  }
  return img;
}

export function colorMap(g: Grid, palette: readonly Rgb[]): Image {
  const img = newImage(g.w, g.h);
  for (let i = 0; i < g.data.length; i++) {
    const c = palette[Math.min(palette.length - 1, Math.max(0, Math.round(g.data[i]!)))]!;
    img.px[i * 4] = c[0];
    img.px[i * 4 + 1] = c[1];
    img.px[i * 4 + 2] = c[2];
  }
  return img;
}

export function crop(img: Image, x0: number, y0: number, w: number, h: number): Image {
  const out = newImage(w, h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const s = ((y0 + y) * img.w + (x0 + x)) * 4;
    const d = (y * w + x) * 4;
    out.px.set(img.px.subarray(s, s + 4), d);
  }
  return out;
}

export function scale(img: Image, k: number): Image {
  const out = newImage(img.w * k, img.h * k);
  for (let y = 0; y < out.h; y++) for (let x = 0; x < out.w; x++) {
    const s = (Math.floor(y / k) * img.w + Math.floor(x / k)) * 4;
    out.px.set(img.px.subarray(s, s + 4), (y * out.w + x) * 4);
  }
  return out;
}

/** Lay images out in a grid with a gap; every cell has the size of the largest image. */
export function sheet(cols: number, images: readonly Image[], gap = 4, bg: Rgb = [14, 14, 18]): Image {
  const cw = Math.max(...images.map((i) => i.w));
  const ch = Math.max(...images.map((i) => i.h));
  const rows = Math.ceil(images.length / cols);
  const out = newImage(cols * cw + (cols + 1) * gap, rows * ch + (rows + 1) * gap, bg);
  images.forEach((img, k) => {
    const ox = gap + (k % cols) * (cw + gap);
    const oy = gap + Math.floor(k / cols) * (ch + gap);
    for (let y = 0; y < img.h; y++) {
      const s = y * img.w * 4;
      out.px.set(img.px.subarray(s, s + img.w * 4), ((oy + y) * out.w + ox) * 4);
    }
  });
  return out;
}
