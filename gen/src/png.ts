import { deflateSync, inflateSync } from 'node:zlib';

/** 8-bit RGBA, row-major, no padding. */
export interface Rgba {
  width: number;
  height: number;
  data: Uint8Array;
}

const SIGNATURE = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (const b of bytes) c = (CRC_TABLE[(c ^ b) & 0xff] as number) ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

const u32 = (b: Uint8Array, o: number): number => ((b[o] as number) * 2 ** 24) + (((b[o + 1] as number) << 16) | ((b[o + 2] as number) << 8) | (b[o + 3] as number));

const hasSignature = (b: Uint8Array, at = 0): boolean => SIGNATURE.every((v, i) => b[at + i] === v);

/** Decode a non-interlaced 8/16-bit grey, grey+alpha, RGB or RGBA PNG. Enough for frames pulled out of a video. */
export function decodePng(png: Uint8Array): Rgba {
  if (!hasSignature(png)) throw new Error('not a PNG');
  let width = 0, height = 0, depth = 0, colorType = 0, interlace = 0;
  const idat: Uint8Array[] = [];
  for (let o = 8; o < png.length; ) {
    const len = u32(png, o);
    const type = String.fromCharCode(...png.subarray(o + 4, o + 8));
    const body = png.subarray(o + 8, o + 8 + len);
    if (type === 'IHDR') {
      width = u32(body, 0); height = u32(body, 4); depth = body[8] as number; colorType = body[9] as number; interlace = body[12] as number;
    } else if (type === 'IDAT') idat.push(body);
    else if (type === 'IEND') break;
    o += 12 + len;
  }
  if (interlace !== 0) throw new Error('interlaced PNG is not supported');
  if (depth !== 8 && depth !== 16) throw new Error(`PNG bit depth ${depth} is not supported`);
  const channels = ({ 0: 1, 2: 3, 4: 2, 6: 4 } as Record<number, number>)[colorType];
  if (!channels) throw new Error(`PNG colour type ${colorType} is not supported`);
  const bpp = channels * (depth / 8);
  const stride = width * bpp;
  const raw = new Uint8Array(inflateSync(Buffer.concat(idat)));
  const px = new Uint8Array(height * stride);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)] as number;
    const src = y * (stride + 1) + 1;
    for (let x = 0; x < stride; x++) {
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
  const step = depth / 8;
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    const s = i * channels * step;
    const ch = (k: number) => px[s + k * step] as number; // high byte of a 16-bit sample
    if (channels === 1 || channels === 2) {
      data[i * 4] = data[i * 4 + 1] = data[i * 4 + 2] = ch(0);
      data[i * 4 + 3] = channels === 2 ? ch(1) : 255;
    } else {
      data[i * 4] = ch(0); data[i * 4 + 1] = ch(1); data[i * 4 + 2] = ch(2);
      data[i * 4 + 3] = channels === 4 ? ch(3) : 255;
    }
  }
  return { width, height, data };
}

function chunk(type: string, body: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + body.length);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, body.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(body, 8);
  dv.setUint32(8 + body.length, crc32(out.subarray(4, 8 + body.length)));
  return out;
}

export function encodePng(img: Rgba): Uint8Array {
  const { width, height, data } = img;
  const rows = new Uint8Array(height * (width * 4 + 1));
  for (let y = 0; y < height; y++) rows.set(data.subarray(y * width * 4, (y + 1) * width * 4), y * (width * 4 + 1) + 1);
  const ihdr = new Uint8Array(13);
  const dv = new DataView(ihdr.buffer);
  dv.setUint32(0, width); dv.setUint32(4, height);
  ihdr[8] = 8; ihdr[9] = 6; // 8-bit RGBA
  const parts = [SIGNATURE, chunk('IHDR', ihdr), chunk('IDAT', deflateSync(rows)), chunk('IEND', new Uint8Array(0))];
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

/** Split a stream of back-to-back PNGs (what `ffmpeg -f image2pipe -vcodec png -` writes) into single files. */
export function splitPngStream(stream: Uint8Array): Uint8Array[] {
  const out: Uint8Array[] = [];
  for (let start = 0; start < stream.length; ) {
    if (!hasSignature(stream, start)) throw new Error(`PNG stream: no signature at byte ${start}`);
    let o = start + 8;
    for (;;) {
      if (o + 12 > stream.length) throw new Error('PNG stream: truncated');
      const len = u32(stream, o);
      const isEnd = String.fromCharCode(...stream.subarray(o + 4, o + 8)) === 'IEND';
      o += 12 + len;
      if (isEnd) break;
    }
    out.push(stream.subarray(start, o));
    start = o;
  }
  return out;
}
