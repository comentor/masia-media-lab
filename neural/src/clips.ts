/**
 * Pictures a model's output could be, made from the pack's own frames without a model: what the shape gate is held to in the
 * controls. Pure functions on RGBA frames (gen's Rgba) and one writer that lays a clip out the way the gate reads a directory.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { decodePng, encodePng, shiftRgba, type Rgba } from '@masia-media-lab/gen';

export const pad = (i: number): string => `f${String(i).padStart(4, '0')}.png`;

export async function beautyOf(packDir: string, indexes: readonly number[]): Promise<Rgba[]> {
  return Promise.all(indexes.map(async (i) => decodePng(new Uint8Array(await readFile(join(packDir, 'beauty', pad(i)))))));
}

export async function writeClip(dir: string, frames: readonly Rgba[]): Promise<string> {
  await mkdir(dir, { recursive: true });
  await Promise.all(frames.map((f, k) => writeFile(join(dir, pad(k)), encodePng(f))));
  return dir;
}

export const shifted = (img: Rgba, px: number): Rgba => shiftRgba(img, px, 0);

export function mirrored(img: Rgba): Rgba {
  const data = new Uint8Array(img.data.length);
  for (let y = 0; y < img.height; y += 1) {
    for (let x = 0; x < img.width; x += 1) data.set(img.data.subarray((y * img.width + img.width - 1 - x) * 4, (y * img.width + img.width - x) * 4), (y * img.width + x) * 4);
  }
  return { width: img.width, height: img.height, data };
}

/** One pass of a box blur of half-width r along rows or columns, edges clamped, by a running sum. */
function boxPass(src: Float32Array, width: number, height: number, r: number, vertical: boolean): Float32Array {
  const out = new Float32Array(src.length);
  const lines = vertical ? width : height;
  const length = vertical ? height : width;
  const at = (line: number, k: number): number => (vertical ? k * width + line : line * width + k);
  const n = 2 * r + 1;
  for (let line = 0; line < lines; line += 1) {
    let sum = 0;
    for (let k = -r; k <= r; k += 1) sum += src[at(line, Math.min(length - 1, Math.max(0, k)))]!;
    for (let k = 0; k < length; k += 1) {
      out[at(line, k)] = sum / n;
      sum += src[at(line, Math.min(length - 1, k + r + 1))]! - src[at(line, Math.max(0, k - r))]!;
    }
  }
  return out;
}

/** Blurred to mush: a box of half-width r, three times over in each direction (close to a Gaussian). */
export function mush(img: Rgba, r: number): Rgba {
  const data = new Uint8Array(img.data.length);
  for (let c = 0; c < 3; c += 1) {
    let plane: Float32Array = Float32Array.from({ length: img.width * img.height }, (_, p) => img.data[p * 4 + c]!);
    for (let pass = 0; pass < 3; pass += 1) plane = boxPass(boxPass(plane, img.width, img.height, r, false), img.width, img.height, r, true);
    for (let p = 0; p < plane.length; p += 1) data[p * 4 + c] = Math.round(plane[p]!);
  }
  for (let p = 0; p < img.width * img.height; p += 1) data[p * 4 + 3] = 255;
  return { width: img.width, height: img.height, data };
}

/** A different look on the same shapes: inverted, dimmed, with grain. A restyle that keeps the geometry must still pass. */
export function regraded(img: Rgba, seed: number): Rgba {
  let s = seed >>> 0 || 1;
  const rand = (): number => {
    s ^= s << 13; s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5; s >>>= 0;
    return s / 4294967296;
  };
  const data = new Uint8Array(img.data.length);
  for (let p = 0; p < img.width * img.height; p += 1) {
    for (let c = 0; c < 3; c += 1) data[p * 4 + c] = Math.max(0, Math.min(255, Math.round(255 - 0.6 * img.data[p * 4 + c]! + (rand() - 0.5) * 12)));
    data[p * 4 + 3] = 255;
  }
  return { width: img.width, height: img.height, data };
}
