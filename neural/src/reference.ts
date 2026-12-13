/**
 * A picture from outside the pack as the model's reference image (`--ref-image`): read, described, and made the size of the request.
 *
 * The file is a PNG or a JPEG (told by its first bytes, not by its name). It is fitted the way a poster fits a frame, "cover": scaled
 * until it fills the picture, then cut to size from the middle, so nothing is stretched. ffmpeg does the scaling (Lanczos) and writes
 * `ref.png`, 8-bit RGB: an alpha channel is dropped, and the orientation a camera wrote into a JPEG's EXIF is not read.
 * The report names the file by its base name and its hash, never by where it was.
 */
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { basename } from 'node:path';
import { FFMPEG } from './control.ts';

/** What the report says about the picture a run was given: not the path, the file's own name and what is in it. */
export interface ExternalImage {
  /** The file's base name. */
  readonly name: string;
  readonly format: 'png' | 'jpeg';
  /** The picture's own size, before it was fitted. */
  readonly width: number;
  readonly height: number;
  /** The hash of the file as it was given. */
  readonly sha256: string;
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
/** The start-of-frame markers of a JPEG, which hold its size (not the tables, 0xC4, 0xC8 and 0xCC, that sit between them). */
const JPEG_FRAME_MARKERS: ReadonlySet<number> = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf]);

const u16 = (b: Uint8Array, at: number): number => (b[at]! << 8) | b[at + 1]!;
const u32 = (b: Uint8Array, at: number): number => ((b[at]! << 24) | (b[at + 1]! << 16) | (b[at + 2]! << 8) | b[at + 3]!) >>> 0;

/** The format and the size of a PNG or a JPEG, read from its header. Throws on anything else. Pure. */
export function imageInfo(bytes: Uint8Array): { readonly format: 'png' | 'jpeg'; readonly width: number; readonly height: number } {
  const refuse = (): never => {
    throw new RangeError('--ref-image is a PNG or a JPEG file (the first bytes of the file say which; this is neither, or its header is cut short)');
  };
  if (bytes.length >= 24 && PNG_SIGNATURE.every((v, i) => bytes[i] === v) && String.fromCharCode(...bytes.subarray(12, 16)) === 'IHDR') {
    const [width, height] = [u32(bytes, 16), u32(bytes, 20)];
    return width > 0 && height > 0 ? { format: 'png', width, height } : refuse();
  }
  if (bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8) {
    let at = 2;
    while (at + 4 <= bytes.length) {
      if (bytes[at] !== 0xff) break;
      const marker = bytes[at + 1]!;
      if (marker === 0xff) {
        at += 1; // a fill byte before a marker
        continue;
      }
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
        at += 2; // a marker with no length
        continue;
      }
      if (marker === 0xda) break; // the scan: the frame header would have come before it
      if (JPEG_FRAME_MARKERS.has(marker)) {
        if (at + 9 > bytes.length) break;
        const [height, width] = [u16(bytes, at + 5), u16(bytes, at + 7)];
        return width > 0 && height > 0 ? { format: 'jpeg', width, height } : refuse();
      }
      at += 2 + u16(bytes, at + 2);
    }
  }
  return refuse();
}

/** Reads the picture and says what it is: its base name, format, size and hash. */
export async function readReferenceImage(file: string): Promise<ExternalImage> {
  const bytes = await readFile(file).catch(() => {
    throw new Error(`--ref-image: cannot read the file '${file}'`);
  });
  const { format, width, height } = imageInfo(new Uint8Array(bytes));
  return { name: basename(file), format, width, height, sha256: createHash('sha256').update(bytes).digest('hex') };
}

/**
 * How a picture of `width` x `height` is made the size of the request without stretching it: scaled by the larger of the two ratios, so it
 * covers the picture, then cut to size from the middle. Returns the scaled size and where the cut starts. Pure.
 */
export function coverBox(width: number, height: number, toWidth: number, toHeight: number): { scaledWidth: number; scaledHeight: number; cropX: number; cropY: number } {
  const k = Math.max(toWidth / width, toHeight / height);
  const scaledWidth = Math.max(toWidth, Math.round(width * k));
  const scaledHeight = Math.max(toHeight, Math.round(height * k));
  return { scaledWidth, scaledHeight, cropX: Math.floor((scaledWidth - toWidth) / 2), cropY: Math.floor((scaledHeight - toHeight) / 2) };
}

/** Writes `file` as a `toWidth` x `toHeight` PNG (cover, see `coverBox`) at `dest`. */
export async function fitReferenceImage(file: string, dest: string, toWidth: number, toHeight: number): Promise<void> {
  const { width, height } = imageInfo(new Uint8Array(await readFile(file)));
  const box = coverBox(width, height, toWidth, toHeight);
  const filter = `scale=${box.scaledWidth}:${box.scaledHeight}:flags=lanczos,crop=${toWidth}:${toHeight}:${box.cropX}:${box.cropY}`;
  const child = spawn(FFMPEG, ['-hide_banner', '-v', 'error', '-nostats', '-y', '-i', file, '-vf', filter, '-frames:v', '1', '-update', '1', '-pix_fmt', 'rgb24', '-map_metadata', '-1', dest], { stdio: ['ignore', 'ignore', 'pipe'] });
  let err = '';
  child.stderr.on('data', (d: Buffer) => {
    err += d.toString('utf8');
  });
  const code = await new Promise<number>((resolve, reject) => {
    child.on('error', (e: NodeJS.ErrnoException) => reject(new Error(e.code === 'ENOENT' ? 'ffmpeg not found: install it or set FFMPEG to its path' : e.message)));
    child.on('close', (c) => resolve(c ?? -1));
  });
  if (code !== 0) throw new Error(`ffmpeg could not fit the reference image to ${toWidth}x${toHeight} (exit ${code}): ${err.trim().split('\n').slice(-3).join(' | ')}`);
}
