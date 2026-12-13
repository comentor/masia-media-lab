/**
 * A small made-up "city" for the shape gate's tests: discs of several bodies on a dark sky, each with an id, a depth and a shaded
 * face, drawn the way a control pack would hold them (ids, 16-bit log depth, a beauty frame). No city package, no browser: the
 * gates stand alone. The scene is deliberately not mirror-symmetric and not periodic, so a mirrored or slid copy is a different picture.
 */
import { deflateSync } from 'node:zlib';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export const W = 640;
export const H = 352;
export const NEAR = 1;
export const FAR = 1000;

/** A seeded generator (mulberry32): the same seed, the same scene, on every machine. */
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

export interface Scene {
  readonly ids: Uint8Array;
  /** Depth codes as the pack writes them: 0 nothing, else log-encoded between NEAR and FAR. */
  readonly depth: Uint16Array;
  /** The beauty frame, grey: lit discs on a dark sky. */
  readonly luma: Uint8Array;
}

const codeOf = (z: number): number => 1 + Math.round((Math.log(z / NEAR) / Math.log(FAR / NEAR)) * 65534);

/** `count` discs, far ones first so near ones cover them; each is a body (an id 1..9) with its own depth and brightness. */
export function scene(seed: number, count = 70): Scene {
  const rand = rng(seed);
  const ids = new Uint8Array(W * H);
  const depth = new Uint16Array(W * H);
  const luma = new Uint8Array(W * H).fill(10);
  const discs = Array.from({ length: count }, () => ({
    x: rand() * W,
    y: rand() * H,
    r: 8 + rand() * 40,
    z: 5 + rand() * 900,
    id: 1 + Math.floor(rand() * 9),
    tone: 70 + rand() * 170,
  })).sort((a, b) => b.z - a.z);
  for (const d of discs) {
    const code = codeOf(d.z);
    for (let y = Math.max(0, Math.floor(d.y - d.r)); y < Math.min(H, Math.ceil(d.y + d.r)); y += 1) {
      for (let x = Math.max(0, Math.floor(d.x - d.r)); x < Math.min(W, Math.ceil(d.x + d.r)); x += 1) {
        const dx = x + 0.5 - d.x;
        const dy = y + 0.5 - d.y;
        if (dx * dx + dy * dy > d.r * d.r) continue;
        const p = y * W + x;
        ids[p] = d.id;
        depth[p] = code;
        // lit from the upper left: the face is shaded, the rim is dim, so the outline is a step the way a sphere's is
        luma[p] = Math.round(d.tone * (0.55 + 0.45 * Math.max(0, (-dx - dy) / (1.4 * d.r) + 0.5)));
      }
    }
  }
  return { ids, depth, luma };
}

// -- the controls a model's output might be, made from a beauty frame ---------------------------------------------------------------

export function shifted(luma: Uint8Array, dx: number): Uint8Array {
  const out = new Uint8Array(luma.length);
  for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) out[y * W + x] = luma[y * W + Math.min(W - 1, Math.max(0, x - dx))]!;
  return out;
}

export function mirrored(luma: Uint8Array): Uint8Array {
  const out = new Uint8Array(luma.length);
  for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) out[y * W + x] = luma[y * W + (W - 1 - x)]!;
  return out;
}

/** Three passes of a box blur of radius `r`: the "blurred to mush" picture. */
export function blurred(luma: Uint8Array, r: number): Uint8Array {
  let a = Float32Array.from(luma);
  const n = 2 * r + 1;
  for (let pass = 0; pass < 3; pass += 1) {
    const tmp = new Float32Array(a.length);
    for (let y = 0; y < H; y += 1) {
      for (let x = 0; x < W; x += 1) {
        let s = 0;
        for (let k = -r; k <= r; k += 1) s += a[y * W + Math.min(W - 1, Math.max(0, x + k))]!;
        tmp[y * W + x] = s / n;
      }
    }
    const next = new Float32Array(a.length);
    for (let y = 0; y < H; y += 1) {
      for (let x = 0; x < W; x += 1) {
        let s = 0;
        for (let k = -r; k <= r; k += 1) s += tmp[Math.min(H - 1, Math.max(0, y + k)) * W + x]!;
        next[y * W + x] = s / n;
      }
    }
    a = next;
  }
  return Uint8Array.from(a, (v) => Math.round(v));
}

