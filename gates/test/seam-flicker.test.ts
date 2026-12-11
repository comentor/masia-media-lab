import { describe, expect, it } from 'vitest';
import { flickerWindows, gateFlicker, pops } from '../src/gates/flicker.ts';
import { diffFrames, gateSeam } from '../src/gates/seam.ts';
import { makeSeries, noise } from './series.ts';

const rgb = (w: number, h: number, f: (i: number) => number): Uint8Array => Uint8Array.from({ length: w * h * 3 }, (_, i) => f(i));

describe('seam', () => {
  it('measures zero between identical frames', () => {
    const a = rgb(8, 8, (i) => i % 251);
    expect(diffFrames(a, a, 8, 8)).toMatchObject({ maxAbs: 0, meanAbs: 0, changedShare: 0 });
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

  it('skips a picture shorter than one window', () => {
    expect(gateFlicker(makeSeries({ frames: 30, fps: FPS }), FPS).status).toBe('SKIP');
  });
});
