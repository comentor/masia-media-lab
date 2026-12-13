/**
 * The three PNG flavours the control pack writes (plus the 8-bit RGB the paired dataset writes), and a reader that keeps
 * every bit of them.
 *
 * Why this is not `gen/src/png.ts`: that one is an 8-bit RGBA codec for frames pulled out of a video, and its decoder
 * drops the low byte of a 16-bit sample. The pack's depth and normals ARE the low byte, and its ids are palette indices
 * that must come back as the integers they were written as, so the pack needs its own, narrower codec.
 *
 * Non-interlaced only, one filter (Sub) on every row, deflate at a pinned level: the bytes of a file are a function of its
 * samples and nothing else, which is what the determinism test checks. `encodeRgb8` picks a filter per row instead, by a
 * rule that reads only the samples, so the same holds for it.
 */
import { deflateSync, inflateSync } from 'node:zlib';

const SIGNATURE = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const DEFLATE_LEVEL = 6;
/** PNG filter 1: every byte minus the byte one pixel to its left. */
const FILTER_SUB = 1;

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (const b of bytes) c = (CRC_TABLE[(c ^ b) & 0xff] as number) ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

const u32 = (b: Uint8Array, o: number): number =>
  (b[o] as number) * 2 ** 24 + (((b[o + 1] as number) << 16) | ((b[o + 2] as number) << 8) | (b[o + 3] as number));

function chunk(type: string, body: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + body.length);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, body.length);
  for (let i = 0; i < 4; i += 1) out[4 + i] = type.charCodeAt(i);
  out.set(body, 8);
  dv.setUint32(8 + body.length, crc32(out.subarray(4, 8 + body.length)));
  return out;
}