export function noise(seed: number): Uint8Array {
  const rand = rng(seed);
  return Uint8Array.from({ length: W * H }, () => Math.floor(rand() * 256));
}

/** A different look on the same shapes: inverted and dimmed, with grain. A restyle that keeps the geometry must still pass. */
export function regraded(luma: Uint8Array, seed: number): Uint8Array {
  const rand = rng(seed);
  return Uint8Array.from(luma, (v) => Math.max(0, Math.min(255, Math.round(255 - v * 0.6 + (rand() - 0.5) * 12))));
}

// -- writing a pack, as the city's control command writes one --------------------------------------------------------------------

const crcTable = Uint32Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (const b of bytes) c = crcTable[(c ^ b) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type: string, body: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + body.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, body.length);
  for (let i = 0; i < 4; i += 1) out[4 + i] = type.charCodeAt(i);
  out.set(body, 8);
  view.setUint32(8 + body.length, crc32(out.subarray(4, 8 + body.length)));
  return out;
}

/** A non-interlaced PNG of `channels` samples per pixel at `depth` bits (8 or 16), filter 0; `palette` makes it an indexed image. */
export function png(width: number, height: number, depth: 8 | 16, channels: 1 | 3, samples: ArrayLike<number>, palette?: readonly number[]): Uint8Array {
  const bytes = depth / 8;
  const stride = width * channels * bytes;
  const raw = new Uint8Array(height * (stride + 1));
  for (let y = 0; y < height; y += 1) {
    for (let i = 0; i < width * channels; i += 1) {
      const v = samples[y * width * channels + i]!;
      if (bytes === 1) raw[y * (stride + 1) + 1 + i] = v;
      else {
        raw[y * (stride + 1) + 1 + i * 2] = v >> 8;
        raw[y * (stride + 1) + 1 + i * 2 + 1] = v & 255;
      }
    }
  }
  const head = new Uint8Array(13);
  const hv = new DataView(head.buffer);
  hv.setUint32(0, width);
  hv.setUint32(4, height);
  head[8] = depth;
  head[9] = palette ? 3 : channels === 1 ? 0 : 2;
  const parts = [new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', head)];
  if (palette) parts.push(chunk('PLTE', Uint8Array.from(palette.flatMap((c) => [(c >> 16) & 255, (c >> 8) & 255, c & 255]))));
  parts.push(chunk('IDAT', deflateSync(raw)), chunk('IEND', new Uint8Array(0)));
  return Buffer.concat(parts);
}

export const grayPng = (luma: Uint8Array): Uint8Array => png(W, H, 8, 1, luma);

/** Writes a pack of the given scenes (one per frame number) in the layout of the city's control command: what the gate reads, and the beauty frames. */
export async function writePack(dir: string, frames: ReadonlyArray<{ readonly frame: number; readonly scene: Scene }>): Promise<void> {
  await mkdir(join(dir, 'depth'), { recursive: true });
  await mkdir(join(dir, 'ids'), { recursive: true });
  await mkdir(join(dir, 'beauty'), { recursive: true });
  const palette = Array.from({ length: 10 }, (_, i) => i * 0x1a1a1a);
  for (const { frame, scene: s } of frames) {
    const name = `f${String(frame).padStart(4, '0')}.png`;
    await writeFile(join(dir, 'depth', name), png(W, H, 16, 1, s.depth));
    await writeFile(join(dir, 'ids', name), png(W, H, 8, 1, s.ids, palette));
    await writeFile(join(dir, 'beauty', name), grayPng(s.luma));
  }
  await writeFile(
    join(dir, 'manifest.json'),
    JSON.stringify({
      pack: 'city-control-pack',
      frames: { written: frames.map((f) => f.frame) },
      size: { width: W, height: H },
      encodings: { ids: { legend: [{ id: 0, name: 'sky' }, { id: 1, name: 'skin' }] } },
    }),
  );
  await writeFile(join(dir, 'camera.json'), JSON.stringify({ frames: frames.map((f) => ({ frame: f.frame, near: NEAR, far: FAR })) }));
}
