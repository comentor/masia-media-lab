/**
 * The film's sound, mixed: every clip of `audioTimeline` (voice takes, effects, the video layers' own sound, the bed) cut, sped,
 * gained, enveloped and placed by ffmpeg into one stereo track for a language. The plan is pure: the same spec, language and
 * excerpt give the same inputs and the same filter graph, string for string, so a mix can be checked without running it.
 *
 * Per clip:  atrim (from its source offset) -> atempo (a retimed video) -> atrim (to its film length) -> volume (its gain)
 *            -> volume with a gain envelope (the bed's fades and its duck under the voice: a straight-line envelope evaluated on
 *            ~5 ms frames, so the duck is the same numbers every run; no compressor listens to the voice) -> adelay (its film time)
 * Then:      amix (no normalising: a clip plays at the gain it was given) -> apad / atrim to the excerpt's length.
 *
 * A clip whose file is not on disk is left out with a warning and the rest plays (that clip is silent). A video file without a
 * sound stream and a muted layer are left out without one.
 */
import { existsSync, mkdirSync, renameSync, rmSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { DEFAULTS, measureAudio, type Loudness } from '@masia-media-lab/gates';
import { audioTimeline, timelineClips, type AudioClip, type AudioTimeline, type FilmSpec, type GainPoint } from '@masia-media-lab/spec';
import { run, runOrThrow } from './ffmpeg.ts';
import { loadSpecFile } from './render.ts';

export const MIX_RATE = 48_000;
/** Samples per frame while an envelope is evaluated (about 5 ms at 48 kHz). */
const ENVELOPE_FRAME = 256;

export interface MixSource {
  /** The clip's src resolved to a file, or null when it is not on disk. */
  file: string | null;
  /** False for a file with no sound stream (a video without audio). Default true. */
  hasAudio?: boolean;
}

export interface MixPlan {
  lang: string;
  fromMs: number;
  toMs: number;
  /** The input files in `-i` order (one per clip that plays; a file used twice is given twice). */
  inputs: string[];
  /** The clip each input plays. */
  clips: string[];
  /** The filter graph; its output is labelled [mix]. Null when no clip plays (the excerpt is silent). */
  filter: string | null;
  warnings: string[];
}

const sec = (ms: number): string => (ms / 1000).toFixed(3);
const num = (v: number): string => (Math.round(v * 1e6) / 1e6).toString();

/** atempo takes 0.5..2 in every ffmpeg version: a larger change is a chain of steps inside that range. */
export function atempoChain(rate: number): string[] {
  if (!(rate > 0) || !Number.isFinite(rate)) throw new Error(`a playback rate is over 0, got ${rate}`);
  if (Math.abs(rate - 1) < 1e-9) return [];
  const steps: string[] = [];
  let left = rate;
  while (left > 2) {
    steps.push('atempo=2');
    left /= 2;
  }
  while (left < 0.5) {
    steps.push('atempo=0.5');
    left /= 0.5;
  }
  steps.push(`atempo=${num(left)}`);
  return steps;
}

/**
 * A gain envelope as an ffmpeg expression of `t` (seconds since the clip's chain started): straight lines between the points,
 * the first and last value held outside them. `shiftMs` is the film time the chain's t = 0 stands for.
 */
export function envelopeExpr(points: readonly GainPoint[], shiftMs: number): string {
  if (points.length === 0) return '1';
  const p = points.map((x) => ({ t: (x.tMs - shiftMs) / 1000, g: x.gain }));
  let expr = num(p[p.length - 1]!.g);
  for (let i = p.length - 1; i >= 1; i -= 1) {
    const a = p[i - 1]!;
    const b = p[i]!;
    const seg = b.t === a.t ? num(b.g) : `${num(a.g)}+(${num(b.g - a.g)})*(t-${num(a.t)})/${num(b.t - a.t)}`;
    expr = `if(lt(t,${num(b.t)}),${seg},${expr})`;
  }
  return `if(lt(t,${num(p[0]!.t)}),${num(p[0]!.g)},${expr})`;
}

/** The filter chain of one clip, for an excerpt that starts at film time `fromMs`; null when none of it falls in the excerpt. */
export function clipChain(clip: AudioClip, fromMs: number, toMs: number): string | null {
  const startMs = Math.max(clip.startMs, fromMs);
  const endMs = Math.min(clip.endMs, toMs);
  if (endMs <= startMs) return null;
  const skippedMs = startMs - clip.startMs;
  const parts = [`aresample=${MIX_RATE}`, 'aformat=sample_fmts=fltp:channel_layouts=stereo'];
  const srcStart = clip.offsetMs + skippedMs * clip.rate;
  if (srcStart > 0) parts.push(`atrim=start=${sec(srcStart)}`, 'asetpts=PTS-STARTPTS');
  parts.push(...atempoChain(clip.rate));
  parts.push(`atrim=end=${sec(endMs - startMs)}`, 'asetpts=PTS-STARTPTS');
  if (clip.gainDb !== 0) parts.push(`volume=${num(clip.gainDb)}dB`);
  if (clip.envelope && clip.envelope.length > 0) parts.push(`asetnsamples=n=${ENVELOPE_FRAME}:p=0`, `volume='${envelopeExpr(clip.envelope, startMs)}':eval=frame`);
  const delay = startMs - fromMs;
  if (delay > 0) parts.push(`adelay=delays=${delay}:all=1`);
  return parts.join(',');
}

/**
 * The mix of a timeline over the excerpt `[fromMs, toMs)` of film time. `source` resolves a clip's src (the caller knows where the
 * film file is and whether a file has a sound stream); it is asked once per clip.
 */
export function mixPlan(tl: AudioTimeline, source: (clip: AudioClip) => MixSource, range: { fromMs?: number; toMs?: number } = {}): MixPlan {
  const fromMs = Math.max(0, range.fromMs ?? 0);
  const toMs = Math.min(tl.durationMs, range.toMs ?? tl.durationMs);
  const inputs: string[] = [];
  const clips: string[] = [];
  const chains: string[] = [];
  const warnings: string[] = [];
  for (const clip of timelineClips(tl)) {
    if (clip.muted) continue;
    const chain = clipChain(clip, fromMs, toMs);
    if (chain === null) continue;
    const src = source(clip);
    if (src.file === null) {
      warnings.push(`${clip.id}: "${clip.src}" is not on disk; that clip is silent`);
      continue;
    }
    if (src.hasAudio === false) continue;
    chains.push(`[${inputs.length}:a]${chain}[c${inputs.length}]`);
    inputs.push(src.file);
    clips.push(clip.id);
  }
  if (inputs.length === 0) return { lang: tl.lang, fromMs, toMs, inputs, clips, filter: null, warnings };
  const labels = inputs.map((_, i) => `[c${i}]`).join('');
  const tail = `apad=whole_dur=${sec(toMs - fromMs)},atrim=end=${sec(toMs - fromMs)},aformat=sample_fmts=fltp:sample_rates=${MIX_RATE}:channel_layouts=stereo`;
  const mix = inputs.length === 1 ? `${labels}anull,${tail}[mix]` : `${labels}amix=inputs=${inputs.length}:normalize=0:duration=longest:dropout_transition=0,${tail}[mix]`;
  return { lang: tl.lang, fromMs, toMs, inputs, clips, filter: [...chains, mix].join(';'), warnings };
}

/** The plan of a spec in a language: `audioTimeline` and `mixPlan` in one call. */
export const specMixPlan = (spec: FilmSpec, lang: string, source: (clip: AudioClip) => MixSource, range?: { fromMs?: number; toMs?: number }): MixPlan =>
  mixPlan(audioTimeline(spec, lang), source, range);

/** The ffmpeg arguments that render a plan to a 48 kHz stereo WAV (24-bit), bit-exact. */
export function mixArgs(plan: MixPlan, out: string): string[] {
  if (plan.filter === null) {
    return ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', `anullsrc=r=${MIX_RATE}:cl=stereo`, '-t', sec(plan.toMs - plan.fromMs), '-c:a', 'pcm_s24le', '-fflags', '+bitexact', '-flags:a', '+bitexact', '-map_metadata', '-1', '-f', 'wav', out];
  }
  return [
    '-hide_banner', '-loglevel', 'error', '-y',
    ...plan.inputs.flatMap((f) => ['-i', f]),
    '-filter_complex', plan.filter, '-map', '[mix]',
    '-c:a', 'pcm_s24le', '-fflags', '+bitexact', '-flags:a', '+bitexact', '-map_metadata', '-1',
    '-f', 'wav', out,
  ];
}

// -- running it ----------------------------------------------------------------------------------------------------------

export interface RenderMixOptions {
  specFile: string;
  /** Default: the film's first language. */
  lang?: string;
  fromMs?: number;
  toMs?: number;
  /** The WAV to write. */
  out: string;
  /**
   * Bring the mix to this integrated loudness (LUFS), measured with the gates' own meter: one static gain, and when that gain
   * would take the peaks past the gates' true-peak ceiling (-1 dBTP), a lookahead limiter holds them 1 dB under it.
   */
  loudness?: number;
}

export interface RenderMixResult {
  out: string;
  plan: MixPlan;
  /** Clips left silent, a loudness the peaks did not allow. */
  warnings: string[];
  /** Set when the mix was brought to a loudness: what it measured, the gain it got, whether a limiter held its peaks, what it measures now. */
  loudness?: { before: Loudness; gainDb: number; limited: boolean; after: Loudness };
}

/** Resolve a clip's src next to the film file; a video's sound stream is looked up once per file. */
async function sourcesOf(spec: FilmSpec, lang: string, specFile: string): Promise<Map<string, MixSource>> {
  const out = new Map<string, MixSource>();
  for (const clip of timelineClips(audioTimeline(spec, lang))) {
    if (out.has(clip.src)) continue;
    const file = /^[a-z][a-z0-9+.-]*:/i.test(clip.src) ? clip.src : resolve(dirname(specFile), clip.src);
    if (!/^[a-z][a-z0-9+.-]*:/i.test(clip.src) && !existsSync(file)) {
      out.set(clip.src, { file: null });
      continue;
    }
    out.set(clip.src, { file, hasAudio: clip.track === 'footage' ? await hasSound(file) : true });
  }
  return out;
}

async function hasSound(file: string): Promise<boolean> {
  const r = await run('ffprobe', ['-v', 'error', '-select_streams', 'a', '-show_entries', 'stream=index', '-of', 'csv=p=0', file]);
  return r.code === 0 && r.stdout.trim() !== '';
}

const round2 = (v: number): number => Math.round(v * 100) / 100;

/**
 * A static gain, and (given a ceiling in dBFS) a lookahead limiter that holds the sample peaks there: 5 ms attack, 50 ms release,
 * no auto level, its delay compensated so the sound stays on the picture's time. Deterministic, like the rest of the mix.
 */
async function levelTo(input: string, out: string, gainDb: number, limitDb: number | null): Promise<void> {
  const limiter = limitDb === null ? '' : `,alimiter=limit=${num(10 ** (limitDb / 20))}:attack=5:release=50:level=0:latency=1`;
  await runOrThrow('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-i', input, '-af', `aformat=sample_fmts=fltp,volume=${gainDb}dB${limiter}`, '-c:a', 'pcm_s24le', '-fflags', '+bitexact', '-flags:a', '+bitexact', '-map_metadata', '-1', '-f', 'wav', out]);
}

