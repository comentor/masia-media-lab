import { describe, expect, it } from 'vitest';
import { gateSidecar, readSidecar, type RungFact } from '../src/gates/sidecar.ts';

const word = (text: string, startMs: number, endMs: number) => ({ text, startMs, endMs });
const good = () => ({
  schema: 1,
  lang: 'en',
  durationMs: 10_000,
  pages: [
    { blockId: 'a', startMs: 0, pageMs: 4000, voiceMs: 3500, words: [word('one', 100, 500), word('two', 600, 900)] },
    { blockId: 'b', startMs: 4000, pageMs: 6000, voiceMs: 5000, words: [word('three', 0, 400)] },
  ],
});
const rung = (over: Partial<RungFact> = {}): RungFact => ({ name: 'film.mp4', width: 1920, height: 1080, fps: 60, frames: 600, durationS: 10, ...over });

describe('sidecar', () => {
  it('passes a clean sidecar', () => {
    const r = gateSidecar(good(), { master: rung(), ladder: [] });
    expect(r.status).toBe('PASS');
    expect(r.data.cues).toBe(3);
  });

  it('skips when none was given', () => {
    expect(gateSidecar(null, { master: rung(), ladder: [] }).status).toBe('SKIP');
  });

  it('fails a shape that does not parse', () => {
    expect(readSidecar({ schema: 2 })).toHaveProperty('problems');
    expect(gateSidecar('not JSON', { master: rung(), ladder: [] }).status).toBe('FAIL');
  });

  it('fails a cue that runs past its page', () => {
    const sc = good();
    sc.pages[0]!.words = [word('one', 100, 4200)];
    const r = gateSidecar(sc, { master: rung(), ladder: [] });
    expect(r.status).toBe('FAIL');
    expect(r.detail[0]).toContain('outside its page');
  });

  it('fails cues that overlap or are out of order', () => {
    const sc = good();
    sc.pages[0]!.words = [word('one', 100, 700), word('two', 600, 900)];
    expect(gateSidecar(sc, { master: rung(), ladder: [] }).detail.join(' ')).toContain('overlaps');
    sc.pages[0]!.words = [word('one', 600, 900), word('two', 100, 500)];
    expect(gateSidecar(sc, { master: rung(), ladder: [] }).detail.join(' ')).toContain('not sorted');
  });

  it('fails pages with a gap or an overlap between them', () => {
    const gap = good();
    gap.pages[1]!.startMs = 4500;
    expect(gateSidecar(gap, { master: rung(), ladder: [] }).detail.join(' ')).toContain('gap');
    const overlap = good();
    overlap.pages[1]!.startMs = 3500;
    expect(gateSidecar(overlap, { master: rung(), ladder: [] }).detail.join(' ')).toContain('overlap');
  });

  it('fails a sidecar that does not span the file', () => {
    const r = gateSidecar(good(), { master: rung({ durationS: 12 }), ladder: [] });
    expect(r.status).toBe('FAIL');
  });

  it('reports a voice longer than its page', () => {
    const sc = good();
    sc.pages[0]!.voiceMs = 4500;
    expect(gateSidecar(sc, { master: rung(), ladder: [] }).detail.join(' ')).toContain('voice runs');
  });

  it('notes tiny cues without failing', () => {
    const sc = good();
    sc.pages[0]!.words = [word('one', 100, 105)];
    const r = gateSidecar(sc, { master: rung(), ladder: [] });
    expect(r.status).toBe('PASS');
    expect(r.detail.join(' ')).toContain('under 20 ms');
  });

  describe('ladder', () => {
    const master = rung();
    it('passes renditions that decimate the master', () => {
      const ladder = [rung({ name: '720p', width: 1280, height: 720, fps: 60, frames: 600 }), rung({ name: '540p', width: 960, height: 540, fps: 30, frames: 300 })];
      expect(gateSidecar(good(), { master, ladder }).status).toBe('PASS');
    });
    it('fails a frame rate that is not a whole step of the master', () => {
      const r = gateSidecar(good(), { master, ladder: [rung({ name: '540p', width: 960, height: 540, fps: 25, frames: 250 })] });
      expect(r.status).toBe('FAIL');
      expect(r.detail.join(' ')).toContain('whole number');
    });
    it('fails a decimated count that is off', () => {
      const r = gateSidecar(good(), { master, ladder: [rung({ name: '540p', width: 960, height: 540, fps: 30, frames: 299 })] });
      expect(r.detail.join(' ')).toContain('would be 300');
    });
    it('fails a rendition of another length or another shape', () => {
      const length = gateSidecar(good(), { master, ladder: [rung({ name: '540p', width: 960, height: 540, fps: 30, frames: 300, durationS: 10.2 })] });
      expect(length.status).toBe('FAIL');
      const shape = gateSidecar(good(), { master, ladder: [rung({ name: '540p', width: 540, height: 540, fps: 30, frames: 300 })] });
      expect(shape.detail.join(' ')).toContain('picture shape');
    });
  });
});
