/**
 * The film's sound in film time: `audioTimeline(spec, lang)` lays every voice take, sound effect, video layer's own sound and the
 * bed out as clips on four tracks, in absolute film ms. It is the ONE place sound gets its time: the export mixes it, the
 * preview plays it, the studio draws it, the gates judge it. Nobody else turns a sentence or an effect into a film time.
 *
 *   voice    the picked take of every sentence in `lang` (no pick: the last take), from the sentence's start for the take's length;
 *            a scene with a take of its own in `lang` (one file for the whole scene) plays that one instead, as one clip with
 *            its sentence marks, and its sentences' takes in `lang` stay silent
 *   sfx      every effect of the scene, at its `startMs` or at its engine event (`anchor`)
 *   footage  every video layer's own sound for as long as the layer plays its source; a retimed layer gives one clip per segment
 *   bed      the music bed from 0 to the end of the film, with its fades and the duck under the voiced sentences as one gain envelope
 *
 * Pure: the spec in, data out. Nothing here reads a file: a clip names its `src` as the spec does (relative to the film file, or
 * a URL) and the caller resolves it.
 */
import { sha256Hex } from './hash.ts';
import { layerEvents } from './engines.ts';
import { sceneSpans, totalDurationMs } from './timeline.ts';
import type { Artifact, Bed, FilmSpec, Scene, SceneTake, Sentence, VoiceTake } from './schema.ts';

export const AUDIO_TIMELINE_FORMAT = 'mml-audio/1';
export const AUDIO_TRACKS = ['voice', 'sfx', 'footage', 'bed'] as const;
export type AudioTrackKind = (typeof AUDIO_TRACKS)[number];

/** The bed's duck when `bed.duck` is set without one of its numbers (bedSet fills them in from here). */
export const DUCK_DEFAULTS = { depthDb: 9, attackMs: 200, releaseMs: 500 } as const;

/** One point of a gain envelope: at film time `tMs` the clip plays at `gain` times its level (linear amplitude, 0..1). */
export interface GainPoint {
  tMs: number;
  gain: number;
}

/** Where one sentence sits inside a scene take's clip, film ms. */
export interface ClipMark {
  startMs: number;
  endMs: number;
  sentenceId?: string;
  text?: string;
}

export interface AudioClip {
  /**
   * Stable id: `voice:<scene>:<sentence>:<lang>:<take>`, a scene take `voice:<scene>:<lang>:<take>`, `sfx:<scene>:<sfx>`,
   * `footage:<scene>:<layer>[:<segment>]`, `bed`.
   */
  id: string;
  track: AudioTrackKind;
  /** As the spec names it: relative to the film file, or a URL. */
  src: string;
  /** Film time the clip sounds from and until, ms. */
  startMs: number;
  endMs: number;
  /** Where in the source the clip starts, ms. */
  offsetMs: number;
  /** Source ms played per film ms (a retimed video plays its sound at its rate). */
  rate: number;
  /** Gain in the mix, dB. */
  gainDb: number;
  /** Gain over film time on top of `gainDb` (the bed's fades and duck); left out: flat. Between points the gain is linear. */
  envelope?: GainPoint[];
  sceneId?: string;
  sentenceId?: string;
  lang?: string;
  takeId?: string;
  sfxId?: string;
  layerId?: string;
  artifactId?: string;
  /** SHA-256 of the file as the spec records it (the take's, else its artifact's): a cache key for peaks. */
  sha256?: string;
  /** The waveform peaks of the file, as its artifact names them (relative to the film file, or a URL). */
  peaks?: string;
  /** A take of the whole scene (one file for all its sentences); `marks` say where each sentence is in it. */
  scope?: 'scene';
  marks?: ClipMark[];
  /** The take says words the sentence no longer has. */
  stale?: boolean;
  /** A video layer's sound that is switched off: shown, never played. */
  muted?: boolean;
  /** The length of the file is not recorded: `endMs` is where the scene's sound ends, not the effect's. */
  lengthUnknown?: boolean;
  /** An anchored effect whose event was not found: it plays at its `startMs`. */
  anchorMissed?: boolean;
}

export interface AudioTrack {
  kind: AudioTrackKind;
  clips: AudioClip[];
}

