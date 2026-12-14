import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { frameAtMs, framesBefore, readSpec } from '@masia-media-lab/player/engine';
import { audioTimeline, timelineClips, totalDurationMs, type FilmSpec } from '@masia-media-lab/spec';
import { openCapture, type CaptureOptions, type CaptureSession, type LoadInfo } from './browser.ts';
import { buildCues, type CueSidecar } from './cues.ts';
import { masterArgs, type FrameFormat } from './encode.ts';
import { renderMix } from './mix.ts';
import { run, startFrameSink, type FrameSink } from './ffmpeg.ts';
import { probe, type Probe } from './probe.ts';

export interface RenderOptions extends Omit<CaptureOptions, 'specFile'> {
  specFile: string;
  out: string;
  /** Frame rate of the master; the spec's own by default. */
  fps?: number;
  /** Excerpt, seconds of film time. */
  fromS?: number;
  toS?: number;
  /** How frames cross from the page to ffmpeg: PNG (default; lossless, about 5x faster at 1080p) or raw RGBA. */
  format?: FrameFormat;
  crf?: number;
  /** Mix the film's sound into the master (default true): voice takes, effects, the video layers' own sound and the bed (mix.ts). */
  audio?: boolean;
  /** Bring the mix to this integrated loudness, LUFS (one static gain, as far as the true-peak ceiling allows). Default: as mixed. */
  loudness?: number;
  onProgress?: (p: Progress) => void;
}

export interface Progress {
  done: number;
  total: number;
  /** Frames per second of wall time since the start. */
  rate: number;
  etaS: number;
}

export interface RenderResult {
  out: string;
  cuesFile: string;
  frames: number;
  width: number;
  height: number;
  fps: number;
  durationS: number;
  elapsedS: number;
  probe: Probe;
  warnings: string[];
}

/** The film frames of an excerpt: indices `first .. first + count - 1` on the grid of `fps`. */
export function frameRange(totalMs: number, fps: number, fromS?: number, toS?: number): { first: number; count: number; fromMs: number; toMs: number } {
  const fromMs = Math.max(0, Math.round((fromS ?? 0) * 1000));
  const toMs = Math.min(totalMs, toS === undefined ? totalMs : Math.round(toS * 1000));
  if (!(toMs > fromMs)) throw new Error(`empty excerpt: ${fromMs} ms to ${toMs} ms of a ${totalMs} ms film`);
  const first = framesBefore(fromMs, fps);
  const end = framesBefore(toMs, fps);
  if (end <= first) throw new Error(`the excerpt holds no frame at ${fps} fps`);
  return { first, count: end - first, fromMs, toMs };
}

/**
 * A `city` layer has no picture without its 3D world. Where the world could not be made (no WebGL, or the chunk did not load) the
 * player draws a placeholder card in its place, which is right for a preview and wrong for a master or a still that someone will
 * take for the film: so the export stops, before it writes a frame. A missing picture or clip is different, and stays a warning.
 */
export function requireWorld(info: Pick<LoadInfo, 'cityWorld'>): void {
  if (info.cityWorld) {
    throw new Error(`the film has a city layer, but its 3D world could not be made here: ${info.cityWorld}. The export stops here, because a render would draw a placeholder card where the city should be.`);
  }
}

/** Read and validate a spec file; the warnings come back with it. */
export function loadSpecFile(file: string): { spec: FilmSpec; warnings: string[] } {
  const { spec, warnings } = readSpec(JSON.parse(readFileSync(file, 'utf8')));
  return { spec, warnings: warnings.map((w) => w.path + ": " + w.message) };
}

/**
 * Frames `first .. first + count - 1` of the film, in order, as encoded pixels. The next frame is requested while the
 * caller still holds the current one, so the browser and the consumer overlap.
 */
export async function* captureFrames(session: CaptureSession, fps: number, first: number, count: number, format: FrameFormat): AsyncGenerator<{ index: number; tMs: number; data: Buffer }> {
  let next: Promise<Buffer> | null = null;
  const start = (k: number): Promise<Buffer> => session.frame(frameAtMs(k, fps), format);
  if (count > 0) next = start(first);
  for (let i = 0; i < count; i += 1) {
    const k = first + i;
    const data = await next!;
    next = i + 1 < count ? start(k + 1) : null;
    yield { index: k, tMs: frameAtMs(k, fps), data };
  }
}

export function sha256(parts: Iterable<Buffer>): string {
  const h = createHash('sha256');
  for (const p of parts) h.update(p);
  return h.digest('hex');
}

