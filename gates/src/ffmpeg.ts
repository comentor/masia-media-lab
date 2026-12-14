/**
 * The measuring layer: the only code that runs ffmpeg or ffprobe. Each function runs one tool, hands its text to a
 * parser in `parse.ts` and returns plain numbers; no gate calls it, the CLI does.
 *
 * Binaries come from `FFMPEG` / `FFPROBE` or the PATH.
 */
import { spawn } from 'node:child_process';
import { parseEbur128, parseProbe, parseProgressDuration, parseSilencedetect, SignalstatsParser } from './parse.ts';
import type { Loudness, MediaInfo, SilenceInterval, VideoSeries } from './types.ts';

export const FFMPEG = process.env.FFMPEG || 'ffmpeg';
export const FFPROBE = process.env.FFPROBE || 'ffprobe';

export class ToolError extends Error {}

interface Run {
  readonly stdout: Buffer;
  readonly stderr: string;
  readonly code: number;
}

/** Runs a tool to the end. `onStdout` sees each chunk as it arrives instead of it being kept (for large outputs). */
function run(bin: string, args: readonly string[], onStdout?: (chunk: Buffer) => void): Promise<Run> {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, [...args], { stdio: ['ignore', 'pipe', 'pipe'] });
    const out: Buffer[] = [];
    let err = '';
    child.stdout.on('data', (d: Buffer) => (onStdout ? onStdout(d) : out.push(d)));
    child.stderr.on('data', (d: Buffer) => {
      err += d.toString('utf8');
      if (err.length > 4_000_000) err = err.slice(-2_000_000);
    });
    child.on('error', (e: NodeJS.ErrnoException) =>
      reject(new ToolError(e.code === 'ENOENT' ? `${bin} not found: install ffmpeg (it ships ffprobe) or set ${bin === FFPROBE ? 'FFPROBE' : 'FFMPEG'} to its path` : e.message)),
    );
    child.on('close', (code) => resolve({ stdout: Buffer.concat(out), stderr: err, code: code ?? -1 }));
  });
}

function failed(what: string, r: Run): ToolError {
  const tail = r.stderr.trim().split('\n').slice(-4).join(' | ');
  return new ToolError(`${what} failed (exit ${r.code}): ${tail}`);
}

/** Container and stream facts; `-count_packets` reads the index of the video stream (fast, no decoding). */
export async function probe(file: string): Promise<MediaInfo> {
  const r = await run(FFPROBE, ['-v', 'error', '-count_packets', '-show_format', '-show_streams', '-of', 'json', file]);
  if (r.code !== 0) throw failed(`ffprobe ${file}`, r);
  return parseProbe(r.stdout.toString('utf8'));
}

/**
 * Decodes the picture once and returns the per-frame luma series (signalstats). `height` > 0 scales the picture down
 * first for speed; it changes the absolute numbers (a smaller picture averages detail away), so it is off by default.
 */
export async function measureVideo(file: string, opts: { readonly height?: number } = {}): Promise<VideoSeries> {
  const parser = new SignalstatsParser();
  const scale = opts.height && opts.height > 0 ? `scale=-2:${opts.height}:flags=area,` : '';
  const r = await run(
    FFMPEG,
    ['-hide_banner', '-v', 'error', '-nostats', '-i', file, '-map', '0:v:0', '-an', '-vf', `${scale}signalstats,metadata=print:file=-`, '-f', 'null', '-'],
    (chunk) => parser.push(chunk.toString('utf8')),
  );
  if (r.code !== 0) throw failed(`decoding ${file}`, r);
  const series = parser.finish();
  if (series.t.length === 0) throw new ToolError(`${file}: no video frames were decoded`);
  return series;
}

export interface AudioMeasure {
  readonly loudness: Loudness;
  readonly silence: SilenceInterval[];
  /** How long the sound is: `audioDurationS` when the file said, else what the pass decoded; null only if neither is known. */
  readonly durationS: number | null;
}

/**
 * One audio-only pass: EBU R128 summary and the quiet stretches below `silenceDb`. `audioDurationS` is what the file says its
 * sound lasts (null when it says nothing): a silence that runs to the end is closed there, or at the length the pass decoded.
 */