/** Mix a film's sound in one language to a WAV (and, if asked, bring it to a loudness). */
export async function renderMix(opts: RenderMixOptions): Promise<RenderMixResult> {
  const { spec } = loadSpecFile(opts.specFile);
  const lang = opts.lang ?? spec.languages[0]!;
  if (!spec.languages.includes(lang)) throw new Error(`the film is in ${spec.languages.join(', ')}, not "${lang}"`);
  const sources = await sourcesOf(spec, lang, opts.specFile);
  const plan = specMixPlan(spec, lang, (clip) => sources.get(clip.src)!, { ...(opts.fromMs !== undefined ? { fromMs: opts.fromMs } : {}), ...(opts.toMs !== undefined ? { toMs: opts.toMs } : {}) });
  const warnings = [...plan.warnings];
  const out = resolve(opts.out);
  mkdirSync(dirname(out), { recursive: true });
  if (opts.loudness === undefined || plan.filter === null) {
    await runOrThrow('ffmpeg', mixArgs(plan, out));
    return { out, plan, warnings };
  }
  const raw = `${out}.raw.wav`;
  await runOrThrow('ffmpeg', mixArgs(plan, raw));
  try {
    const before = (await measureAudio(raw, DEFAULTS.silenceDb, DEFAULTS.silenceMinS, null)).loudness;
    if (!Number.isFinite(before.integrated)) {
      renameSync(raw, out);
      warnings.push('the mix is silent: nothing to bring to a loudness');
      return { out, plan, warnings };
    }
    const target = opts.loudness;
    const ceiling = DEFAULTS.truePeakMaxDb;
    let gainDb = round2(target - before.integrated);
    // the gain alone, if the peaks allow it (0.2 dB kept for the meter); else the gain and a limiter 1 dB under the ceiling
    const limited = before.truePeak + gainDb > ceiling - 0.2;
    await levelTo(raw, out, gainDb, limited ? ceiling - 1 : null);
    let after = (await measureAudio(out, DEFAULTS.silenceDb, DEFAULTS.silenceMinS, null)).loudness;
    if (limited && after.integrated < target - 0.3) {
      // the limiter took some loudness with the peaks: once more, with that much more gain
      gainDb = round2(gainDb + target - after.integrated);
      await levelTo(raw, out, gainDb, ceiling - 1);
      after = (await measureAudio(out, DEFAULTS.silenceDb, DEFAULTS.silenceMinS, null)).loudness;
    }
    if (Math.abs(after.integrated - target) > 0.5) warnings.push(`the mix reaches ${after.integrated.toFixed(1)} LUFS, not ${target}`);
    if (after.truePeak > ceiling) warnings.push(`the mix peaks at ${after.truePeak.toFixed(1)} dBTP, over the ${ceiling} dBTP ceiling`);
    return { out, plan, warnings, loudness: { before, gainDb, limited, after } };
  } finally {
    rmSync(raw, { force: true });
  }
}