export interface AudioTimeline {
  format: typeof AUDIO_TIMELINE_FORMAT;
  lang: string;
  durationMs: number;
  /** Always the four tracks, in the order of AUDIO_TRACKS (an empty track is still there). */
  tracks: AudioTrack[];
  /** Windows of the voiced sentences the bed ducks under, film ms (merged where they come closer than the duck's attack plus release). */
  duckWindows: Array<{ startMs: number; endMs: number }>;
}

/** The hash a take keeps of the text it read. */
export const textHashOf = (text: string): string => sha256Hex(text);

export const dbToGain = (db: number): number => 10 ** (db / 20);

/** The take a sentence plays in `lang`: the picked one, else the last one. */
export function pickedTake(sentence: Pick<Sentence, 'voice'>, lang: string): VoiceTake | undefined {
  const v = sentence.voice?.[lang];
  if (!v || v.takes.length === 0) return undefined;
  return (v.pick !== undefined ? v.takes.find((t) => t.id === v.pick) : undefined) ?? v.takes[v.takes.length - 1];
}

/** True when the take read other words than the sentence has now in `lang`. */
export function takeStale(sentence: Pick<Sentence, 'text'>, lang: string, take: Pick<VoiceTake, 'made'>): boolean {
  return take.made.textHash !== textHashOf(sentence.text[lang] ?? '');
}

/** A scene's text in one language as a scene take reads it: its sentences' texts, one per line. */
export const sceneText = (scene: Pick<Scene, 'sentences'>, lang: string): string => scene.sentences.map((s) => s.text[lang] ?? '').join('\n');

/** The take a whole scene plays in `lang`: the picked one, else the last one; undefined when the scene has none in `lang`. */
export function pickedSceneTake(scene: Pick<Scene, 'voice'>, lang: string): SceneTake | undefined {
  const v = scene.voice?.[lang];
  if (!v || v.takes.length === 0) return undefined;
  return (v.pick !== undefined ? v.takes.find((t) => t.id === v.pick) : undefined) ?? v.takes[v.takes.length - 1];
}

/** True when the scene take read other words than the scene's sentences have now in `lang`. */
export function sceneTakeStale(scene: Pick<Scene, 'sentences'>, lang: string, take: Pick<SceneTake, 'made'>): boolean {
  return take.made.textHash !== textHashOf(sceneText(scene, lang));
}

/** Scene time a scene take's speech starts at: its `atMs`, else the start of the scene's first sentence (0 without one). */
export const sceneTakeAt = (scene: Pick<Scene, 'sentences'>, take: Pick<SceneTake, 'atMs'>): number => take.atMs ?? scene.sentences[0]?.startMs ?? 0;

/** The gain of an envelope at film time `tMs`: linear between points, the first and last value held outside them. */
export function gainAt(envelope: readonly GainPoint[] | undefined, tMs: number): number {
  if (!envelope || envelope.length === 0) return 1;
  if (tMs <= envelope[0]!.tMs) return envelope[0]!.gain;
  for (let i = 1; i < envelope.length; i += 1) {
    const b = envelope[i]!;
    if (tMs <= b.tMs) {
      const a = envelope[i - 1]!;
      return b.tMs === a.tMs ? b.gain : a.gain + ((b.gain - a.gain) * (tMs - a.tMs)) / (b.tMs - a.tMs);
    }
  }
  return envelope[envelope.length - 1]!.gain;
}

const round3 = (v: number): number => Math.round(v * 1000) / 1000;
const artifactOf = (scene: Scene, id: string): Artifact | undefined => (scene.artifacts ?? []).find((a) => a.id === id);
const fileOf = (take: { sha256?: string | undefined }, art: Artifact): Pick<AudioClip, 'sha256' | 'peaks'> => ({
  ...(take.sha256 ?? art.sha256 ? { sha256: (take.sha256 ?? art.sha256)! } : {}),
  ...(art.peaks ? { peaks: art.peaks } : {}),
});

