/**
 * A PNG reader for the shape gate: the control pack's files and a model's output frames, nothing else.
 *
 * Why the gates have their own and do not ask ffmpeg: the pack's depth is 16-bit and its ids are palette INDICES, and a
 * decode through ffmpeg converts both (to a pixel format, through a palette) before the gate sees them. Read here, a sample
 * is the integer that was written. Why it is not the city's or gen's reader: each chapter of this repository stands alone and
 * `gates` depends on no other, so the 60 lines are repeated rather than a package made for them.
 *
 * Non-interlaced 8- and 16-bit grey, grey + alpha, RGB, RGBA and palette images, all five row filters.
 */
import { inflateSync } from 'node:zlib';

const SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

export interface PngPixels {
  readonly width: number;
  readonly height: number;
  /** Bits per sample, 8 or 16. */
  readonly depth: number;
  /** Samples per pixel: 1 grey or palette index, 2 grey + alpha, 3 RGB, 4 RGBA. */
  readonly channels: number;
  /** Row-major, `channels` samples per pixel, each at the file's own precision. */
  readonly samples: Uint16Array;
  /** 0xRRGGBB per entry for a palette image, else null. */
  readonly palette: readonly number[] | null;
}

const u32 = (b: Uint8Array, o: number): number => (b[o]! * 2 ** 24) + ((b[o + 1]! << 16) | (b[o + 2]! << 8) | b[o + 3]!);

export function decodePng(png: Uint8Array): PngPixels {
  if (!SIGNATURE.every((v, i) => png[i] === v)) throw new Error('not a PNG');
  let width = 0;
  let height = 0;
  let depth = 0;
  let colorType = 0;
  let interlace = 0;
  let palette: number[] | null = null;
  const parts: Uint8Array[] = [];
  for (let o = 8; o + 8 <= png.length; ) {
    const len = u32(png, o);
    const type = String.fromCharCode(...png.subarray(o + 4, o + 8));
    const body = png.subarray(o + 8, o + 8 + len);
    if (type === 'IHDR') {
      width = u32(body, 0);
      height = u32(body, 4);
      depth = body[8]!;
      colorType = body[9]!;
      interlace = body[12]!;
    } else if (type === 'PLTE') {
      palette = Array.from({ length: len / 3 }, (_, i) => (body[i * 3]! << 16) | (body[i * 3 + 1]! << 8) | body[i * 3 + 2]!);
    } else if (type === 'IDAT') parts.push(body);
    else if (type === 'IEND') break;
    o += 12 + len;
  }
  if (interlace !== 0) throw new Error('interlaced PNG is not supported');
  if (depth !== 8 && depth !== 16) throw new Error(`PNG bit depth ${depth} is not supported`);
  const channels = ({ 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 } as Record<number, number>)[colorType];
  if (!channels) throw new Error(`PNG colour type ${colorType} is not supported`);

  const bpp = (channels * depth) / 8;
  const stride = width * bpp;
  const raw = new Uint8Array(inflateSync(Buffer.concat(parts)));
  if (raw.length < height * (stride + 1)) throw new Error('PNG: the image data is shorter than the header says');
  const px = new Uint8Array(height * stride);
  for (let y = 0; y < height; y += 1) {
    const filter = raw[y * (stride + 1)]!;
    const src = y * (stride + 1) + 1;
    for (let x = 0; x < stride; x += 1) {
      const a = x >= bpp ? px[y * stride + x - bpp]! : 0;
      const b = y > 0 ? px[(y - 1) * stride + x]! : 0;
      const c = x >= bpp && y > 0 ? px[(y - 1) * stride + x - bpp]! : 0;
      const v = raw[src + x]!;
      let out: number;
      if (filter === 0) out = v;
      else if (filter === 1) out = v + a;
      else if (filter === 2) out = v + b;
      else if (filter === 3) out = v + ((a + b) >> 1);
      else if (filter === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);
        out = v + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c);
      } else throw new Error(`PNG filter ${filter}`);
      px[y * stride + x] = out & 0xff;
    }
  }
  const samples = new Uint16Array(width * height * channels);
  if (depth === 8) samples.set(px);
  else for (let i = 0; i < samples.length; i += 1) samples[i] = (px[i * 2]! << 8) | px[i * 2 + 1]!;
  return { width, height, depth, channels, samples, palette };
}

/** Luma (0..255) of an image of any of those layouts, Rec. 601 weights, rounded; a 16-bit sample keeps its high byte, a palette image is looked up. */
export function lumaOf(img: PngPixels): Uint8Array {
  const { width, height, channels, samples, depth, palette } = img;
  const shift = depth === 16 ? 8 : 0;
  const out = new Uint8Array(width * height);
  if (palette) {
    for (let p = 0; p < out.length; p += 1) {
      const c = palette[samples[p]!] ?? 0;
      out[p] = Math.round(0.299 * ((c >> 16) & 255) + 0.587 * ((c >> 8) & 255) + 0.114 * (c & 255));
    }
    return out;
  }
  for (let p = 0; p < out.length; p += 1) {
    const s = p * channels;
    if (channels < 3) out[p] = samples[s]! >> shift;
    else out[p] = Math.round((0.299 * (samples[s]! >> shift)) + (0.587 * (samples[s + 1]! >> shift)) + (0.114 * (samples[s + 2]! >> shift)));
  }
  return out;
}