/** Render a spec (or an excerpt) to a master mp4 and its cue sidecar. */
export async function renderFilm(opts: RenderOptions): Promise<RenderResult> {
  const warnings: string[] = [];
  const { spec, warnings: specWarnings } = loadSpecFile(opts.specFile);
  warnings.push(...specWarnings);
  const fps = opts.fps ?? spec.fps;
  const totalMs = totalDurationMs(spec);
  const range = frameRange(totalMs, fps, opts.fromS, opts.toS);
  const format = opts.format ?? 'png';
  const out = resolve(opts.out);
  mkdirSync(dirname(out), { recursive: true });

  // the sound is mixed to a WAV first (every clip of audioTimeline in the language of the render), then encoded with the picture
  let audio: { file: string; filter: string } | undefined;
  const mixFile = `${out}.mix.wav`;
  const lang = opts.lang ?? spec.languages[0]!;
  if (opts.audio !== false && timelineClips(audioTimeline(spec, lang)).some((c) => !c.muted)) {
    const m = await renderMix({ specFile: opts.specFile, lang, fromMs: range.fromMs, toMs: range.toMs, out: mixFile, ...(opts.loudness !== undefined ? { loudness: opts.loudness } : {}) });
    warnings.push(...m.warnings);
    if (m.plan.filter !== null) audio = { file: mixFile, filter: 'apad' };
    else warnings.push('no clip of the sound is on disk; the master is silent');
  }

  const started = Date.now();
  const session = await openCapture({ ...opts, specFile: opts.specFile });
  try {
    requireWorld(session.info);
    const { width, height } = session.info;
    if (session.info.missing.length) warnings.push(`missing media drawn as placeholders: ${session.info.missing.join(', ')}`);
    // ffmpeg writes `<out>.part`; `out` is replaced only by a finished file, so a render that fails (or is killed) leaves
    // the master of the last good render as it was
    const part = `${out}.part`;
    rmSync(part, { force: true });
    let sink: FrameSink | undefined;
    try {
      sink = startFrameSink(masterArgs({ width, height, fps, format, output: part, crf: opts.crf ?? 16, durationS: range.count / fps, audio }));
      let done = 0;
      for await (const f of captureFrames(session, fps, range.first, range.count, format)) {
        await sink.write(f.data);
        done += 1;
        if (opts.onProgress && (done % Math.max(1, Math.round(fps)) === 0 || done === range.count)) {
          const rate = done / Math.max(0.001, (Date.now() - started) / 1000);
          opts.onProgress({ done, total: range.count, rate, etaS: (range.count - done) / rate });
        }
      }
      await sink.end();
      renameSync(part, out);
    } catch (e) {
      sink?.kill();
      try {
        rmSync(part, { force: true, maxRetries: 5, retryDelay: 100 }); // a dying ffmpeg can hold the file for a moment on Windows
      } catch {
        /* the next render removes it */
      }
      throw e;
    }
  } finally {
    await session.close();
    rmSync(mixFile, { force: true });
  }

  const t0 = frameAtMs(range.first, fps);
  const t1 = frameAtMs(range.first + range.count, fps);
  const sidecar: CueSidecar = buildCues(spec, opts.fromS === undefined && opts.toS === undefined ? undefined : { fromMs: t0, toMs: t1 });
  const cuesFile = out.replace(/\.[^./]+$/, '') + '.cues.json';
  writeFileSync(cuesFile, JSON.stringify(sidecar, null, 2) + '\n');
  const p = await probe(out);
  if (p.frames !== range.count) warnings.push(`the file holds ${p.frames} frames, ${range.count} were sent`);
  return { out, cuesFile, frames: range.count, width: session.info.width, height: session.info.height, fps, durationS: range.count / fps, elapsedS: (Date.now() - started) / 1000, probe: p, warnings };
}

export interface StillOptions extends CaptureOptions {
  /** Film time in seconds, snapped to the frame grid. */
  atS: number;
  out: string;
  fps?: number;
}

/** One frame of the film as a PNG file. */
export async function renderStill(opts: StillOptions): Promise<{ out: string; tMs: number; width: number; height: number; bytes: number }> {
  const { spec } = loadSpecFile(opts.specFile);
  const fps = opts.fps ?? spec.fps;
  const tMs = frameAtMs(Math.round(opts.atS * fps), fps);
  if (tMs >= totalDurationMs(spec)) throw new Error(`--at ${opts.atS} s is past the end of the film (${totalDurationMs(spec)} ms)`);
  const out = resolve(opts.out);
  mkdirSync(dirname(out), { recursive: true });
  const session = await openCapture(opts);
  try {
    requireWorld(session.info);
    const png = await session.frame(tMs, 'png');
    // The browser's PNG is lossless but lightly compressed; ffmpeg's deflate at level 100 with adaptive
    // filters gives the same pixels in a smaller file (about 240 KB to 131 KB for the lore-short still).
    // If ffmpeg is missing or fails, the browser's file is kept.
    const raw = out + '.raw.png';
    writeFileSync(raw, png);
    const packed = await run('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-i', raw, '-compression_level', '100', '-pred', 'mixed', out]).catch(() => null);
    if (packed && packed.code === 0 && existsSync(out)) rmSync(raw, { force: true });
    else renameSync(raw, out);
    return { out, tMs, width: session.info.width, height: session.info.height, bytes: statSync(out).size };
  } finally {
    await session.close();
  }
}
