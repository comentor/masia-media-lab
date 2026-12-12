/**
 * ffmpeg prints frame times to six decimals, so a run of 30 frames at 30 fps measures 0.9999997 to 1.0000003 s, not 1.
 * A limit is judged to half a frame: the run is made of whole frames, and a frame more or less is what a limit means.
 */
import { describe, expect, it } from 'vitest';
import { gateBlackFrozen } from '../src/gates/black-frozen.ts';
import { makeSeries } from './series.ts';

const FPS = 30;
const FRAMES = 150;

/** A series whose frame times are rounded to six decimals, as ffmpeg's `pts_time` prints them. */
function printed(init: Parameters<typeof makeSeries>[0]) {
  const s = makeSeries(init);
  return { ...s, t: s.t.map((v) => Number(v.toFixed(6))) };
}

describe('black runs at their limits, measured from printed times', () => {
  it('lets a fade of exactly one second at the start pass', () => {
    const s = printed({ frames: FRAMES, fps: FPS, ymax: (i) => (i < 30 ? 0 : 220) });
    const r = gateBlackFrozen(s, FPS, FRAMES / FPS);
    expect(r.detail).toEqual([]);
    expect(r.status).toBe('PASS');
  });

  it('still fails a fade one frame longer than the limit', () => {
    const s = printed({ frames: FRAMES, fps: FPS, ymax: (i) => (i < 31 ? 0 : 220) });
    expect(gateBlackFrozen(s, FPS, FRAMES / FPS).status).toBe('FAIL');
  });

  it('fails a black run of exactly the minimum length (three frames = 0.1 s) in the middle', () => {
    const s = printed({ frames: FRAMES, fps: FPS, ymax: (i) => (i >= 2 + 60 && i < 5 + 60 ? 0 : 220) });
    expect(gateBlackFrozen(s, FPS, FRAMES / FPS).status).toBe('FAIL');
    // the same three frames where rounding of the printed times goes the other way
    const early = printed({ frames: FRAMES, fps: FPS, ymax: (i) => (i >= 2 && i < 5 ? 0 : 220) });
    expect(gateBlackFrozen(early, FPS, FRAMES / FPS).status).toBe('FAIL');
  });

  it('does not fail two frames of black', () => {
    const s = printed({ frames: FRAMES, fps: FPS, ymax: (i) => (i >= 62 && i < 64 ? 0 : 220) });
    expect(gateBlackFrozen(s, FPS, FRAMES / FPS).status).toBe('PASS');
  });
});

describe('frozen runs at their limit, measured from printed times', () => {
  it('fails a picture that stops for exactly three seconds', () => {
    // frames 3..91 copy the one before: the run is frame 2 to frame 91, 90 frames, 3 s
    const s = printed({ frames: FRAMES, fps: FPS, ydif: (i) => (i >= 3 && i < 92 ? 0 : 2) });
    const r = gateBlackFrozen(s, FPS, FRAMES / FPS);
    expect(r.status).toBe('FAIL');
    expect(r.detail[0]).toMatch(/^frozen/);
  });

  it('does not fail a stop one frame short of three seconds', () => {
    const s = printed({ frames: FRAMES, fps: FPS, ydif: (i) => (i >= 3 && i < 91 ? 0 : 2) });
    expect(gateBlackFrozen(s, FPS, FRAMES / FPS).status).toBe('PASS');
  });
});
