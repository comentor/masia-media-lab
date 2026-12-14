/**
 * The sound lanes of the timeline, worked out from the film's one sound timeline (`audioTimeline`, spec/src/sound.ts): each track's
 * clips inside the selected scene, the bed's gain over it, the waveform columns of a clip, and the monitor (a level, mute and solo
 * per track) the preview plays through. The monitor is how the page listens, kept in the browser: it never changes the film, and
 * the export mixes the film as the spec says.
 */
import { AUDIO_TRACKS, gainAt, type AudioClip, type AudioTimeline, type AudioTrackKind, type ClipMark, type GainPoint, type Scene } from '@masia-media-lab/spec';
import { langName } from './model';

export interface TrackMonitor {
  /** Added to every clip of the track, dB. The browser plays no louder than the file, so above 0 it only lifts a clip mixed lower. */
  db: number;
  mute: boolean;
  solo: boolean;
}
export type Monitor = Record<AudioTrackKind, TrackMonitor>;

export const MONITOR_KEY = 'mml-editor-monitor';
export const MONITOR_DB = { min: -60, max: 6 } as const;

/** The lanes' names, what an empty one says, and the tool that fills it (a model's or the page's; shown only as a hint). */
export const TRACK_LANES: Record<AudioTrackKind, { label: string; title: string; empty: string; tool: string }> = {
  voice: { label: 'Voice', title: 'Voice takes', empty: 'No voice take in this scene yet — ask for one in the prompt', tool: 'studio_voice_take_add' },
  sfx: { label: 'SFX', title: 'Sound effects', empty: 'No effects yet — add one from the prompt', tool: 'studio_sfx_add' },
  footage: { label: 'Footage', title: 'Footage sound: the sound of the video layers', empty: 'No video layer in this scene — its sound would play here', tool: 'studio_layer_add' },
  bed: { label: 'Bed', title: 'The music bed under the whole film, ducked under the voice', empty: 'No music bed yet — set one from the prompt', tool: 'studio_bed_set' },
};

/** The languages a scene has a voice take in, its own or its sentences', sorted. */
export function sceneTakeLangs(scene: Scene): string[] {
  const langs = new Set<string>();
  for (const [lang, v] of Object.entries(scene.voice ?? {})) if (v.takes.length > 0) langs.add(lang);
  for (const s of scene.sentences) for (const [lang, v] of Object.entries(s.voice ?? {})) if (v.takes.length > 0) langs.add(lang);
  return [...langs].sort();
}