export function audioTimeline(spec: FilmSpec, lang: string): AudioTimeline {
  const durationMs = totalDurationMs(spec);
  const voice: AudioClip[] = [];
  const sfx: AudioClip[] = [];
  const footage: AudioClip[] = [];
  const windows: Array<{ startMs: number; endMs: number }> = [];

  for (const span of sceneSpans(spec)) {
    const scene = spec.scenes[span.index]!;
    const at = span.startMs;

    // a scene with a take of its own in this language plays it, and nothing of its sentences' takes (the priority rule)
    const whole = pickedSceneTake(scene, lang);
    if (whole) {
      const art = artifactOf(scene, whole.artifact);
      if (art) {
        const startMs = at + sceneTakeAt(scene, whole);
        const film = (fileMs: number): number => startMs + fileMs - whole.speechStartMs;
        voice.push({
          id: `voice:${scene.id}:${lang}:${whole.id}`, track: 'voice', src: art.src,
          startMs, endMs: startMs + whole.durMs, offsetMs: whole.speechStartMs, rate: 1, gainDb: whole.gainDb ?? 0,
          sceneId: scene.id, lang, takeId: whole.id, artifactId: art.id, ...fileOf(whole, art), scope: 'scene',
          ...(whole.marks ? { marks: whole.marks.map((m) => ({ startMs: film(m.startMs), endMs: film(m.endMs), ...(m.sentence ? { sentenceId: m.sentence } : {}), ...(m.text !== undefined ? { text: m.text } : {}) })) } : {}),
          ...(sceneTakeStale(scene, lang, whole) ? { stale: true } : {}),
        });
        windows.push({ startMs, endMs: startMs + whole.durMs });
      }
    }

    for (const s of whole ? [] : scene.sentences) {
      const take = pickedTake(s, lang);
      if (take) {
        const art = artifactOf(scene, take.artifact);
        if (art) {
          voice.push({
            id: `voice:${scene.id}:${s.id}:${lang}:${take.id}`, track: 'voice', src: art.src,
            startMs: at + s.startMs, endMs: at + s.startMs + take.durMs, offsetMs: 0, rate: 1, gainDb: take.gainDb ?? 0,
            sceneId: scene.id, sentenceId: s.id, lang, takeId: take.id, artifactId: art.id, ...fileOf(take, art),
            ...(takeStale(s, lang, take) ? { stale: true } : {}),
          });
          // the bed ducks under the sentence's window, and longer if the take outlasts it; a sentence nobody voiced yet leaves it alone
          windows.push({ startMs: at + s.startMs, endMs: Math.max(at + s.endMs, at + s.startMs + take.durMs) });
        }
      }
    }

    for (const fx of scene.sfx ?? []) {
      const art = artifactOf(scene, fx.artifact);
      if (!art) continue;
      let local = fx.startMs;
      let missed = false;
      if (fx.anchor) {
        const layer = scene.layers.find((l) => l.id === fx.anchor!.layerId);
        const ev = layer ? layerEvents(layer)?.[fx.anchor.event] : undefined;
        if (layer && ev !== undefined) local = Math.max(0, layer.startMs + ev + (fx.anchor.offsetMs ?? 0));
        else missed = true;
      }
      const startMs = at + local;
      const endMs = fx.durMs !== undefined ? startMs + fx.durMs : Math.max(startMs + 1, span.pauseEndMs);
      sfx.push({
        id: `sfx:${scene.id}:${fx.id}`, track: 'sfx', src: art.src, startMs, endMs, offsetMs: 0, rate: 1, gainDb: fx.gainDb,
        sceneId: scene.id, sfxId: fx.id, artifactId: art.id, ...fileOf({}, art),
        ...(fx.durMs === undefined ? { lengthUnknown: true } : {}), ...(missed ? { anchorMissed: true } : {}),
      });
    }

    for (const l of scene.layers) {
      if (l.kind !== 'video' || !l.src || l.parked) continue;
      const base = {
        track: 'footage' as const, src: l.src, gainDb: l.audio?.gainDb ?? 0, sceneId: scene.id, layerId: l.id,
        ...(l.audio?.muted ? { muted: true } : {}),
      };
      const video = l.video ?? { rate: 1 };
      if (!video.segments || video.segments.length === 0) {
        footage.push({ ...base, id: `footage:${scene.id}:${l.id}`, startMs: at + l.startMs, endMs: at + l.endMs, offsetMs: video.inMs ?? 0, rate: video.rate });
        continue;
      }
      let t = l.startMs;
      video.segments.forEach((seg, i) => {
        if (t >= l.endMs) return;
        const len = (seg.toMs - seg.fromMs) / seg.rate;
        const end = Math.min(l.endMs, t + len);
        footage.push({ ...base, id: `footage:${scene.id}:${l.id}:${i}`, startMs: Math.round(at + t), endMs: Math.round(at + end), offsetMs: seg.fromMs, rate: seg.rate });
        t += len;
      });
    }
  }

  const duckWindows = mergeWindows(windows, spec.bed?.duck);
  const bed: AudioClip[] = spec.bed && durationMs > 0 ? [bedClip(spec.bed, durationMs, duckWindows)] : [];
  const byStart = (a: AudioClip, b: AudioClip): number => a.startMs - b.startMs || a.id.localeCompare(b.id);
  return {
    format: AUDIO_TIMELINE_FORMAT,
    lang,
    durationMs,
    tracks: [
      { kind: 'voice', clips: voice.sort(byStart) },
      { kind: 'sfx', clips: sfx.sort(byStart) },
      { kind: 'footage', clips: footage.sort(byStart) },
      { kind: 'bed', clips: bed },
    ],
    duckWindows,
  };
}

