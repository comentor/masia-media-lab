import { spawn } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { decodePng, encodePng, splitPngStream, type Rgba } from './png.ts';

/**
 * Getting frames out of a clip.
 *
 * Real clips (mp4) go through ffmpeg: `-f image2pipe -vcodec png` writes the frames back to back and `splitPngStream` cuts
 * them apart again. The offline fake provider writes a tiny container of its own (the magic below, then PNGs back to back)
 * so the whole pipeline - including the shape score - runs in tests with no ffmpeg and no network.
 */
const MAGIC = new TextEncoder().encode('MMLFAKE1');

export function packFakeClip(frames: Rgba[]): Uint8Array {
  const parts = frames.map((f) => encodePng(f));
  const out = new Uint8Array(MAGIC.length + parts.reduce((n, p) => n + p.length, 0));
  out.set(MAGIC, 0);
  let at = MAGIC.length;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

export function isFakeClip(bytes: Uint8Array): boolean {
  return bytes.length >= MAGIC.length && MAGIC.every((b, i) => bytes[i] === b);
}

export function unpackFakeClip(bytes: Uint8Array): Rgba[] {
  if (!isFakeClip(bytes)) throw new Error('not a fake clip');
  return splitPngStream(bytes.subarray(MAGIC.length)).map((p) => decodePng(p));
}

export interface FrameOptions {
  /** Output width; the height follows the aspect ratio. Default 320. */
  width?: number;
  /** Sample this many frames per second (default: every frame). Ignored for fake clips. */
  fps?: number;
  /** ffmpeg binary. Default: env FFMPEG, else `ffmpeg` on the path. */
  ffmpeg?: string;
}

/** Decode a clip into frames: a fake clip directly, anything else through ffmpeg. */
export async function framesOfClip(bytes: Uint8Array, opts: FrameOptions = {}): Promise<Rgba[]> {
  if (isFakeClip(bytes)) return unpackFakeClip(bytes);
  const dir = await mkdtemp(join(tmpdir(), 'mml-gen-frames-'));
  try {
    const file = join(dir, 'clip.mp4');
    await writeFile(file, bytes);
    const filters = [opts.fps ? `fps=${opts.fps}` : null, `scale=${opts.width ?? 320}:-2`].filter(Boolean).join(',');
    const stdout = await runFfmpeg(opts.ffmpeg ?? process.env['FFMPEG'] ?? 'ffmpeg', ['-v', 'error', '-i', file, '-vf', filters, '-f', 'image2pipe', '-vcodec', 'png', '-']);
    return splitPngStream(stdout).map((p) => decodePng(p));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

function runFfmpeg(bin: string, args: string[]): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    child.stdout.on('data', (c: Buffer) => out.push(c));
    child.stderr.on('data', (c: Buffer) => err.push(c));
    child.on('error', (e) => reject(new Error(`could not start ${bin}: ${e.message} - install ffmpeg or set FFMPEG`)));
    child.on('close', (code) => (code === 0 ? resolve(Buffer.concat(out)) : reject(new Error(`ffmpeg exited ${code}: ${Buffer.concat(err).toString().slice(0, 400)}`))));
  });
}
