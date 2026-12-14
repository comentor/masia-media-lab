/**
 * What the models that run elsewhere share (adapters/replicate.ts, runway.ts, topaz.ts): the bench's switch (`control`), the pack's
 * beauty frames as an mp4 or a picture to send, the clip a provider gives back fitted to the pack, and requests that say what went wrong.
 *
 * Fitting: a provider answers with its own size, frame rate and length. The clip is scaled until it covers the pack's picture (the
 * proportions kept), cut to size from the middle, and sampled at the pass's rate from its first frame, nearest frame in time (ffmpeg's
 * `fps` filter), so frame k of the answer is the frame shown at k / fps seconds. A clip shorter than the pack has its last frame held to
 * the end; the record says by how many frames.
 */
import { spawn } from 'node:child_process';
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { AdapterConfig } from './adapter.ts';
import { encodePngVideo, FFMPEG } from './control.ts';
import { framePath, type ControlPack } from './pack.ts';

/** The bench's switch: `on` gives the model the pack's motion (its control), `off` only the first frame or the text. */
export type ControlSwitch = 'on' | 'off';

export function controlOf(id: string, config: AdapterConfig): ControlSwitch {
  const v = String(config['control'] ?? 'on');
  if (v !== 'on' && v !== 'off') throw new Error(`${id}: control is on or off, got "${v}"`);
  return v;
}

/** A setting that is an address: refused before the run when it is not one. */
export function addressOf(id: string, config: AdapterConfig, key: string, fallback: string): string {
  const url = String(config[key] ?? fallback);
  try {
    new URL(url);
  } catch {
    throw new Error(`${id}: "${url}" is not an address`);
  }
  return url.replace(/\/+$/, '');
}

/** The most a run may cost, when `maxCost` is set: a price over it is refused before anything is sent. */
export function maxCostOf(id: string, config: AdapterConfig): number | null {
  if (config['maxCost'] === undefined) return null;
  const n = Number(config['maxCost']);
  if (!(n >= 0) || !Number.isFinite(n)) throw new Error(`${id}: maxCost is a number, 0 or more, got ${String(config['maxCost'])}`);
  return n;
}

export function checkPrice(id: string, price: number, unit: string, max: number | null): void {
  if (max !== null && price > max) throw new Error(`${id}: this run is priced at ${price} ${unit}, over maxCost ${max}: nothing was sent`);
}

/** The pack's frames at `rate` frames a second, nearest frame in time to the pass's `fps`: frame j of the answer is pack frame round(j fps' / rate). */
export function resampleIndexes(count: number, fps: number, rate: number): number[] {
  const seconds = count / fps;
  const n = Math.max(1, Math.round(seconds * rate));
  return Array.from({ length: n }, (_, j) => Math.min(count - 1, Math.round((j * fps) / rate)));
}

/**
 * The pack's beauty frames as an H.264 mp4 (crf 10), at the pass's rate or, with `rate`, at another one by holding frames (a model that
 * reads its input frame by frame, not by time, then sees the same seconds). Written to `file`; its bytes are given back.
 */
export async function beautyVideo(pack: ControlPack, fps: number, file: string, rate: number = fps): Promise<Uint8Array> {
  const order = rate === fps ? pack.written.map((_, i) => i) : resampleIndexes(pack.written.length, fps, rate);
  const pngs = await Promise.all(pack.written.map((n) => readFile(framePath(pack, 'frames', n))));
  await encodePngVideo(order.map((i) => pngs[i]!), rate, file);
  return new Uint8Array(await readFile(file));
}

/** A clip scaled to another size (Lanczos, H.264 at crf 10, as `beautyVideo` encodes): for a provider with a smallest input size. */
export async function scaledVideo(src: string, dst: string, width: number, height: number): Promise<Uint8Array> {
  await ffmpeg(['-hide_banner', '-v', 'error', '-y', '-i', src, '-vf', `scale=${width}:${height}:flags=lanczos`, '-an', '-c:v', 'libx264', '-preset', 'medium', '-crf', '10', '-pix_fmt', 'yuv420p', dst]);
  return new Uint8Array(await readFile(dst));
}

/** The pack's first beauty frame, a PNG. */
export async function firstFrame(pack: ControlPack): Promise<Uint8Array> {
  return new Uint8Array(await readFile(framePath(pack, 'frames', pack.written[0]!)));
}

export const dataUri = (bytes: Uint8Array, mime: string): string => `data:${mime};base64,${Buffer.from(bytes).toString('base64')}`;

/** A failed request: its status and the start of what the server said. 429 and 5xx may be asked again (`retryable`), the rest not. */
export class HttpError extends Error {
  readonly status: number;
  readonly retryable: boolean;
  constructor(what: string, status: number, body: string) {
    super(`${what}: ${status} ${body.replace(/\s+/g, ' ').trim().slice(0, 400)}`);
    this.name = 'HttpError';
    this.status = status;
    this.retryable = status === 429 || status >= 500;
  }
}

/** A JSON request; a status that is not 2xx throws `HttpError`. */
export async function requestJson<T>(what: string, url: string, init: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  const text = await res.text();
  if (!res.ok) throw new HttpError(what, res.status, text);
  try {
    return (text ? JSON.parse(text) : {}) as T;
  } catch {
    throw new Error(`${what}: ${res.status}, and the answer is not JSON: ${text.slice(0, 200)}`);
  }
}

