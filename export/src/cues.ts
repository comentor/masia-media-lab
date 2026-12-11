import { sceneSpans, totalDurationMs, type FilmSpec } from '@masia-media-lab/spec';
import { wordTimings, type TimedWord } from '@masia-media-lab/player/engine';

export const CUES_FORMAT = 'mml-cues/1';

export interface CueWord {
  text: string;
  startMs: number;
  endMs: number;
}

export interface Cue {
  id: string;
  sceneId: string;
  /** Film time, ms, counted from the first frame of the mp4 the sidecar sits beside. */
  startMs: number;
  endMs: number;
  /** The sentence in every language the spec has it in. */
  text: Record<string, string>;
  /** Estimated word spans by language (karaoke). */
  words: Record<string, CueWord[]>;
}

export interface CueSidecar {
  format: typeof CUES_FORMAT;
  title: string;
  fps: number;
  size: { w: number; h: number };
  durationMs: number;
  languages: string[];
  /** Word timing is a character-weight estimate, not forced alignment of the narration. */
  timing: 'estimated';
  scenes: { id: string; title: string; startMs: number; endMs: number }[];
  cues: Cue[];
}

export interface CueRange {
  fromMs: number;
  toMs: number;
}

const shift = (w: TimedWord, by: number): CueWord => ({ text: w.text, startMs: w.startMs + by, endMs: w.endMs + by });

/**
 * The cue sidecar of a film: what the player draws as captions, as data. Captions are never burned into the mp4; a
 * consumer reads this file (subtitles, karaoke, search) and the picture stays clean. For an excerpt, times are counted
 * from the excerpt's first frame and cues that fall outside it are dropped. A cue that straddles an edge keeps its
 * true times, so the first one may start below 0 and the last may end past the file's length.
 */
export function buildCues(spec: FilmSpec, range?: CueRange): CueSidecar {
  const total = totalDurationMs(spec);
  const from = range?.fromMs ?? 0;
  const to = range?.toMs ?? total;
  const spans = sceneSpans(spec);
  const cues: Cue[] = [];
  const scenes: CueSidecar['scenes'] = [];
  for (const span of spans) {
    const scene = spec.scenes[span.index]!;
    if (span.pauseEndMs > from && span.startMs < to) {
      scenes.push({ id: scene.id, title: scene.title, startMs: Math.max(span.startMs, from) - from, endMs: Math.min(span.pauseEndMs, to) - from });
    }
    for (const s of scene.sentences) {
      const startMs = span.startMs + s.startMs;
      const endMs = span.startMs + s.endMs;
      if (endMs <= from || startMs >= to) continue;
      const words: Record<string, CueWord[]> = {};
      for (const [lang, text] of Object.entries(s.text)) words[lang] = wordTimings(text, startMs, endMs).map((w) => shift(w, -from));
      cues.push({ id: s.id, sceneId: scene.id, startMs: startMs - from, endMs: endMs - from, text: { ...s.text }, words });
    }
  }
  return {
    format: CUES_FORMAT,
    title: spec.title,
    fps: spec.fps,
    size: { w: spec.size.w, h: spec.size.h },
    durationMs: Math.min(to, total) - from,
    languages: [...spec.languages],
    timing: 'estimated',
    scenes,
    cues,
  };
}
