import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseFilmSpec, sceneSpans, totalDurationMs, type FilmSpec } from '@masia-media-lab/spec';
import { buildCues } from '../src/cues.ts';

const lorePath = resolve(import.meta.dirname, '../../spec/examples/lore-short.json');
const lore = (): FilmSpec => {
  const r = parseFilmSpec(JSON.parse(readFileSync(lorePath, 'utf8')));
  if (!r.ok) throw new Error('lore-short does not parse');
  return r.spec;
};

describe('cue sidecar', () => {
  const spec = lore();
  const side = buildCues(spec);

  it('describes the film', () => {
    expect(side.format).toBe('mml-cues/1');
    expect(side.fps).toBe(spec.fps);
    expect(side.durationMs).toBe(totalDurationMs(spec));
    expect(side.timing).toBe('estimated');
    expect(side.scenes.map((s) => s.id)).toEqual(sceneSpans(spec).map((s) => s.sceneId));
  });

  it('has one cue per sentence, in film time', () => {
    const sentences = spec.scenes.filter((s) => !s.parked).flatMap((s) => s.sentences);
    expect(side.cues.length).toBe(sentences.length);
    const spans = new Map(sceneSpans(spec).map((s) => [s.sceneId, s.startMs]));
    for (const cue of side.cues) {
      const src = sentences.find((s) => s.id === cue.id)!;
      expect(cue.startMs).toBe(spans.get(cue.sceneId)! + src.startMs);
      expect(cue.endMs).toBe(spans.get(cue.sceneId)! + src.endMs);
    }
  });

  it('times the words inside the cue, in order, covering it end to end', () => {
    for (const cue of side.cues) {
      for (const [lang, words] of Object.entries(cue.words)) {
        expect(words.length).toBe(cue.text[lang]!.split(/\s+/).filter(Boolean).length);
        expect(words[0]!.startMs).toBe(cue.startMs);
        expect(words[words.length - 1]!.endMs).toBe(cue.endMs);
        for (let i = 1; i < words.length; i += 1) expect(words[i]!.startMs).toBe(words[i - 1]!.endMs);
      }
    }
  });

  it('is plain JSON', () => {
    expect(JSON.parse(JSON.stringify(side))).toEqual(side);
  });

  it('counts an excerpt from its first frame and drops cues outside it', () => {
    const first = side.cues[0]!;
    const ex = buildCues(spec, { fromMs: first.startMs - 100, toMs: first.endMs + 100 });
    expect(ex.cues.map((c) => c.id)).toEqual([first.id]);
    expect(ex.cues[0]!.startMs).toBe(100);
    expect(ex.durationMs).toBe(first.endMs - first.startMs + 200);
    expect(ex.scenes[0]!.startMs).toBe(0);
  });
});
