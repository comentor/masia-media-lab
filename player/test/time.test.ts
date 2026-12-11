import { describe, expect, it } from 'vitest';
import { frameAtMs, frameIndexAt, framesBefore, PlaybackClock, VirtualClock } from '../src/engine.ts';

describe('frame grid', () => {
  it('samples frame k at the first whole ms at or after k / fps', () => {
    expect([0, 1, 2, 3, 4, 5, 6].map((k) => frameAtMs(k, 60))).toEqual([0, 17, 34, 50, 67, 84, 100]);
    expect([0, 1, 2, 3].map((k) => frameAtMs(k, 30))).toEqual([0, 34, 67, 100]);
  });

  it('is never -0 and never early', () => {
    expect(Object.is(frameAtMs(0, 60), 0)).toBe(true);
    for (const fps of [24, 25, 30, 60]) for (let k = 0; k < 500; k += 1) expect(frameAtMs(k, fps)).toBeGreaterThanOrEqual((k * 1000) / fps - 1e-6);
  });

  it('counts the 268.5 s film as 16110 frames at 60 fps', () => {
    expect(framesBefore(268_500, 60)).toBe(16_110);
    expect(framesBefore(2000, 30)).toBe(60);
    expect(Object.is(framesBefore(0, 30), 0)).toBe(true);
  });

  it('maps an instant back to its frame', () => {
    expect(frameIndexAt(34, 60)).toBe(2);
    expect(frameIndexAt(33, 60)).toBe(1);
    for (let k = 0; k < 300; k += 1) expect(frameIndexAt(frameAtMs(k, 60), 60)).toBe(k);
  });
});

describe('VirtualClock', () => {
  it('moves only when stepped', () => {
    const c = new VirtualClock({ fps: 60 });
    expect(c.nowMs).toBe(0);
    expect(c.step()).toBe(17);
    expect(c.step(2)).toBe(50);
    expect(c.frame).toBe(3);
    expect(c.seekFrame(0)).toBe(0);
    expect(c.seekMs(1000)).toBe(1000);
  });

  it('rejects a bad fps', () => {
    expect(() => new VirtualClock({ fps: 0 })).toThrow();
  });
});

describe('PlaybackClock', () => {
  it('turns wall timestamps into film time, scaled by speed, and stops at the end', () => {
    const c = new PlaybackClock(1000);
    c.play();
    expect(c.update(5000)).toBe(0); // first call only anchors
    expect(c.update(5400)).toBe(400);
    c.speed = 2;
    expect(c.update(5600)).toBe(800);
    expect(c.update(5900)).toBe(1000);
    expect(c.playing).toBe(false);
  });

  it('seeking and pausing never advance on their own', () => {
    const c = new PlaybackClock(1000);
    c.seek(300);
    expect(c.update(10)).toBe(300);
    expect(c.update(99999)).toBe(300);
  });
});
