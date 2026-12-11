import type { Lang, Scene, Sentence } from '../types.ts';

/** The sentence being spoken at scene-local time `localMs`, if any. */
export function activeSentence(scene: Pick<Scene, 'sentences'>, localMs: number): Sentence | null {
  return scene.sentences.find((s) => localMs >= s.startMs && localMs < s.endMs) ?? null;
}

/** A sentence's text in `lang`, else the first language it has. */
export function sentenceText(s: Pick<Sentence, 'text'>, lang: Lang): string {
  return s.text[lang] ?? Object.values(s.text)[0] ?? '';
}

export interface TimedWord {
  text: string;
  startMs: number;
  endMs: number;
}

/**
 * Word timings for karaoke, ESTIMATED from the sentence span: each word gets a share of the time proportional to its
 * length (+1 for the space), and a word that ends in a stop (, . ; : ! ?) holds half a word-length longer. This is a
 * stand-in for forced alignment of the narration; the sidecar marks the timing as estimated.
 */
export function wordTimings(text: string, startMs: number, endMs: number): TimedWord[] {
  const words = text.split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const weights = words.map((w) => w.length + 1 + (/[,.;:!?\u2026]$/.test(w) ? 0.5 * w.length : 0));
  const total = weights.reduce((a, b) => a + b, 0);
  const span = endMs - startMs;
  const out: TimedWord[] = [];
  let acc = 0;
  words.forEach((w, i) => {
    const s = startMs + Math.round((acc / total) * span);
    acc += weights[i]!;
    const e = i === words.length - 1 ? endMs : startMs + Math.round((acc / total) * span);
    out.push({ text: w, startMs: s, endMs: e });
  });
  return out;
}

/** Index of the word lit at `localMs` (the last word whose start has passed), -1 before the first. */
export function litWord(words: readonly TimedWord[], localMs: number): number {
  let idx = -1;
  for (let i = 0; i < words.length; i += 1) if (localMs >= words[i]!.startMs) idx = i;
  return idx;
}
