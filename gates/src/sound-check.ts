/**
 * `gates sound <film.json>`: the voice gates over a film spec in one language, the bed measured under each voice clip, and
 * (given the mixed master) the master's loudness. The gates are pure (`gates/voice.ts`, `gates/loudness.ts`); this file reads
 * the spec, finds its files next to it and measures them.
 */
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { audioTimeline, gainAt, parseFilmSpec, type AudioClip, type FilmSpec } from '@masia-media-lab/spec';
import { measureAudio, measureLoudness } from './ffmpeg.ts';
import { gateLoudness } from './gates/loudness.ts';
import { gateVoiceFit, gateVoiceMissing, gateVoiceOverBed, gateVoiceOverlap, gateVoiceStale, voiceLines, type VoiceOverBed } from './gates/voice.ts';
import { detectMinS } from './gates/silence.ts';
import { DEFAULTS, type Thresholds } from './thresholds.ts';
import type { GateResult } from './types.ts';

export const SOUND_GATE_IDS = ['voice-missing', 'voice-stale', 'voice-fit', 'voice-overlap', 'voice-over-bed', 'loudness'] as const;

export class SpecError extends Error {}

export interface SoundCheckOptions {
  /** Default: the film's first language. */
  readonly lang?: string;
  /** The mixed master of that language (mp4 or wav): its loudness is judged. Left out: the loudness gate is skipped. */
  readonly master?: string;
  readonly targetLufs?: number;
  readonly maxTruePeakDb?: number;
  /** False: judge from the spec alone (no file is read, no ffmpeg); voice-over-bed is skipped. Default true. */
  readonly levels?: boolean;
  readonly thresholds?: Thresholds;
  readonly progress?: (line: string) => void;
}

export async function readFilm(file: string): Promise<FilmSpec> {
  let raw: unknown;
  try {
    raw = JSON.parse(await readFile(file, 'utf8'));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw error;
    throw new SpecError(`${file} is not JSON: ${(error as Error).message}`);
  }
  const parsed = parseFilmSpec(raw);
  if (!parsed.ok) throw new SpecError(`${file} is not a valid film: ${parsed.problems.filter((p) => p.severity === 'error').slice(0, 3).map((p) => `${p.path}: ${p.message}`).join('; ')}`);
  return parsed.spec;
}

const isUrl = (src: string): boolean => /^[a-z][a-z0-9+.-]*:/i.test(src);

/** The loudest the clip's envelope gets over [fromMs, toMs] (its ends and every point between them). */
function loudestGain(clip: AudioClip, fromMs: number, toMs: number): number {
  const env = clip.envelope;
  if (!env || env.length === 0) return 1;
  const at = [fromMs, toMs, ...env.filter((p) => p.tMs > fromMs && p.tMs < toMs).map((p) => p.tMs)];
  return Math.max(...at.map((t) => gainAt(env, t)));
}

/** The voice and the bed under it, per voice clip, as the mix plays them; null when the film has no bed. */
export async function voiceOverBed(spec: FilmSpec, lang: string, specFile: string, say: (line: string) => void = () => undefined): Promise<VoiceOverBed[] | null> {
  const tl = audioTimeline(spec, lang);
  const bed = tl.tracks.find((t) => t.kind === 'bed')!.clips[0];
  if (!bed) return null;
  const fileOf = (src: string): string => (isUrl(src) ? src : resolve(dirname(specFile), src));
  const bedFile = fileOf(bed.src);
  const bedThere = isUrl(bed.src) || existsSync(bedFile);
  const takeLoudness = new Map<string, number>();
  const out: VoiceOverBed[] = [];
  for (const clip of tl.tracks.find((t) => t.kind === 'voice')!.clips) {
    const file = fileOf(clip.src);
    // a take of the whole scene is named by its scene, and measured over the stretch of its file the film plays
    const base = { sentenceId: clip.sentenceId ?? `scene ${clip.sceneId}`, startMs: clip.startMs };
    if (!isUrl(clip.src) && !existsSync(file)) {
      out.push({ ...base, voiceLufs: Number.NaN, bedLufs: null, why: `"${clip.src}" is not on disk` });
      continue;
    }
    const part = clip.scope === 'scene' ? `${file}#${clip.offsetMs}+${clip.endMs - clip.startMs}` : file;
    if (!takeLoudness.has(part)) {
      say(`measuring the take of ${base.sentenceId}`);
      const lufs = clip.scope === 'scene' ? await measureLoudness(file, clip.offsetMs / 1000, (clip.offsetMs + clip.endMs - clip.startMs) / 1000) : await measureLoudness(file);
      takeLoudness.set(part, lufs.integrated);
    }
    const voiceLufs = takeLoudness.get(part)! + clip.gainDb;
    const fromMs = Math.max(clip.startMs, bed.startMs);
    const toMs = Math.min(clip.endMs, bed.endMs);
    if (toMs <= fromMs) {
      out.push({ ...base, voiceLufs, bedLufs: null });
      continue;
    }
    if (!bedThere) {
      out.push({ ...base, voiceLufs, bedLufs: Number.NaN, why: `the bed "${bed.src}" is not on disk` });
      continue;
    }
    say(`measuring the bed under ${base.sentenceId}`);
    const srcFrom = bed.offsetMs + (fromMs - bed.startMs) * bed.rate;
    const srcTo = bed.offsetMs + (toMs - bed.startMs) * bed.rate;
    const raw = (await measureLoudness(bedFile, srcFrom / 1000, srcTo / 1000)).integrated;
    out.push({ ...base, voiceLufs, bedLufs: raw + bed.gainDb + 20 * Math.log10(loudestGain(bed, fromMs, toMs)) });
  }
  return out;
}

/** Judges a film's sound in one language. Pure of the console: the caller prints. */
export async function checkSound(specFile: string, opts: SoundCheckOptions = {}): Promise<{ readonly results: GateResult[]; readonly facts: Record<string, string | number> }> {
  const th = opts.thresholds ?? DEFAULTS;
  const say = opts.progress ?? (() => undefined);
  const spec = await readFilm(specFile);
  const lang = opts.lang ?? spec.languages[0]!;
  if (!spec.languages.includes(lang)) throw new SpecError(`the film is in ${spec.languages.join(', ')}, not "${lang}"`);
  const lines = voiceLines(spec, lang);

  const results: GateResult[] = [gateVoiceMissing(lines, lang), gateVoiceStale(lines, lang), gateVoiceFit(lines, lang), gateVoiceOverlap(spec, lang)];
  if (opts.levels === false) results.push({ id: 'voice-over-bed', status: 'SKIP', measured: 'levels were not measured (--no-levels)', rule: 'n/a', detail: [], data: {} });
  else results.push(gateVoiceOverBed(await voiceOverBed(spec, lang, specFile, say), th));

  if (opts.master) {
    say('measuring the master (EBU R128)');
    const a = await measureAudio(opts.master, th.silenceDb, detectMinS(th), null);
    results.push(gateLoudness(a.loudness, { targetLufs: opts.targetLufs, truePeakMaxDb: opts.maxTruePeakDb }, th));
  } else {
    results.push({ id: 'loudness', status: 'SKIP', measured: 'no master given (--master)', rule: 'n/a', detail: [], data: {} });
  }

  const voiced = lines.filter((l) => l.take).length;
  return { results, facts: { film: spec.title, lang, sentences: lines.length, voiced, bed: spec.bed ? spec.bed.src : 'none' } };
}