/** A file from an address (a provider's output), its bytes. */
export async function download(what: string, url: string, signal: AbortSignal): Promise<Uint8Array> {
  const res = await fetch(url, { signal });
  if (!res.ok) throw new HttpError(what, res.status, await res.text().catch(() => ''));
  return new Uint8Array(await res.arrayBuffer());
}

function ffmpeg(args: readonly string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(FFMPEG, args, { stdio: ['ignore', 'ignore', 'pipe'] });
    let err = '';
    child.stderr.on('data', (d: Buffer) => {
      err += d.toString('utf8');
    });
    child.on('error', (e: NodeJS.ErrnoException) => reject(new Error(e.code === 'ENOENT' ? 'ffmpeg not found: install it or set FFMPEG to its path' : e.message)));
    child.on('close', (code) => (code === 0 ? resolve(err) : reject(new Error(`ffmpeg failed (exit ${code}): ${err.trim().split('\n').slice(-3).join(' | ')}`))));
  });
}

/** What ffmpeg says of a clip's video stream: its size and frame rate (from `-i` alone, which reads the header and decodes nothing). */
export async function clipInfo(file: string): Promise<{ width: number; height: number; fps: number | null }> {
  const said = await ffmpeg(['-hide_banner', '-i', file, '-f', 'null', '-frames:v', '0', '-']).catch((e: Error) => e.message);
  const m = /Video:.*?(\d{2,5})x(\d{2,5})/.exec(said);
  if (!m) throw new Error(`${file}: ffmpeg found no video stream in it`);
  const r = /(\d+(?:\.\d+)?) fps/.exec(said);
  return { width: Number(m[1]), height: Number(m[2]), fps: r ? Number(r[1]) : null };
}

/** The pack's picture and length, which a job keeps (its job.json) to fit the answer to. */
export interface Target {
  readonly width: number;
  readonly height: number;
  readonly count: number;
}

export const targetOf = (pack: ControlPack): Target => ({ width: pack.width, height: pack.height, count: pack.written.length });

export interface Fitted {
  /** PNG bytes, as many as the pack has frames. */
  readonly frames: Uint8Array[];
  /** What the clip was, and what was done to it, for the record. */
  readonly note: string;
}

export interface FitOptions {
  /**
   * For a model that was sent the pack's frames as a video and may answer frame for frame: a clip with exactly the pack's frame count
   * is read in order, frame k as the pack's frame k, whatever rate its header says. Any other clip is sampled by time as usual.
   */
  readonly frameForFrame?: boolean;
}

/**
 * A provider's clip made into the pack's frames (see the top of this file). `dir` is a folder the model keeps its files in; the clip is
 * written there as `answer.mp4`, the fitted frames under `fitted/`.
 */
export async function fitClip(video: Uint8Array, target: Target, fps: number, dir: string, opts: FitOptions = {}): Promise<Fitted> {
  await mkdir(dir, { recursive: true });
  const file = join(dir, 'answer.mp4');
  await writeFile(file, video);
  const info = await clipInfo(file);
  const out = join(dir, 'fitted');
  await rm(out, { recursive: true, force: true });
  await mkdir(out, { recursive: true });
  const { width, height, count } = target;
  const picture = `scale=${width}:${height}:force_original_aspect_ratio=increase:flags=lanczos,crop=${width}:${height}`;
  // frame for frame: every decoded frame once (no rate change); by time: the fps filter picks the frame shown at k / fps
  const decode = (vf: string, most: number, everyFrame: boolean): Promise<string> =>
    ffmpeg(['-hide_banner', '-v', 'error', '-y', '-i', file, '-vf', vf, ...(everyFrame ? ['-fps_mode', 'passthrough'] : []), '-frames:v', String(most), '-pix_fmt', 'rgb24', join(out, 'f%04d.png')]);
  const pngs = async (): Promise<string[]> => (await readdir(out)).filter((f) => f.endsWith('.png')).sort();
  let byFrame = false;
  if (opts.frameForFrame) {
    await decode(picture, count + 1, true);
    byFrame = (await pngs()).length === count;
    if (!byFrame) {
      await rm(out, { recursive: true, force: true });
      await mkdir(out, { recursive: true });
    }
  }
  if (!byFrame) await decode(`${picture},fps=${fps}`, count, false);
  const names = await pngs();
  if (names.length === 0) throw new Error(`${file}: ffmpeg gave no frames`);
  const frames = await Promise.all(names.map(async (f) => new Uint8Array(await readFile(join(out, f)))));
  const held = count - frames.length;
  while (frames.length < count) frames.push(frames[frames.length - 1]!);
  const cover = width / height === info.width / info.height ? 'scaled' : 'scaled to cover and cut from the middle';
  return {
    frames,
    note: `the clip came back ${info.width}x${info.height}${info.fps !== null ? ` at ${info.fps} fps` : ''}; ${cover} to ${width}x${height} and ${byFrame ? `read frame for frame (it has the input's ${count} frames)` : `sampled at ${fps} fps`}${held > 0 ? `; it was ${held} frames short, its last frame held` : ''}`,
  };
}
