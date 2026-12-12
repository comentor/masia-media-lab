import { describe, expect, it } from 'vitest';
import { flickerWindows, gateFlicker, pops } from '../src/gates/flicker.ts';
import { diffFrames, gateSeam } from '../src/gates/seam.ts';
import { DEFAULTS } from '../src/thresholds.ts';
import { makeSeries, noise } from './series.ts';

const rgb = (w: number, h: number, f: (i: number) => number): Uint8Array => Uint8Array.from({ length: w * h * 3 }, (_, i) => f(i));

describe('seam', () => {
  it('measures zero between identical frames', () => {
    const a = rgb(8, 8, (i) => i % 251);
    expect(diffFrames(a, a, 8, 8)).toMatchObject({ maxAbs: 0, meanAbs: 0, changedShare: 0, bigShare: 0 });
  });

  it('counts the values that differ by more than the big level', () => {
    const a = rgb(10, 10, () => 100);
    const b = a.map((v, i) => (i < 30 ? v + 40 : i < 60 ? v + 32 : v));
    // 30 values differ by 40 (big), 30 by exactly 32 (not big), 240 are untouched.
    const d = diffFrames(a, b, 10, 10);
    expect(d.bigShare).toBeCloseTo(30 / 300, 10);
    expect(d.maxAbs).toBe(40);
    expect(diffFrames(a, b, 10, 10, 31).bigShare).toBeCloseTo(60 / 300, 10);
  });

  it('lets a small overlay swing far over a continuous picture, as in a lossy film', () => {
    const a = rgb(64, 64, (i) => 100 + (i % 40));
    // 20 of the 12288 values (0.16 %) move by 195 levels, the rest differs by codec noise.
    const b = a.map((v, i) => (i < 20 ? Math.min(255, v + 195) : v + (i % 7 === 0 ? 1 : 0)));
    const d = diffFrames(a, b, 64, 64);
    expect(d.maxAbs).toBeGreaterThan(150);
    expect(gateSeam([{ label: 'p9 -> p10', diff: d }]).status).toBe('PASS');
    // The same picture under --seam-exact is not a perfect seam.
    expect(gateSeam([{ label: 'p9 -> p10', diff: d }], { ...DEFAULTS, seamMaxAbs: 0, seamMeanAbs: 0, seamBigShare: 0 }).status).toBe('FAIL');
  });

  it('fails when a tenth of the values are a different picture, mean small as it is', () => {
    const a = rgb(32, 32, () => 100);
    const b = a.map((v, i) => (i % 10 === 0 ? v + 100 : v));
    const d = diffFrames(a, b, 32, 32);
    expect(d.meanAbs).toBeLessThan(DEFAULTS.seamMeanAbs + 8); // the mean is 10: over the bound anyway
    const r = gateSeam([{ label: 'a -> b', diff: d }]);
    expect(r.status).toBe('FAIL');
    expect(r.detail[0]).toContain('JUMP');
  });

  it('passes identical frames under --seam-exact and fails a single changed value', () => {
    const exact = { ...DEFAULTS, seamMaxAbs: 0, seamMeanAbs: 0, seamBigShare: 0 };
    const a = rgb(8, 8, (i) => i % 251);
    expect(gateSeam([{ label: 'a -> a', diff: diffFrames(a, a, 8, 8) }], exact).status).toBe('PASS');
    const b = a.map((v, i) => (i === 5 ? v + 1 : v));
    expect(gateSeam([{ label: 'a -> b', diff: diffFrames(a, b, 8, 8) }], exact).status).toBe('FAIL');
  });

  it('passes a seam of codec noise and fails a jump', () => {
    const a = rgb(16, 16, (i) => 100 + (i % 40));
    const noisy = a.map((v, i) => v + (i % 5 === 0 ? 2 : 0));
    const jump = a.map((v) => 255 - v);
    expect(gateSeam([{ label: 'a -> b', diff: diffFrames(a, noisy, 16, 16) }]).status).toBe('PASS');
    const r = gateSeam([{ label: 'a -> b', diff: diffFrames(a, jump, 16, 16) }]);
    expect(r.status).toBe('FAIL');
    expect(r.detail[0]).toContain('a -> b');
  });

  it('fails pictures of different sizes: they cannot be a seam', () => {
    expect(gateSeam([{ label: 'a -> b', diff: null, sizes: '640x360 against 1280x720' }]).status).toBe('FAIL');
  });

  it('skips when there is nothing to join', () => {
    expect(gateSeam([]).status).toBe('SKIP');
  });
});