export async function measureAudio(file: string, silenceDb: number, silenceMinS: number, audioDurationS: number | null): Promise<AudioMeasure> {
  const filter = `silencedetect=noise=${silenceDb}dB:d=${silenceMinS},ebur128=peak=true:framelog=quiet`;
  const r = await run(FFMPEG, ['-hide_banner', '-nostats', '-progress', 'pipe:1', '-i', file, '-map', '0:a:0', '-vn', '-af', filter, '-f', 'null', '-']);
  if (r.code !== 0) throw failed(`measuring the sound of ${file}`, r);
  const durationS = audioDurationS ?? parseProgressDuration(r.stdout.toString('utf8'));
  return { loudness: parseEbur128(r.stderr), silence: parseSilencedetect(r.stderr, durationS ?? 0), durationS };
}

/** EBU R128 of a file's sound, or of the stretch [fromS, toS] of it (seconds). Integrated loudness needs 0.4 s of sound or more. */
export async function measureLoudness(file: string, fromS?: number, toS?: number): Promise<Loudness> {
  const span = fromS === undefined ? [] : ['-ss', fromS.toFixed(3), ...(toS === undefined ? [] : ['-to', toS.toFixed(3)])];
  const r = await run(FFMPEG, ['-hide_banner', '-nostats', ...span, '-i', file, '-map', '0:a:0', '-vn', '-af', 'ebur128=peak=true:framelog=quiet', '-f', 'null', '-']);
  if (r.code !== 0) throw failed(`measuring the loudness of ${file}`, r);
  return parseEbur128(r.stderr);
}

export interface Picture {
  readonly width: number;
  readonly height: number;
  /** Packed RGB24. */
  readonly rgb: Uint8Array;
}

/** One decoded frame as RGB24: the first frame, or the last one (the final second is decoded, the last frame kept). */
export async function grabFrame(file: string, width: number, height: number, which: 'first' | 'last'): Promise<Picture> {
  const size = width * height * 3;
  const common = ['-hide_banner', '-v', 'error', '-nostats'];
  const sink = ['-map', '0:v:0', '-an', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'];
  const args = which === 'first' ? [...common, '-i', file, '-frames:v', '1', ...sink] : [...common, '-sseof', '-1', '-i', file, ...sink];
  const r = await run(FFMPEG, args);
  if (r.code !== 0) throw failed(`grabbing a frame of ${file}`, r);
  if (r.stdout.length < size) throw new ToolError(`${file}: no frame came out (${r.stdout.length} of ${size} bytes)`);
  const at = which === 'last' ? r.stdout.length - size : 0;
  return { width, height, rgb: new Uint8Array(r.stdout.buffer, r.stdout.byteOffset + at, size) };
}

/**
 * The two frames either side of a cut inside one file: frame `n - 1` and frame `n` of a constant frame rate picture.
 * The input is seeked to just before frame `n - 1` (decoded accurately from the keyframe before it), so a cut deep in
 * a long film costs one GOP, not the film.
 */
export async function grabPairAt(file: string, width: number, height: number, fps: number, n: number): Promise<{ readonly before: Picture; readonly after: Picture }> {
  const size = width * height * 3;
  const from = Math.max(0, (n - 1 - 0.25) / fps);
  const r = await run(FFMPEG, ['-hide_banner', '-v', 'error', '-nostats', '-ss', from.toFixed(6), '-i', file, '-map', '0:v:0', '-an', '-frames:v', '2', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']);
  if (r.code !== 0) throw failed(`grabbing the frames around ${n} of ${file}`, r);
  if (r.stdout.length < 2 * size) throw new ToolError(`${file}: frame ${n} is not in the file`);
  const base = r.stdout.byteOffset;
  return {
    before: { width, height, rgb: new Uint8Array(r.stdout.buffer, base, size) },
    after: { width, height, rgb: new Uint8Array(r.stdout.buffer, base + size, size) },
  };
}

/**
 * Every frame of a film as 8-bit grey, in order, at the film's own size: for the shape gate, which compares luminance edges and
 * so has no use for colour. The caller says the size it expects; a film of another size is its caller's mismatch to report.
 * `limit` stops the decoding after that many frames, so a film far longer than the caller can use is not all held in memory.
 */
export async function grabLumaFrames(file: string, width: number, height: number, limit?: number): Promise<Uint8Array[]> {
  const size = width * height;
  const cap = limit !== undefined ? ['-frames:v', String(limit)] : [];
  const r = await run(FFMPEG, ['-hide_banner', '-v', 'error', '-nostats', '-i', file, '-map', '0:v:0', '-an', ...cap, '-f', 'rawvideo', '-pix_fmt', 'gray', '-']);
  if (r.code !== 0) throw failed(`decoding ${file}`, r);
  const frames: Uint8Array[] = [];
  for (let at = 0; at + size <= r.stdout.length; at += size) frames.push(new Uint8Array(r.stdout.buffer, r.stdout.byteOffset + at, size));
  return frames;
}
