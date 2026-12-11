import { describe, expect, it } from 'vitest';
import { openingFrame, transitionFrame } from '../src/engine.ts';

describe('transitions', () => {
  it('a cut and a finished transition are inactive', () => {
    expect(transitionFrame('cut', 800, 100).active).toBe(false);
    expect(transitionFrame('crossfade', 800, 800).active).toBe(false);
    expect(transitionFrame('crossfade', 0, 0).active).toBe(false);
  });

  it('crossfade keeps the outgoing opaque and fades the incoming in with inOutSine', () => {
    const start = transitionFrame('crossfade', 1000, 0);
    expect(start).toMatchObject({ active: true, outgoing: 1, incoming: 0, black: 0 });
    expect(transitionFrame('crossfade', 1000, 500).incoming).toBeCloseTo(0.5, 12);
    expect(transitionFrame('crossfade', 1000, 250).incoming).toBeCloseTo((1 - Math.cos(Math.PI / 4)) / 2, 12);
    expect(transitionFrame('crossfade', 1000, 999).incoming).toBeGreaterThan(0.999);
  });

  it('dip goes to black at the middle: outgoing out, incoming in', () => {
    const a = transitionFrame('dip', 1000, 250);
    expect(a).toMatchObject({ outgoing: 1, incoming: 0 });
    expect(a.black).toBeCloseTo(0.5, 12);
    const mid = transitionFrame('dip', 1000, 500);
    expect(mid).toMatchObject({ outgoing: 0, incoming: 1 });
    expect(mid.black).toBeCloseTo(1, 12);
    const b = transitionFrame('dip', 1000, 750);
    expect(b).toMatchObject({ outgoing: 0, incoming: 1 });
    expect(b.black).toBeCloseTo(0.5, 12);
  });

  it('black is continuous through the dip (no jump at the half)', () => {
    const before = transitionFrame('dip', 1000, 499.999).black;
    const after = transitionFrame('dip', 1000, 500.001).black;
    expect(Math.abs(before - after)).toBeLessThan(1e-4);
  });

  it('the opening scene fades up from black', () => {
    expect(openingFrame('dip', 600, 0)).toMatchObject({ incoming: 1, black: 1 });
    expect(openingFrame('dip', 600, 300).black).toBeCloseTo(0.5, 12);
    expect(openingFrame('dip', 600, 600).active).toBe(false);
    expect(openingFrame('cut', 600, 0).active).toBe(false);
  });
});
