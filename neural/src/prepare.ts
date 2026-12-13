/**
 * Prepare: a seed and a frame count in, a control pack and the two files a depth-conditioned video model is given out.
 *
 *   <out>/pack/           the control pack of the chosen frames (city: beauty, depth, normals, ids, camera.json, manifest.json): the
 *                         ground truth the shape gate holds the model's output against
 *   <out>/control.mp4     the pack's depth as an 8-bit video, near bright (control.ts), at the model's frame rate
 *   <out>/ref.png         the pack's first beauty frame, byte for byte: the model's reference first frame
 *   <out>/prepared.json   what was asked and the hashes of what came out
 *
 * The flight has 180 frames at 30 fps; a clip of N frames takes N of them evenly spaced over the whole flight (so it ends on the
 * city under its aurora, as the film does), or every `stride`-th from the start. Frame i of the clip is `indexes[i]` of the flight and
 * the gate answers frame i of the output with frame `indexes[i]` of the pack.
 */
import { spawn } from 'node:child_process';
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { decodePng, readPack } from '@masia-media-lab/gates';
import { controlFrame, CONTROL_FLOOR, encodeControlVideo } from './control.ts';

/** Frames in the city's flight. Checked against the pack's own manifest after the render, so a change in the city is an error here, not a silent one. */
export const FLIGHT_FRAMES = 180;

export interface PrepareOptions {
  readonly seed: number;
  readonly out: string;
  readonly frames: number;
  readonly width: number;
  readonly height: number;
  readonly fps: number;
  /** Take every stride-th flight frame from 0 instead of spreading `frames` over the whole flight. */
  readonly stride?: number;
  /** Keep a pack already prepared in `out` for the same request instead of rendering it again. */
  readonly reuse?: boolean;
  readonly progress?: (line: string) => void;
}

export interface Prepared {
  readonly dir: string;
  readonly packDir: string;
  readonly controlFile: string;
  readonly refFile: string;
  readonly indexes: readonly number[];
  readonly width: number;
  readonly height: number;
  readonly fps: number;
  readonly seed: number;
  readonly controlSha256: string;
  readonly refSha256: string;
  /** The pack's own content hash (city's manifest): the same seed and size give the same one. */
  readonly packHash: string;
  /** True when a pack of the same request was already in `out` and was kept. */
  readonly reused: boolean;
}

/** Which flight frames a clip of `count` frames is made of. Pure. */
export function pickFrames(count: number, flightFrames: number = FLIGHT_FRAMES, stride?: number): number[] {
  if (!Number.isInteger(count) || count < 1) throw new RangeError(`a clip needs at least one frame, got ${count}`);
  if (stride !== undefined) {
    if (!Number.isInteger(stride) || stride < 1) throw new RangeError(`the stride is a whole number of frames, 1 or more, got ${stride}`);
    if ((count - 1) * stride >= flightFrames) throw new RangeError(`${count} frames at a stride of ${stride} run past the ${flightFrames}-frame flight`);
    return Array.from({ length: count }, (_, k) => k * stride);
  }
  if (count > flightFrames) throw new RangeError(`the flight has ${flightFrames} frames, a clip of ${count} cannot be made of distinct ones`);
  if (count === 1) return [0];
  return Array.from({ length: count }, (_, k) => Math.round((k * (flightFrames - 1)) / (count - 1)));
}

const sha = (bytes: Uint8Array | string): string => createHash('sha256').update(bytes).digest('hex');
const pad = (i: number): string => `f${String(i).padStart(4, '0')}.png`;

/** The city's control command, run as a process: it owns the browser, and a failure there is a failure there. */
async function renderPack(opts: PrepareOptions, indexes: readonly number[], packDir: string): Promise<void> {
  const script = createRequire(import.meta.url).resolve('@masia-media-lab/city/control');
  const args = [
    '--experimental-strip-types', script, '--out', packDir, '--seed', String(opts.seed), '--width', String(opts.width), '--height', String(opts.height),
    '--only', indexes.join(','),
  ];
  const child = spawn(process.execPath, args, { cwd: dirname(script), stdio: ['ignore', 'pipe', 'pipe'] });
  let tail = '';
  let pending = '';
  const take = (d: Buffer): void => {
    pending += d.toString('utf8');
    const lines = pending.split('\n');
    pending = lines.pop() ?? '';
    for (const line of lines) {
      tail = `${tail}${line}\n`.slice(-2000);
      if (line.startsWith('frame ') || line.startsWith('control pack') || line.startsWith('city seed')) opts.progress?.(`city: ${line}`);
    }
  };
  child.stdout.on('data', take);
  child.stderr.on('data', take);
  const code = await new Promise<number>((resolve, reject) => {
    child.on('error', reject);
    child.on('close', (c) => resolve(c ?? -1));
  });
  if (code !== 0) throw new Error(`the city's control command failed (exit ${code}); it needs a headless Chromium (pnpm exec playwright install chromium):\n${tail.trim()}`);
}