function assemble(chunks: readonly Uint8Array[]): Uint8Array {
  const parts = [SIGNATURE, ...chunks];
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

/** `raw` is the unfiltered image: `height` rows of `stride` bytes. Every row gets filter Sub over `bpp` bytes per pixel. */
function idat(raw: Uint8Array, width: number, height: number, bpp: number): Uint8Array {
  const stride = width * bpp;
  const rows = new Uint8Array(height * (stride + 1));
  for (let y = 0; y < height; y += 1) {
    const src = y * stride;
    const dst = y * (stride + 1);
    rows[dst] = FILTER_SUB;
    for (let x = 0; x < stride; x += 1) {
      const left = x >= bpp ? (raw[src + x - bpp] as number) : 0;
      rows[dst + 1 + x] = ((raw[src + x] as number) - left) & 0xff;
    }
  }
  return chunk('IDAT', deflateSync(rows, { level: DEFLATE_LEVEL }));
}

/** PNG filter 4's predictor: whichever of left, up and up-left is closest to left + up - up-left. */
function paeth(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}

/**
 * Like `idat`, but every row takes the filter (0 to 4) whose output bytes, read as signed, sum smallest in magnitude, the
 * heuristic the PNG spec suggests, and deflate runs at level 9. The choice depends on the samples alone, so the bytes are
 * still a function of the samples. On rendered 8-bit frames it is about a fifth smaller than Sub at level 6.
 */
function idatAdaptive(raw: Uint8Array, width: number, height: number, bpp: number): Uint8Array {
  const stride = width * bpp;
  const rows = new Uint8Array(height * (stride + 1));
  const trial = new Uint8Array(stride);
  for (let y = 0; y < height; y += 1) {
    const src = y * stride;
    const dst = y * (stride + 1);
    let best = Infinity;
    for (let filter = 0; filter <= 4; filter += 1) {
      let cost = 0;
      for (let x = 0; x < stride; x += 1) {
        const v = raw[src + x] as number;
        const a = x >= bpp ? (raw[src + x - bpp] as number) : 0;
        const b = y > 0 ? (raw[src - stride + x] as number) : 0;
        const c = x >= bpp && y > 0 ? (raw[src - stride + x - bpp] as number) : 0;
        const pred = filter === 0 ? 0 : filter === 1 ? a : filter === 2 ? b : filter === 3 ? (a + b) >> 1 : paeth(a, b, c);
        const out = (v - pred) & 0xff;
        trial[x] = out;
        cost += out < 128 ? out : 256 - out;
      }
      if (cost < best) {
        best = cost;
        rows[dst] = filter;
        rows.set(trial, dst + 1);
      }
    }
  }
  return chunk('IDAT', deflateSync(rows, { level: 9 }));
}

function ihdr(width: number, height: number, depth: number, colorType: number): Uint8Array {
  const b = new Uint8Array(13);
  const dv = new DataView(b.buffer);
  dv.setUint32(0, width);
  dv.setUint32(4, height);
  b[8] = depth;
  b[9] = colorType;
  return chunk('IHDR', b);
}

/** 16-bit samples as the PNG spec stores them: big-endian, written byte by byte so no platform's endianness is assumed. */
export function toBigEndian(samples: Uint16Array): Uint8Array {
  const out = new Uint8Array(samples.length * 2);
  for (let i = 0; i < samples.length; i += 1) {
    out[i * 2] = (samples[i] as number) >>> 8;
    out[i * 2 + 1] = (samples[i] as number) & 0xff;
  }
  return out;
}

/** One 16-bit channel: the depth pass. `bytes` is row-major, one sample per pixel, big-endian (see `toBigEndian`). */
export const encodeGray16 = (width: number, height: number, bytes: Uint8Array): Uint8Array =>
  assemble([ihdr(width, height, 16, 0), idat(bytes, width, height, 2), chunk('IEND', new Uint8Array(0))]);

/** Three 16-bit channels: the normals pass. `bytes` is row-major RGB, big-endian. */
export const encodeRgb16 = (width: number, height: number, bytes: Uint8Array): Uint8Array =>
  assemble([ihdr(width, height, 16, 2), idat(bytes, width, height, 6), chunk('IEND', new Uint8Array(0))]);

/** Three 8-bit channels, rows filtered adaptively (`idatAdaptive`): a frame without its alpha, or 8-bit normals. */
export const encodeRgb8 = (width: number, height: number, bytes: Uint8Array): Uint8Array =>
  assemble([ihdr(width, height, 8, 2), idatAdaptive(bytes, width, height, 3), chunk('IEND', new Uint8Array(0))]);

/**
 * Indexed colour: the ids pass. The byte stored for a pixel IS its legend id; the palette only decides what a viewer shows,
 * so a reader never has to match a colour back to a body.
 */
export function encodeIndexed8(width: number, height: number, indices: Uint8Array, palette: readonly number[]): Uint8Array {
  if (palette.length === 0 || palette.length > 256) throw new Error(`encodeIndexed8: ${palette.length} palette entries`);
  const plte = new Uint8Array(palette.length * 3);
  palette.forEach((hex, i) => {
    plte[i * 3] = (hex >> 16) & 0xff;
    plte[i * 3 + 1] = (hex >> 8) & 0xff;
    plte[i * 3 + 2] = hex & 0xff;
  });
  return assemble([
    ihdr(width, height, 8, 3), chunk('PLTE', plte), idat(indices, width, height, 1), chunk('IEND', new Uint8Array(0)),
  ]);
}

export interface PngImage {
  readonly width: number;
  readonly height: number;
  /** Bits per sample: 8 or 16. */
  readonly depth: number;
  /** Samples per pixel: 1 for grey or a palette index, 2 grey+alpha, 3 RGB, 4 RGBA. */
  readonly channels: number;
  /** Row-major, `channels` samples per pixel, at the file's own precision. */
  readonly samples: Uint16Array;
  /** 0xRRGGBB per entry when the file is indexed, else null. */
  readonly palette: readonly number[] | null;
}

/** Read a non-interlaced 8- or 16-bit PNG back without losing a bit. Handles all five row filters. */
export function decodePng(png: Uint8Array): PngImage {
  if (!SIGNATURE.every((v, i) => png[i] === v)) throw new Error('not a PNG');
  let width = 0, height = 0, depth = 0, colorType = 0, interlace = 0;
  let palette: number[] | null = null;
  const parts: Uint8Array[] = [];
  for (let o = 8; o + 8 <= png.length; ) {
    const len = u32(png, o);
    const type = String.fromCharCode(...png.subarray(o + 4, o + 8));
    const body = png.subarray(o + 8, o + 8 + len);
    if (type === 'IHDR') {
      width = u32(body, 0); height = u32(body, 4);
      depth = body[8] as number; colorType = body[9] as number; interlace = body[12] as number;
    } else if (type === 'PLTE') {
      palette = Array.from({ length: len / 3 }, (_, i) => ((body[i * 3] as number) << 16) | ((body[i * 3 + 1] as number) << 8) | (body[i * 3 + 2] as number));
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
  const px = new Uint8Array(height * stride);
  for (let y = 0; y < height; y += 1) {
    const filter = raw[y * (stride + 1)] as number;
    const src = y * (stride + 1) + 1;
    for (let x = 0; x < stride; x += 1) {
      const a = x >= bpp ? (px[y * stride + x - bpp] as number) : 0;
      const b = y > 0 ? (px[(y - 1) * stride + x] as number) : 0;
      const c = x >= bpp && y > 0 ? (px[(y - 1) * stride + x - bpp] as number) : 0;
      const v = raw[src + x] as number;
      let out: number;
      if (filter === 0) out = v;
      else if (filter === 1) out = v + a;
      else if (filter === 2) out = v + b;
      else if (filter === 3) out = v + ((a + b) >> 1);
      else if (filter === 4) {
        const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
        out = v + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c);
      } else throw new Error(`PNG filter ${filter}`);
      px[y * stride + x] = out & 0xff;
    }
  }
  const samples = new Uint16Array(width * height * channels);
  if (depth === 8) samples.set(px);
  else for (let i = 0; i < samples.length; i += 1) samples[i] = ((px[i * 2] as number) << 8) | (px[i * 2 + 1] as number);
  return { width, height, depth, channels, samples, palette };
}
