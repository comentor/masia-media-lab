/**
 * Waveform peaks: the min and max of each slice of a sound file (100 a second by default), as whole numbers -127..127, in a small
 * JSON a timeline draws without decoding the file. Keyed by the file's SHA-256: the same bytes never get measured twice, and a
 * file that changed under its name gets new peaks.
 */
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { decodeWav, type Pcm } from './wav.ts';

export const PEAKS_FORMAT = 'mml-peaks/1';

export interface Peaks {
  format: typeof PEAKS_FORMAT;
  /** SHA-256 of the file the peaks are of. */
  sha256: string;
  durMs: number;
  /** Slices a second. */
  perSecond: number;
  /** Per slice, the lowest and highest sample, scaled to -127..127. */
  min: number[];
  max: number[];
}

export const sha256Of = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

/** The peaks of samples already in memory. */
export function peaksOf(pcm: Pcm, sha256: string, perSecond = 100): Peaks {
  if (!(perSecond > 0 && perSecond <= 1_000 && Number.isInteger(perSecond))) throw new Error(`perSecond is a whole number 1..1000, got ${perSecond}`);
  const { rate, samples } = pcm;
  const slices = Math.ceil((samples.length * perSecond) / rate);
  const min: number[] = [];
  const max: number[] = [];
  for (let k = 0; k < slices; k += 1) {
    const from = Math.floor((k * rate) / perSecond);
    const to = Math.min(samples.length, Math.floor(((k + 1) * rate) / perSecond));
    let lo = 0;
    let hi = 0;
    for (let i = from; i < to; i += 1) {
      const s = samples[i]!;
      if (s < lo) lo = s;
      if (s > hi) hi = s;
    }
    min.push(Math.max(-127, Math.round(lo * 127)));
    max.push(Math.min(127, Math.round(hi * 127)));
  }
  return { format: PEAKS_FORMAT, sha256, durMs: Math.round((samples.length * 1000) / rate), perSecond, min, max };
}

/** Any sound file as mono samples: a WAV is read here, anything else is decoded by ffmpeg (`FFMPEG`, or on the PATH). */
export async function readSound(file: string, bytes?: Uint8Array): Promise<Pcm> {
  const data = bytes ?? new Uint8Array(await readFile(file));
  if (data.length >= 12 && String.fromCharCode(...data.subarray(0, 4)) === 'RIFF' && String.fromCharCode(...data.subarray(8, 12)) === 'WAVE') {
    try {
      return decodeWav(data);
    } catch {
      // a WAV this reader does not know (a compressed one): let ffmpeg decode it
    }
  }
  return decodeWav(await ffmpegWav(file));
}

function ffmpegWav(file: string): Promise<Uint8Array> {
  const bin = process.env['FFMPEG'] || 'ffmpeg';
  return new Promise((resolve, reject) => {
    const child = spawn(bin, ['-hide_banner', '-v', 'error', '-i', file, '-map', '0:a:0', '-ac', '1', '-c:a', 'pcm_s16le', '-f', 'wav', '-'], { stdio: ['ignore', 'pipe', 'pipe'] });
    const out: Buffer[] = [];
    let err = '';
    child.stdout.on('data', (d: Buffer) => out.push(d));
    child.stderr.on('data', (d: Buffer) => {
      err += d.toString('utf8');
    });
    child.on('error', (e: NodeJS.ErrnoException) => reject(new Error(e.code === 'ENOENT' ? `${bin} not found: install ffmpeg or set FFMPEG` : e.message)));
    child.on('close', (code) => (code === 0 ? resolve(new Uint8Array(Buffer.concat(out))) : reject(new Error(`ffmpeg could not decode ${file}: ${err.trim().split('\n').slice(-2).join(' | ')}`))));
  });
}

export const defaultPeaksCache = (): string => join(process.env['XDG_CACHE_HOME'] || join(homedir(), '.cache'), 'mml-peaks');

export interface FilePeaks {
  peaks: Peaks;
  /** Where the peaks JSON is kept. */
  path: string;
  /** True when they came from the cache, not from the file. */
  cached: boolean;
}

/** The peaks of a file, from `<cacheDir>/<sha256>-<perSecond>.json` when they were measured before. */
export async function filePeaks(file: string, opts: { cacheDir?: string; perSecond?: number } = {}): Promise<FilePeaks> {
  const perSecond = opts.perSecond ?? 100;
  const cacheDir = opts.cacheDir ?? defaultPeaksCache();
  const bytes = new Uint8Array(await readFile(file));
  const sha256 = sha256Of(bytes);
  const path = join(cacheDir, `${sha256}-${perSecond}.json`);
  try {
    const peaks = JSON.parse(await readFile(path, 'utf8')) as Peaks;
    if (peaks.format === PEAKS_FORMAT && peaks.sha256 === sha256 && peaks.perSecond === perSecond) return { peaks, path, cached: true };
  } catch {
    // not measured yet, or a broken file: measure again
  }
  const peaks = peaksOf(await readSound(file, bytes), sha256, perSecond);
  await mkdir(cacheDir, { recursive: true });
  const tmp = `${path}.${process.pid}.tmp`;
  await writeFile(tmp, `${JSON.stringify(peaks)}\n`);
  await rename(tmp, path);
  return { peaks, path, cached: false };
}
