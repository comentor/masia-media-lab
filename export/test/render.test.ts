import { describe, expect, it } from 'vitest';
import { frameAtMs } from '@masia-media-lab/player/engine';
import { frameRange } from '../src/render.ts';

describe('frame range of a render', () => {
  it('covers the whole film when no excerpt is given', () => {
    const r = frameRange(29_400, 30);
    expect(r.first).toBe(0);
    expect(r.count).toBe(882);
  });

  it('counts a 2 s excerpt as 2 s of frames at any rate', () => {
    for (const fps of [24, 30, 60]) expect(frameRange(29_400, fps, 1, 3).count).toBe(2 * fps);
  });

  it('starts on the first frame at or after the excerpt start, and every frame stays inside it', () => {
    const r = frameRange(29_400, 60, 1.01, 2);
    expect(frameAtMs(r.first, 60)).toBeGreaterThanOrEqual(1010);
    expect(frameAtMs(r.first - 1, 60)).toBeLessThan(1010);
    expect(frameAtMs(r.first + r.count - 1, 60)).toBeLessThan(2000);
  });

  it('clamps the end to the film and refuses an empty excerpt', () => {
    expect(frameRange(1000, 30, 0, 99).count).toBe(30);
    expect(() => frameRange(1000, 30, 2, 3)).toThrow(/empty excerpt/);
  });
});
