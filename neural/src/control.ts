/**
 * The control video: a flight's depth, as the picture a depth-conditioned video model reads.
 *
 * The pack's depth is 16-bit and logarithmic, exact, with code 0 for "no geometry". A control video is 8-bit and relative: near is
 * bright, far is dark, nothing is black, the way a monocular depth estimator draws it. The step between the two is
 *
 *     v = FLOOR + (1/z - 1/zFar) / (1/zNear - 1/zFar) * (255 - FLOOR)        for a pixel with geometry
 *     v = 0                                                                  for sky (code 0)
 *
 * where zNear and zFar are the nearest and farthest depths IN THAT FRAME. Inverse depth, not depth, because a depth network's own
 * output is closer to disparity: a surface twice as near is twice as bright, and the far field is compressed instead of the near one.
 * The FLOOR (32) keeps the farthest solid thing above the sky, so a distant sphere is not read as a hole. The normalisation is per
 * frame, so a flight that starts 57 m from a sphere and ends 51 km from the whole city keeps the same contrast throughout; the price is
 * that a frame's brightness is not comparable with the next one's, and the control video can pump where the nearest surface jumps.
 */
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { decodeDepth, DEPTH_CODE_NONE } from '@masia-media-lab/city/pack';

export const CONTROL_FLOOR = 32;

/** One depth frame (16-bit codes) to one 8-bit control frame. */
export function controlFrame(depth: Uint16Array, near: number, far: number, floor: number = CONTROL_FLOOR): Uint8Array {
  let lo = 65536;
  let hi = 0;
  for (let i = 0; i < depth.length; i += 1) {
    const c = depth[i]!;
    if (c === DEPTH_CODE_NONE) continue;
    if (c < lo) lo = c;
    if (c > hi) hi = c;
  }
  const out = new Uint8Array(depth.length);
  if (hi === 0) return out; // all sky
  const inverse = (code: number): number => 1 / decodeDepth(code, near, far);
  const dNear = inverse(lo);
  const dFar = inverse(hi);
  const span = dNear - dFar;
  // one value per code in range: a frame has a million pixels and at most 65535 codes
  const lut = new Uint8Array(hi + 1);
  for (let c = lo; c <= hi; c += 1) lut[c] = span > 0 ? Math.round(floor + ((inverse(c) - dFar) / span) * (255 - floor)) : 255;
  for (let i = 0; i < depth.length; i += 1) {
    const c = depth[i]!;
    if (c !== DEPTH_CODE_NONE) out[i] = lut[c]!;
  }
  return out;
}

export const FFMPEG = process.env['FFMPEG'] || 'ffmpeg';

/**
 * Encodes grey frames to an H.264 mp4: crf 10, yuv420p, one thread and no version stamp, so the same frames give the same bytes with
 * the same ffmpeg build (x264's output depends on its thread count and the muxer writes its own version unless told not to).
 * The frames are piped as raw video, so they may be named and numbered however the pack names them.
 */
export async function encodeControlVideo(frames: readonly Uint8Array[], width: number, height: number, fps: number, file: string): Promise<void> {
  const args = [
    '-hide_banner', '-v', 'error', '-nostats', '-y',
    '-f', 'rawvideo', '-pix_fmt', 'gray', '-s', `${width}x${height}`, '-r', String(fps), '-i', '-',
    '-an', '-c:v', 'libx264', '-preset', 'medium', '-crf', '10', '-pix_fmt', 'yuv420p', '-threads', '1',
    '-fflags', '+bitexact', '-flags:v', '+bitexact', '-map_metadata', '-1', file,
  ];
  const child = spawn(FFMPEG, args, { stdio: ['pipe', 'ignore', 'pipe'] });
  let err = '';
  child.stderr.on('data', (d: Buffer) => {
    err += d.toString('utf8');
  });
  const closed = new Promise<number>((resolve, reject) => {
    child.on('error', (e: NodeJS.ErrnoException) => reject(new Error(e.code === 'ENOENT' ? 'ffmpeg not found: install it or set FFMPEG to its path' : e.message)));
    child.on('close', (code) => resolve(code ?? -1));
  });
  child.stdin.on('error', () => undefined); // a dead ffmpeg is reported by its exit code below, not by EPIPE
  for (const frame of frames) {
    if (!child.stdin.write(frame)) await Promise.race([once(child.stdin, 'drain'), closed]);
  }
  child.stdin.end();
  const code = await closed;
  if (code !== 0) throw new Error(`ffmpeg failed encoding ${file} (exit ${code}): ${err.trim().split('\n').slice(-3).join(' | ')}`);
}

/** The frames of a clip as a numbered PNG sequence become one mp4 (the model's output): crf 12, yuv420p, same bitexact settings. */
export async function encodeFramesToMp4(pattern: string, fps: number, file: string): Promise<void> {
  const child = spawn(
    FFMPEG,
    ['-hide_banner', '-v', 'error', '-nostats', '-y', '-framerate', String(fps), '-i', pattern, '-an', '-c:v', 'libx264', '-preset', 'medium', '-crf', '12', '-pix_fmt', 'yuv420p', '-threads', '1', '-fflags', '+bitexact', '-flags:v', '+bitexact', '-map_metadata', '-1', file],
    { stdio: ['ignore', 'ignore', 'pipe'] },
  );
  let err = '';
  child.stderr.on('data', (d: Buffer) => {
    err += d.toString('utf8');
  });
  const code = await new Promise<number>((resolve, reject) => {
    child.on('error', (e: NodeJS.ErrnoException) => reject(new Error(e.code === 'ENOENT' ? 'ffmpeg not found: install it or set FFMPEG to its path' : e.message)));
    child.on('close', (c) => resolve(c ?? -1));
  });
  if (code !== 0) throw new Error(`ffmpeg failed encoding ${file} (exit ${code}): ${err.trim().split('\n').slice(-3).join(' | ')}`);
}