describe('flicker', () => {
  const FPS = 60;
  const frames = 600;

  it('passes a steady picture with a little render noise', () => {
    const s = makeSeries({ frames, fps: FPS, yavg: (i) => 100 + 0.05 * noise(i) });
    expect(gateFlicker(s, FPS).status).toBe('PASS');
  });

  it('passes a slow fade: it lies under the band', () => {
    const s = makeSeries({ frames, fps: FPS, yavg: (i) => 60 + (80 * i) / frames });
    expect(gateFlicker(s, FPS).status).toBe('PASS');
  });

  it('fails a 12 Hz pulse of 3 luma levels, and reads its frequency and size back', () => {
    const s = makeSeries({ frames, fps: FPS, yavg: (i) => 100 + 3 * Math.sin((2 * Math.PI * 12 * i) / FPS) + 0.05 * noise(i) });
    const r = gateFlicker(s, FPS);
    expect(r.status).toBe('FAIL');
    const w = flickerWindows(s, FPS)[2]!;
    expect(w.hz).toBeGreaterThan(11.5);
    expect(w.hz).toBeLessThan(12.5);
    expect(w.levels).toBeGreaterThan(2.5);
    expect(w.levels).toBeLessThan(3.5);
  });

  it('does not take a cut for flicker: one step is broadband', () => {
    const s = makeSeries({ frames, fps: FPS, yavg: (i) => (i < 300 ? 80 : 140) });
    expect(gateFlicker(s, FPS).status).toBe('PASS');
  });

  it('fails a one-frame flash, but not a ramp', () => {
    const flash = makeSeries({ frames, fps: FPS, yavg: (i) => (i === 200 ? 125 : 100) });
    expect(pops(flash)).toHaveLength(1);
    expect(gateFlicker(flash, FPS).status).toBe('FAIL');
    const ramp = makeSeries({ frames, fps: FPS, yavg: (i) => (i < 200 ? 100 : 100 + (i - 200) * 8) });
    expect(pops(ramp)).toHaveLength(0);
  });

  it('reports the strongest tone from the windows that have a tone, not from the first window, which here is only a cut', () => {
    // a step in the first second is broadband (4.8x the median, under the 6x of a tone) and big; a 12 Hz tone of 1.5 levels starts at 4 s
    const s = makeSeries({ frames, fps: FPS, yavg: (i) => (i < 60 ? 80 : 140) + (i >= 240 ? 1.5 * Math.sin((2 * Math.PI * 12 * i) / FPS) : 0) + 0.05 * noise(i) });
    expect(flickerWindows(s, FPS)[0]!.levels).toBeGreaterThan(5); // the first window is the loudest, and not a tone
    const r = gateFlicker(s, FPS);
    expect(r.status).toBe('FAIL');
    expect(r.data.strongestHz as number).toBeGreaterThan(11.5);
    expect(r.data.strongestHz as number).toBeLessThan(12.5);
    expect(r.data.strongestLevels as number).toBeGreaterThan(1.4);
    expect(r.data.strongestLevels as number).toBeLessThan(1.6);
    expect(r.measured).toContain('strongest tone 1.5 levels at 12 Hz');
  });

  it('names no strongest tone when no window has one', () => {
    const s = makeSeries({ frames, fps: FPS, yavg: (i) => 100 + 3 * noise(i) }); // white noise: the best window stands 3.2x over its median
    expect(Math.max(...flickerWindows(s, FPS).map((w) => w.ratio))).toBeLessThan(DEFAULTS.flickerPeakRatio);
    const r = gateFlicker(s, FPS);
    expect(r.status).toBe('PASS');
    expect(r.measured).toContain('strongest tone none');
    expect(r.data).toMatchObject({ strongestLevels: 0, strongestHz: 0 });
  });

  it('skips a picture shorter than one window', () => {
    expect(gateFlicker(makeSeries({ frames: 30, fps: FPS }), FPS).status).toBe('SKIP');
  });

  it('still fails a one-frame flash in a picture shorter than one window: the pop rule needs no window', () => {
    const flash = makeSeries({ frames: 30, fps: FPS, yavg: (i) => (i === 10 ? 125 : 100) });
    const r = gateFlicker(flash, FPS);
    expect(r.status).toBe('FAIL');
    expect(r.detail[0]).toContain('pop at');
    expect(r.data.pops).toBe(1);
  });
});