const listed = (names: string[]): string => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`);

/**
 * What an empty lane says, in words, and the tool that fills it as a hint. A voice lane in a language the scene has no take in
 * says so, and names the languages that are voiced: the lane stays, empty, rather than looking like a scene without a voice.
 */
export function emptyLane(kind: AudioTrackKind, lang: string, takeLangs: string[]): { text: string; hint: string } {
  const lane = TRACK_LANES[kind];
  const hint = `Filled by the ${lane.tool} tool`;
  if (kind === 'voice' && takeLangs.length > 0 && !takeLangs.includes(lang)) {
    return { text: `No ${langName(lang)} take in this scene — only ${listed(takeLangs.map(langName))} ${takeLangs.length > 1 ? 'are' : 'is'} voiced`, hint };
  }
  return { text: lane.empty, hint };
}

export function monitorDefault(): Monitor {
  return { voice: { db: 0, mute: false, solo: false }, sfx: { db: 0, mute: false, solo: false }, footage: { db: 0, mute: false, solo: false }, bed: { db: 0, mute: false, solo: false } };
}

const clampDb = (db: number): number => Math.max(MONITOR_DB.min, Math.min(MONITOR_DB.max, Math.round(db * 10) / 10));

/** The monitor as the browser kept it; anything it cannot read is the default. */
export function parseMonitor(raw: string | null | undefined): Monitor {
  const out = monitorDefault();
  if (!raw) return out;
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return out;
  }
  if (!data || typeof data !== 'object') return out;
  for (const kind of AUDIO_TRACKS) {
    const t = (data as Record<string, unknown>)[kind];
    if (!t || typeof t !== 'object') continue;
    const { db, mute, solo } = t as Record<string, unknown>;
    out[kind] = { db: typeof db === 'number' && Number.isFinite(db) ? clampDb(db) : 0, mute: mute === true, solo: solo === true };
  }
  return out;
}

/** One track's monitor changed: the level is kept within MONITOR_DB. */
export function setTrack(mon: Monitor, kind: AudioTrackKind, change: Partial<TrackMonitor>): Monitor {
  const next = { ...mon[kind], ...change };
  return { ...mon, [kind]: { ...next, db: clampDb(next.db) } };
}

/** Whether a track sounds: while any track is soloed only the soloed ones do; otherwise every track that is not muted. */
export function audible(mon: Monitor, kind: AudioTrackKind): boolean {
  return AUDIO_TRACKS.some((k) => mon[k].solo) ? mon[kind].solo : !mon[kind].mute;
}

/** The timeline the preview plays: silent tracks lose their clips, a track's level is added to its clips' gain. */
export function monitorTimeline(tl: AudioTimeline, mon: Monitor): AudioTimeline {
  return {
    ...tl,
    tracks: tl.tracks.map((t) => {
      if (!audible(mon, t.kind)) return { ...t, clips: [] };
      const db = mon[t.kind].db;
      return db === 0 ? t : { ...t, clips: t.clips.map((c) => ({ ...c, gainDb: c.gainDb + db })) };
    }),
  };
}

/** A clip as one scene's lane draws it: the part inside the scene, in scene time. */
export interface LaneClip {
  clip: AudioClip;
  /** Scene ms the drawn part starts and ends at. */
  fromMs: number;
  toMs: number;
  /** Where in the file the drawn part starts and ends, ms. */
  fileFromMs: number;
  fileToMs: number;
  /** The clip starts before the scene, or goes on after its end. */
  cutStart: boolean;
  cutEnd: boolean;
  /** A scene take's sentences, scene ms. */
  marks: ClipMark[];
}

/** The clips of one track that sound in a scene (film ms `sceneStartMs`, `durMs` long): the scene's own, and the bed over it. */
export function laneClips(clips: readonly AudioClip[], sceneId: string, sceneStartMs: number, durMs: number): LaneClip[] {
  const end = sceneStartMs + durMs;
  return clips
    .filter((c) => (c.sceneId === undefined || c.sceneId === sceneId) && c.endMs > sceneStartMs && c.startMs < end)
    .map((c) => {
      const from = Math.max(c.startMs, sceneStartMs);
      const to = Math.min(c.endMs, end);
      return {
        clip: c,
        fromMs: from - sceneStartMs,
        toMs: to - sceneStartMs,
        fileFromMs: c.offsetMs + (from - c.startMs) * c.rate,
        fileToMs: c.offsetMs + (to - c.startMs) * c.rate,
        cutStart: c.startMs < sceneStartMs,
        cutEnd: c.endMs > end,
        marks: (c.marks ?? []).map((m) => ({ ...m, startMs: m.startMs - sceneStartMs, endMs: m.endMs - sceneStartMs })),
      };
    });
}

/** An envelope over one scene: its value at the scene's edges and its points in between, scene ms (flat 1 without one). */
export function envelopeIn(envelope: readonly GainPoint[] | undefined, sceneStartMs: number, durMs: number): GainPoint[] {
  if (!envelope || envelope.length === 0) return [{ tMs: 0, gain: 1 }, { tMs: durMs, gain: 1 }];
  const out: GainPoint[] = [{ tMs: 0, gain: gainAt(envelope, sceneStartMs) }];
  for (const p of envelope) if (p.tMs > sceneStartMs && p.tMs < sceneStartMs + durMs) out.push({ tMs: p.tMs - sceneStartMs, gain: p.gain });
  out.push({ tMs: durMs, gain: gainAt(envelope, sceneStartMs + durMs) });
  return out;
}

export interface PeaksLike {
  perSecond: number;
  /** Per slice, the lowest and highest sample, -127..127. */
  min: readonly number[];
  max: readonly number[];
}

/** A waveform for a stretch of the file, `columns` wide: per column the lowest and highest value (-1..1) of the slices under it. */
export function waveColumns(p: PeaksLike, fromMs: number, toMs: number, columns: number): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  const span = toMs - fromMs;
  if (!(span > 0) || columns < 1) return out;
  const slice = (ms: number): number => Math.floor((ms / 1000) * p.perSecond);
  for (let i = 0; i < columns; i += 1) {
    const a = slice(fromMs + (span * i) / columns);
    const b = Math.max(a + 1, slice(fromMs + (span * (i + 1)) / columns));
    let lo = 0;
    let hi = 0;
    for (let k = Math.max(0, a); k < b && k < p.min.length; k += 1) {
      lo = Math.min(lo, p.min[k] ?? 0);
      hi = Math.max(hi, p.max[k] ?? 0);
    }
    out.push([lo / 127, hi / 127]);
  }
  return out;
}

/** What a clip's bar says. */
export function clipLabel(c: AudioClip): string {
  const flags = [c.stale ? 'stale' : '', c.muted ? 'muted' : '', c.anchorMissed ? 'anchor not found' : ''].filter(Boolean);
  let name: string;
  if (c.track === 'voice') name = c.scope === 'scene' ? `${c.lang ?? ''} take ${c.takeId ?? ''} · whole scene` : `${c.sentenceId ?? ''} · ${c.takeId ?? ''}`;
  else if (c.track === 'sfx') name = c.sfxId ?? c.id;
  else if (c.track === 'footage') name = c.layerId ?? c.id;
  else name = c.src.split(/[\\/]/).pop() ?? c.src;
  return [name.trim(), ...flags].join(' · ');
}

/** The sentence a click at scene ms `atMs` on a voice clip means: the mark under it in a scene take, else the clip's own sentence. */
export function sentenceAt(lc: LaneClip, atMs: number): string | undefined {
  if (lc.clip.sentenceId) return lc.clip.sentenceId;
  const hit = lc.marks.find((m) => atMs >= m.startMs && atMs < m.endMs) ?? [...lc.marks].reverse().find((m) => m.startMs <= atMs) ?? lc.marks[0];
  return hit?.sentenceId;
}
