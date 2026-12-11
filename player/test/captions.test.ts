import { describe, expect, it } from 'vitest';
import { activeSentence, litWord, sentenceText, wordTimings, wrapLines } from '../src/engine.ts';

describe('captions', () => {
  it('splits a sentence span over its words, in order, covering the span exactly', () => {
    const w = wordTimings('Everything here is drawn by code.', 1000, 3000);
    expect(w.map((x) => x.text)).toEqual(['Everything', 'here', 'is', 'drawn', 'by', 'code.']);
    expect(w[0]!.startMs).toBe(1000);
    expect(w[w.length - 1]!.endMs).toBe(3000);
    w.forEach((x, i) => {
      expect(x.endMs).toBeGreaterThan(x.startMs);
      if (i > 0) expect(x.startMs).toBe(w[i - 1]!.endMs);
    });
    expect(w[0]!.endMs - w[0]!.startMs).toBeGreaterThan(w[2]!.endMs - w[2]!.startMs); // a long word takes longer
  });

  it('finds the lit word and the active sentence', () => {
    const w = wordTimings('one two three', 0, 900);
    expect(litWord(w, -5)).toBe(-1);
    expect(litWord(w, 0)).toBe(0);
    expect(litWord(w, 899)).toBe(2);
    const scene = { sentences: [{ id: 'a', text: { en: 'hi' }, startMs: 100, endMs: 200 }] };
    expect(activeSentence(scene, 150)?.id).toBe('a');
    expect(activeSentence(scene, 200)).toBeNull();
    expect(sentenceText(scene.sentences[0]!, 'de')).toBe('hi'); // falls back to the language it has
  });

  it('handles empty text', () => {
    expect(wordTimings('   ', 0, 100)).toEqual([]);
  });

  it('wraps greedily to a width', () => {
    const m = (t: string) => t.length;
    expect(wrapLines('aaa bbb ccc ddd', 7, m)).toEqual(['aaa bbb', 'ccc ddd']);
    expect(wrapLines('supercalifragilistic x', 5, m)).toEqual(['supercalifragilistic', 'x']);
    expect(wrapLines('', 5, m)).toEqual([]);
  });
});
