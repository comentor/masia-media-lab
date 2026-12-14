import { describe, expect, it } from 'vitest';
import { gateCadence, judgeSpans, ptsIrregularities } from '../src/gates/cadence.ts';
import { DEFAULTS } from '../src/thresholds.ts';
import { makeSeries, noise } from './series.ts';

const FPS = 30;
const pan = (i: number): number => 8 + 0.1 * noise(i);

describe('cadence', () => {
  it('passes a steady pan', () => {
    const r = gateCadence(makeSeries({ frames: 300, fps: FPS, ydif: pan }), FPS);
    expect(r.status).toBe('PASS');
    expect(r.data.repeated).toBe(0);
    expect(r.data.doubleStep).toBe(0);
  });

  it('fails a pan that repeats a frame every fifth frame: a 24 fps clip on a 30 fps grid', () => {
    const r = gateCadence(makeSeries({ frames: 300, fps: FPS, ydif: (i) => (i % 5 === 0 ? 0.05 : pan(i)) }), FPS);
    expect(r.status).toBe('FAIL');
    expect(r.data.repeated).toBeGreaterThanOrEqual(50);
    expect(r.detail.join(' ')).toContain('IRREGULAR');
  });

  it('fails a double step twice a second (the page-4 defect of the 25 fps master)', () => {
    const r = gateCadence(makeSeries({ frames: 300, fps: FPS, ydif: (i) => (i % 15 === 0 ? 16 : pan(i)) }), FPS);
    expect(r.status).toBe('FAIL');
    expect(r.data.doubleStep).toBeGreaterThanOrEqual(18);
  });

  it('sees one repeated frame but tolerates it: under a hitch a second', () => {
    const r = gateCadence(makeSeries({ frames: 300, fps: FPS, ydif: (i) => (i === 100 ? 0.02 : pan(i)) }), FPS);
    expect(r.status).toBe('PASS');
    expect(r.data.repeated).toBe(1);
  });

  it('does not judge a still picture, in either direction', () => {
    const r = gateCadence(makeSeries({ frames: 300, fps: FPS, ydif: (i) => (i % 7 === 0 ? 0.2 : 0.05) }), FPS);
    // nothing judged is not a pass: SKIP (see fail-closed.test.ts)
    expect(r.status).toBe('SKIP');
    expect(r.data.judgedFrames).toBe(0);
    expect(r.data.repeated).toBe(0);
  });

  it('never judges the first frame of a span: a cut is not motion', () => {
    const ydif = Array.from({ length: 100 }, (_, i) => (i === 50 ? 30 : 8));
    const [v] = judgeSpans(ydif, [{ label: 'a', first: 50, end: 100 }], FPS);
    expect(v!.spikes).toBe(0);
  });

  it('does not take the jitter of generated footage for hitches: a frame inside 3 sigma of its own surroundings', () => {
    const organic = (i: number): number => 8 * (1 + 0.45 * noise(i, 7));
    const r = gateCadence(makeSeries({ frames: 600, fps: FPS, ydif: organic }), FPS);
    expect(r.status).toBe('PASS');
  });

  it('counts that jitter when the strict rule is asked for', () => {
    const organic = (i: number): number => 8 * (1 + 0.45 * noise(i, 7));
    const r = gateCadence(makeSeries({ frames: 600, fps: FPS, ydif: organic }), FPS, undefined, { ...DEFAULTS, cadenceNoiseK: 0 });
    expect(r.status).toBe('FAIL');
  });

  it('fails a clean 2-3 pulldown: a 24 fps clip on a 60 fps grid steps unevenly, and a clean one cannot hide in jitter', () => {
    const pulldown = [8, 0.05, 8, 0.05, 0.05];
    const r = gateCadence(makeSeries({ frames: 600, fps: 60, ydif: (i) => pulldown[i % 5]! + 0.01 * noise(i) }), 60);
    expect(r.status).toBe('FAIL');
  });

  it('judges each span on its own and names the one that is irregular', () => {
    const ydif = (i: number): number => (i >= 150 && i % 6 === 0 ? 0.02 : pan(i));
    const r = gateCadence(makeSeries({ frames: 300, fps: FPS, ydif }), FPS, [
      { label: 'page 1', first: 0, end: 150 },
      { label: 'page 2', first: 150, end: 300 },
    ]);
    expect(r.status).toBe('FAIL');
    expect(r.data.worstSpan).toBe('page 2');
    expect(r.detail.filter((d) => d.includes('IRREGULAR'))).toHaveLength(1);
  });

  it('fails a frame time that is off the grid: a dropped frame', () => {
    const series = makeSeries({ frames: 100, fps: FPS, ydif: pan });
    const t = series.t.map((x, i) => (i >= 50 ? x + 1 / FPS : x));
    expect(ptsIrregularities(t, FPS, 0.5)).toEqual([expect.objectContaining({ index: 50 })]);
    expect(gateCadence({ ...series, t }, FPS).status).toBe('FAIL');
  });
});
