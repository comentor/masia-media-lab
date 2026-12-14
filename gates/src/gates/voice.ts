/**
 * The voice gates: a film's spoken track, judged from the spec before (and after) anything is mixed. Pure: a spec and a
 * language in, GateResults out; the one gate that needs levels (voice over the bed) takes them measured by the caller.
 *
 *   voice-missing   a sentence of a played scene has no picked take in the language: the film would be silent there
 *   voice-stale     the picked take says words the sentence no longer has (its text changed after it was voiced)
 *   voice-fit       the picked take is longer than its sentence's window: the words run on after the caption is gone (a take
 *                   of the whole scene: it runs past the scene and its pause)
 *   voice-overlap   two voice clips sound at the same film time (a take that runs into the next sentence, or across a crossfade)
 *   voice-over-bed  under a voice clip the bed is not far enough below it: the words compete with the music
 *
 * A film with nothing to say (no sentence in a played scene) skips the gates rather than passing them. A scene with a take of its
 * own in the language (one file for all its sentences) voices every sentence of it with that take; it is judged once per scene.
 */
import { audioTimeline, pickedSceneTake, pickedTake, sceneSpans, sceneTakeAt, sceneTakeStale, takeStale, type FilmSpec } from '@masia-media-lab/spec';
import { DEFAULTS, type Thresholds } from '../thresholds.ts';
import { level, round } from '../stats.ts';
import type { GateResult } from '../types.ts';

/** One sentence of a played scene in film time, with the take it plays (if any). */
export interface VoiceLine {
  readonly sceneId: string;
  readonly sentenceId: string;
  /** The sentence's text in the language; '' when it has none. */
  readonly text: string;
  /** The sentence's window in film ms. */
  readonly startMs: number;
  readonly endMs: number;
  /**
   * The take that voices it. `scope: 'scene'`: the scene's own take, the same for each sentence of the scene; `overMs` is how far
   * a take runs past where it must end (its sentence's window, or for a scene take the scene and its pause), 0 when it fits.
   */
  readonly take: { readonly id: string; readonly durMs: number; readonly stale: boolean; readonly scope?: 'scene'; readonly overMs: number } | null;
}

export function voiceLines(spec: FilmSpec, lang: string): VoiceLine[] {
  const lines: VoiceLine[] = [];
  for (const span of sceneSpans(spec)) {
    const scene = spec.scenes[span.index]!;
    const whole = pickedSceneTake(scene, lang);
    const wholeTake = whole
      ? { id: whole.id, durMs: whole.durMs, stale: sceneTakeStale(scene, lang, whole), scope: 'scene' as const, overMs: Math.max(0, span.startMs + sceneTakeAt(scene, whole) + whole.durMs - span.pauseEndMs) }
      : null;
    for (const s of scene.sentences) {
      const take = whole ? undefined : pickedTake(s, lang);
      lines.push({
        sceneId: scene.id, sentenceId: s.id, text: s.text[lang] ?? '', startMs: span.startMs + s.startMs, endMs: span.startMs + s.endMs,
        take: wholeTake ?? (take ? { id: take.id, durMs: take.durMs, stale: takeStale(s, lang, take), overMs: Math.max(0, take.durMs - (s.endMs - s.startMs)) } : null),
      });
    }
  }
  return lines;
}

const at = (ms: number): string => `${(ms / 1000).toFixed(3)} s`;
const where = (l: VoiceLine): string => (l.take?.scope === 'scene' ? `scene ${l.sceneId}` : `${l.sentenceId} at ${at(l.startMs)}`);
/** The voiced lines, a scene take once (on its scene's first line). */
const takesOf = (lines: readonly VoiceLine[]): VoiceLine[] => {
  const seen = new Set<string>();
  return lines.filter((l) => {
    if (!l.take) return false;
    if (l.take.scope !== 'scene') return true;
    if (seen.has(l.sceneId)) return false;
    seen.add(l.sceneId);
    return true;
  });
};
const quiet = (id: string, rule: string, lang: string): GateResult => ({ id, status: 'SKIP', measured: `no sentence to voice in ${lang}`, rule, detail: [], data: {} });

export function gateVoiceMissing(lines: readonly VoiceLine[], lang: string): GateResult {
  const rule = `every sentence of a played scene has a picked take in ${lang}`;
  if (lines.length === 0) return quiet('voice-missing', rule, lang);
  const bad = lines.filter((l) => !l.take);
  return {
    id: 'voice-missing', status: bad.length === 0 ? 'PASS' : 'FAIL', rule,
    measured: `${lines.length - bad.length} of ${lines.length} sentences voiced in ${lang}`,
    detail: bad.map((l) => `${where(l)}: ${l.text ? 'no take' : `no text and no take in ${lang}`}`),
    data: { sentences: lines.length, missing: bad.map((l) => l.sentenceId) },
  };
}

export function gateVoiceStale(lines: readonly VoiceLine[], lang: string): GateResult {
  const rule = 'every picked take was voiced from the text its sentence (or its scene) has now';
  const voiced = takesOf(lines);
  if (voiced.length === 0) return quiet('voice-stale', rule, lang);
  const bad = voiced.filter((l) => l.take!.stale);
  return {
    id: 'voice-stale', status: bad.length === 0 ? 'PASS' : 'FAIL', rule,
    measured: `${bad.length} of ${voiced.length} picked takes stale`,
    detail: bad.map((l) => (l.take!.scope === 'scene' ? `${where(l)}: scene take ${l.take!.id} says other words than the scene's sentences have now` : `${where(l)}: take ${l.take!.id} says other words than "${l.text}"`)),
    data: { stale: bad.map((l) => l.sentenceId) },
  };
}

