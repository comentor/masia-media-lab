import { describe, expect, it } from 'vitest';
import { frameAt, pickKeyframes } from '../src/anchors.ts';
import { ALIGNED_MIN, DRIFTING_MIN, retentionCurve, scoreShape, verdictOf } from '../src/shape.ts';
import { blendRgba, ridgeFrame } from '../src/synthetic.ts';

const W = 640, H = 360;
const ref = ridgeFrame({ width: W, height: H, seed: 3 });

const scores = (frames: ReturnType<typeof ridgeFrame>[]) => frames.map((f) => scoreShape(ref, f).score);
const nonIncreasing = (xs: number[]) => xs.every((v, i) => i === 0 || v <= (xs[i - 1] as number));

describe('shape retention score', () => {
  it('is 100 for the same frame', () => {
    const s = scoreShape(ref, ref);
    expect(s.score).toBe(100);
    expect(s.verdict).toBe('aligned');
    expect(s.f1).toBe(1);
  });

  it('falls monotonically as the landforms slide away', () => {
    const shifts = [0, 1, 2, 4, 8, 16, 32, 64];
    const got = scores(shifts.map((px) => ridgeFrame({ width: W, height: H, seed: 3, shiftPx: px })));
    expect(nonIncreasing(got)).toBe(true);
    expect(got[0]).toBe(100);
    expect(got[got.length - 1]).toBeLessThan(DRIFTING_MIN); // a 64 px slide is a different picture
    expect(new Set(got).size).toBeGreaterThanOrEqual(4); // and it really measures, not just two levels
  });

  it('falls monotonically as the ridges bend', () => {
    const got = scores([0, 2, 5, 10, 20, 40].map((w) => ridgeFrame({ width: W, height: H, seed: 3, warpPx: w })));
    expect(nonIncreasing(got)).toBe(true);
    expect(got[got.length - 1]).toBeLessThan(got[0] as number - 20);
  });

  it('falls monotonically as noise buries the contours', () => {
    const got = scores([0, 10, 30, 60].map((n) => ridgeFrame({ width: W, height: H, seed: 3, noise: n })));
    expect(nonIncreasing(got)).toBe(true);
    expect(got[0]).toBe(100);
  });

  it('does not mind a re-grade: same shapes, other brightness', () => {
    expect(scoreShape(ref, ridgeFrame({ width: W, height: H, seed: 3, grade: 35 })).score).toBeGreaterThanOrEqual(ALIGNED_MIN + 15);
    expect(scoreShape(ref, ridgeFrame({ width: W, height: H, seed: 3, grade: -35 })).score).toBeGreaterThanOrEqual(ALIGNED_MIN + 15);
  });

  it('does not mind resolution: the same landscape at twice the size is aligned', () => {
    const big = ridgeFrame({ width: 2 * W, height: 2 * H, seed: 3 });
    expect(scoreShape(ref, big).verdict).toBe('aligned');
  });

  it('scores a different landscape below "aligned", and below a small slide', () => {
    const other = scoreShape(ref, ridgeFrame({ width: W, height: H, seed: 9 })).score;
    const slid = scoreShape(ref, ridgeFrame({ width: W, height: H, seed: 3, shiftPx: 4 })).score;
    expect(other).toBeLessThan(ALIGNED_MIN);
    expect(other).toBeLessThan(slid);
  });

  it('tells a flat frame from a landscape', () => {
    const flat = { width: W, height: H, data: new Uint8Array(W * H * 4).fill(128) };
    expect(scoreShape(flat, flat).score).toBe(100);
    expect(scoreShape(ref, flat).score).toBeLessThan(DRIFTING_MIN);
  });

  it('reports what it measured so the number can be reproduced', () => {
    const s = scoreShape(ref, ridgeFrame({ width: W, height: H, seed: 3, shiftPx: 8 }), { width: 160, tolPx: 1 });
    expect(s).toMatchObject({ width: 160, height: 90, tolPx: 1 });
    expect(s.edgeRecall).toBeGreaterThan(0);
    expect(s.edgePrecision).toBeGreaterThan(0);
  });

  it('uses the same bands as the film: 70 aligned, 40 drifting, below that the landforms moved', () => {
    expect([100, 70].map(verdictOf)).toEqual(['aligned', 'aligned']);
    expect([69, 40].map(verdictOf)).toEqual(['drifting', 'drifting']);
    expect([39, 0].map(verdictOf)).toEqual(['moves', 'moves']);
  });
});

describe('retention over a clip', () => {
  it('shows when the shapes left: the curve and the first frame under the bar', () => {
    const frames = Array.from({ length: 9 }, (_, i) => ridgeFrame({ width: W, height: H, seed: 3, shiftPx: i * i * 0.5 }));
    const r = retentionCurve([ref], frames);
    expect(r.scores).toHaveLength(9);
    expect(nonIncreasing(r.scores)).toBe(true);
    expect(r.min).toBe(r.scores[8]);
    expect(r.firstBelow).not.toBeNull();
    expect(r.scores[(r.firstBelow as number) - 1]).toBeGreaterThanOrEqual(ALIGNED_MIN);
    expect(r.passRatio).toBeLessThan(1);
    expect(r.verdict).toBe(verdictOf(r.min));
  });

  it('passes a clip that keeps its shapes', () => {
    const frames = [0, 1, 2].map((px) => ridgeFrame({ width: W, height: H, seed: 3, shiftPx: px }));
    const r = retentionCurve([ref], frames);
    expect(r.firstBelow).toBeNull();
    expect(r.passRatio).toBe(1);
    expect(r.verdict).toBe('aligned');
  });
});

describe('keyframes', () => {
  const clip = Array.from({ length: 11 }, (_, i) => blendRgba(ridgeFrame({ width: 96, height: 54, seed: 1 }), ridgeFrame({ width: 96, height: 54, seed: 2 }), i < 8 ? 0 : (i - 7) / 3));

  it('picks evenly spaced frames', () => {
    expect(pickKeyframes(clip, 3)).toEqual([0, 5, 10]);
    expect(pickKeyframes(clip, 1)).toEqual([0]);
    expect(pickKeyframes(clip, 50)).toHaveLength(11);
  });

  it('picks by change: first, last, and the frame that differs most from them', () => {
    const picked = pickKeyframes(clip, 3, 'change');
    expect(picked[0]).toBe(0);
    expect(picked[picked.length - 1]).toBe(10);
    expect(picked).toHaveLength(3);
    expect(picked[1]).toBeGreaterThanOrEqual(8); // inside the part of the clip that actually changes
  });

  it('finds the frame at a relative time', () => {
    expect(frameAt([10, 20, 30, 40, 50], 0)).toBe(10);
    expect(frameAt([10, 20, 30, 40, 50], 0.5)).toBe(30);
    expect(frameAt([10, 20, 30, 40, 50], 1)).toBe(50);
    expect(frameAt([10, 20, 30, 40, 50], 2)).toBe(50);
  });
});