interface PreparedFile {
  readonly request: { seed: number; indexes: readonly number[]; width: number; height: number; fps: number; floor: number };
  readonly controlSha256: string;
  readonly refSha256: string;
  readonly packHash: string;
}

export async function prepare(opts: PrepareOptions): Promise<Prepared> {
  const say = opts.progress ?? (() => undefined);
  const indexes = pickFrames(opts.frames, FLIGHT_FRAMES, opts.stride);
  const dir = resolve(opts.out);
  const packDir = join(dir, 'pack');
  const controlFile = join(dir, 'control.mp4');
  const refFile = join(dir, 'ref.png');
  const request = { seed: opts.seed, indexes, width: opts.width, height: opts.height, fps: opts.fps, floor: CONTROL_FLOOR };
  await mkdir(dir, { recursive: true });

  if (opts.reuse) {
    try {
      const had = JSON.parse(await readFile(join(dir, 'prepared.json'), 'utf8')) as PreparedFile;
      if (JSON.stringify(had.request) === JSON.stringify(request) && sha(await readFile(controlFile)) === had.controlSha256 && sha(await readFile(refFile)) === had.refSha256) {
        say('the pack, the control video and the reference frame of this request are already here: kept');
        return { dir, packDir, controlFile, refFile, indexes, width: opts.width, height: opts.height, fps: opts.fps, seed: opts.seed, controlSha256: had.controlSha256, refSha256: had.refSha256, packHash: had.packHash, reused: true };
      }
    } catch {
      // nothing usable there: render it
    }
  }

  say(`rendering the control pack: ${indexes.length} frames of the flight, ${opts.width}x${opts.height}, seed ${opts.seed}`);
  await renderPack(opts, indexes, packDir);
  const pack = await readPack(packDir);
  if (pack.width !== opts.width || pack.height !== opts.height || JSON.stringify(pack.written) !== JSON.stringify(indexes)) {
    throw new Error(`the pack in ${packDir} is not the one asked for: ${pack.width}x${pack.height}, frames ${pack.written.join(',')}`);
  }
  const manifest = JSON.parse(await readFile(join(packDir, 'manifest.json'), 'utf8')) as { flightFrames?: number; contentHash?: string };
  if (manifest.flightFrames !== FLIGHT_FRAMES) throw new Error(`the city's flight has ${String(manifest.flightFrames)} frames, this chapter was written for ${FLIGHT_FRAMES}: update FLIGHT_FRAMES`);

  say('making the depth control video');
  const greys: Uint8Array[] = [];
  for (const i of indexes) {
    const depth = decodePng(await readFile(join(packDir, 'depth', pad(i))));
    const range = pack.range.get(i)!;
    greys.push(controlFrame(depth.samples, range.near, range.far));
  }
  await encodeControlVideo(greys, opts.width, opts.height, opts.fps, controlFile);
  await copyFile(join(packDir, 'beauty', pad(indexes[0]!)), refFile);

  const controlSha256 = sha(await readFile(controlFile));
  const refSha256 = sha(await readFile(refFile));
  const packHash = manifest.contentHash ?? '';
  const file: PreparedFile = { request, controlSha256, refSha256, packHash };
  await writeFile(join(dir, 'prepared.json'), `${JSON.stringify(file, null, 2)}\n`);
  return { dir, packDir, controlFile, refFile, indexes, width: opts.width, height: opts.height, fps: opts.fps, seed: opts.seed, controlSha256, refSha256, packHash, reused: false };
}

/** The 8-bit control frames of a prepared pack, recomputed from its depth: for the contact sheet, which shows what the model was given. */
export async function controlFramesOf(prepared: Prepared, positions: readonly number[]): Promise<Uint8Array[]> {
  const pack = await readPack(prepared.packDir);
  const out: Uint8Array[] = [];
  for (const k of positions) {
    const i = prepared.indexes[k]!;
    const depth = decodePng(await readFile(join(prepared.packDir, 'depth', pad(i))));
    const range = pack.range.get(i)!;
    out.push(controlFrame(depth.samples, range.near, range.far));
  }
  return out;
}