export function gateVoiceFit(lines: readonly VoiceLine[], lang: string): GateResult {
  const rule = 'every picked take ends inside its sentence window (a scene take: inside its scene and the pause after it)';
  const voiced = takesOf(lines);
  if (voiced.length === 0) return quiet('voice-fit', rule, lang);
  const bad = voiced.filter((l) => l.take!.overMs > 0);
  const worst = Math.max(0, ...voiced.map((l) => l.take!.overMs));
  const key = (l: VoiceLine): string => (l.take!.scope === 'scene' ? l.sceneId : l.sentenceId);
  return {
    id: 'voice-fit', status: bad.length === 0 ? 'PASS' : 'FAIL', rule,
    measured: bad.length === 0 ? `${voiced.length} takes fit their windows` : `${bad.length} of ${voiced.length} takes run past their window, by up to ${worst} ms`,
    detail: bad.map((l) => (l.take!.scope === 'scene' ? `${where(l)}: scene take ${l.take!.id} runs ${l.take!.overMs} ms past the scene and its pause` : `${where(l)}: take ${l.take!.id} is ${l.take!.durMs} ms, the window ${l.endMs - l.startMs} ms (${l.take!.overMs} ms over)`)),
    data: { overMs: Object.fromEntries(bad.map((l) => [key(l), l.take!.overMs])) },
  };
}

/** Two voice clips overlap when one starts before another has ended (film time; touching is not overlapping). */
export function gateVoiceOverlap(spec: FilmSpec, lang: string): GateResult {
  const rule = 'no two voice clips sound at the same time';
  const clips = audioTimeline(spec, lang).tracks.find((t) => t.kind === 'voice')!.clips;
  if (clips.length === 0) return quiet('voice-overlap', rule, lang);
  const detail: string[] = [];
  const pairs: Array<[string, string, number]> = [];
  for (let i = 0; i < clips.length; i += 1) {
    for (let j = i + 1; j < clips.length && clips[j]!.startMs < clips[i]!.endMs; j += 1) {
      const a = clips[i]!;
      const b = clips[j]!;
      const ms = Math.min(a.endMs, b.endMs) - b.startMs;
      const name = (c: typeof a): string => c.sentenceId ?? `scene ${c.sceneId}`;
      pairs.push([name(a), name(b), ms]);
      detail.push(`${name(a)} and ${name(b)} overlap for ${ms} ms from ${at(b.startMs)}`);
    }
  }
  return {
    id: 'voice-overlap', status: pairs.length === 0 ? 'PASS' : 'FAIL', rule,
    measured: pairs.length === 0 ? `${clips.length} voice clips, none overlapping` : `${pairs.length} overlapping pair(s) of ${clips.length} voice clips`,
    detail, data: { overlaps: pairs.map(([a, b, ms]) => ({ a, b, ms })) },
  };
}

/** The levels under one voice clip, measured by the caller (LUFS, with the clips' gains and the bed's envelope applied). */
export interface VoiceOverBed {
  readonly sentenceId: string;
  readonly startMs: number;
  /** The take's integrated loudness plus its gain in the mix. NaN: it could not be measured. */
  readonly voiceLufs: number;
  /** The bed's integrated loudness over the clip's stretch plus its gain and the loudest its envelope gets there; null: no bed sounds under it. */
  readonly bedLufs: number | null;
  /** Why a level is NaN (a file that is not on disk). */
  readonly why?: string;
}

export function gateVoiceOverBed(readings: readonly VoiceOverBed[] | null, th: Thresholds = DEFAULTS): GateResult {
  const rule = `under every voice clip the bed is at least ${th.voiceOverBedLu} LU below the voice (bed quieter than ${th.silentLufs} LUFS counts as none)`;
  if (readings === null) return { id: 'voice-over-bed', status: 'SKIP', measured: 'the film has no bed', rule, detail: [], data: {} };
  if (readings.length === 0) return { id: 'voice-over-bed', status: 'SKIP', measured: 'no voice clip to hold the bed under', rule, detail: [], data: {} };
  const detail: string[] = [];
  let worst = Number.POSITIVE_INFINITY;
  let failed = 0;
  for (const r of readings) {
    if (!Number.isFinite(r.voiceLufs) || (r.bedLufs !== null && Number.isNaN(r.bedLufs))) {
      failed += 1;
      detail.push(`${r.sentenceId} at ${at(r.startMs)}: could not be measured${r.why ? `: ${r.why}` : ''} (voice ${level(r.voiceLufs)}, bed ${r.bedLufs === null ? 'none' : level(r.bedLufs)} LUFS)`);
      continue;
    }
    if (r.bedLufs === null || r.bedLufs < th.silentLufs) continue;
    const gap = r.voiceLufs - r.bedLufs;
    worst = Math.min(worst, gap);
    if (gap < th.voiceOverBedLu - 1e-9) {
      failed += 1;
      detail.push(`${r.sentenceId} at ${at(r.startMs)}: voice ${level(r.voiceLufs)} LUFS, bed ${level(r.bedLufs)} LUFS, ${level(gap)} LU apart`);
    }
  }
  return {
    id: 'voice-over-bed', status: failed === 0 ? 'PASS' : 'FAIL', rule,
    measured: Number.isFinite(worst) ? `the bed is at least ${level(worst)} LU under the voice (${readings.length} clips)` : `no bed under the ${readings.length} voice clips`,
    detail,
    data: { closestLu: Number.isFinite(worst) ? round(worst, 2) : null, clips: readings.map((r) => ({ sentence: r.sentenceId, voiceLufs: round(r.voiceLufs, 2), bedLufs: r.bedLufs === null ? null : round(r.bedLufs, 2) })) },
  };
}