/** Sentence windows in film order, merged where the gap between two is shorter than the duck's attack plus release (no pumping). */
function mergeWindows(windows: Array<{ startMs: number; endMs: number }>, duck: Bed['duck']): Array<{ startMs: number; endMs: number }> {
  const gap = duck ? duck.attackMs + duck.releaseMs : 0;
  const sorted = [...windows].sort((a, b) => a.startMs - b.startMs);
  const out: Array<{ startMs: number; endMs: number }> = [];
  for (const w of sorted) {
    const last = out[out.length - 1];
    if (last && w.startMs - last.endMs <= gap) last.endMs = Math.max(last.endMs, w.endMs);
    else out.push({ ...w });
  }
  return out;
}

function bedClip(bed: Bed, durationMs: number, windows: Array<{ startMs: number; endMs: number }>): AudioClip {
  const fade: GainPoint[] = [];
  if (bed.fadeInMs > 0) fade.push({ tMs: 0, gain: 0 }, { tMs: Math.min(bed.fadeInMs, durationMs), gain: 1 });
  if (bed.fadeOutMs > 0) fade.push({ tMs: Math.max(0, durationMs - bed.fadeOutMs), gain: 1 }, { tMs: durationMs, gain: 0 });
  const duck: GainPoint[] = [];
  if (bed.duck && bed.duck.depthDb > 0) {
    const low = dbToGain(-bed.duck.depthDb);
    for (const w of windows) {
      duck.push({ tMs: w.startMs - bed.duck.attackMs, gain: 1 }, { tMs: w.startMs, gain: low }, { tMs: w.endMs, gain: low }, { tMs: w.endMs + bed.duck.releaseMs, gain: 1 });
    }
  }
  const envelope = product(sortedPoints(fade), sortedPoints(duck), durationMs);
  return {
    id: 'bed', track: 'bed', src: bed.src, startMs: 0, endMs: durationMs, offsetMs: 0, rate: 1, gainDb: bed.gainDb,
    ...(bed.sha256 ? { sha256: bed.sha256 } : {}),
    ...(bed.peaks ? { peaks: bed.peaks } : {}),
    ...(envelope.length > 0 ? { envelope } : {}),
  };
}

const sortedPoints = (points: GainPoint[]): GainPoint[] => [...points].sort((a, b) => a.tMs - b.tMs);

/**
 * The product of two envelopes, as points at every time either one has a point (clipped to the film). Exact at those times; between
 * them a fade times a duck ramp is drawn as a straight line, which is all a player or a mixer reads.
 */
function product(a: GainPoint[], b: GainPoint[], durationMs: number): GainPoint[] {
  if (a.length === 0 && b.length === 0) return [];
  const times = [...new Set([...a, ...b].map((p) => Math.min(durationMs, Math.max(0, p.tMs))))].sort((x, y) => x - y);
  const out: GainPoint[] = [];
  for (const t of times) {
    const g = round3((a.length ? gainAt(a, t) : 1) * (b.length ? gainAt(b, t) : 1));
    const prev = out[out.length - 1];
    const before = out[out.length - 2];
    // a point on the straight line between its neighbours says nothing new
    if (prev && before && prev.gain === g && before.gain === g) prev.tMs = t;
    else out.push({ tMs: t, gain: g });
  }
  return out;
}

/** Every clip of the timeline, track by track (voice, sfx, footage, bed). */
export const timelineClips = (tl: AudioTimeline): AudioClip[] => tl.tracks.flatMap((t) => t.clips);
