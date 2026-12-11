import { describe, expect, it } from 'vitest';
import { openingFrame, transitionFrame } from '../src/engine.ts';

describe('transitions', () => {
  it('a cut is inactive', () => {
    expect(transitionFrame('cut', 0.3).active).toBe(false);
    expect(openingFrame('cut', 0.3).active).toBe(false);
  });

  it('crossfade lays the incoming scene over the outgoing one at alpha = progress', () => {
    expect(transitionFrame('crossfade', 0)).toMatchObject({ active: true, outgoing: 1, incoming: 0, black: 0 });
    expect(transitionFrame('crossfade', 0.25).incoming).toBeCloseTo(0.25, 12);
    expect(transitionFrame('crossfade', 0.5).incoming).toBeCloseTo(0.5, 12);
    expect(transitionFrame('crossfade', 1).incoming).toBe(1);
  });

  it('a crossfade never dips below full brightness: out * (1 - p) + in * p of two opaque frames', () => {
    // with the incoming drawn at alpha p over an opaque outgoing frame, a white-on-white mix stays white
    for (const p of [0.1, 0.5, 0.9]) {
      const f = transitionFrame('crossfade', p);
      const white = f.outgoing * (1 - f.incoming) + f.incoming;
      expect(white).toBeCloseTo(1, 12);
    }
  });

  it('dip goes to black at the middle: outgoing out, incoming in', () => {
    const a = transitionFrame('dip', 0.25);
    expect(a).toMatchObject({ outgoing: 1, incoming: 0 });
    expect(a.black).toBeCloseTo(0.5, 12);
    const mid = transitionFrame('dip', 0.5);
    expect(mid).toMatchObject({ outgoing: 0, incoming: 1 });
    expect(mid.black).toBeCloseTo(1, 12);
    const b = transitionFrame('dip', 0.75);
    expect(b).toMatchObject({ outgoing: 0, incoming: 1 });
    expect(b.black).toBeCloseTo(0.5, 12);
  });

  it('black is continuous through the dip (no jump at the half) and ends at zero', () => {
    const before = transitionFrame('dip', 0.4999999).black;
    const after = transitionFrame('dip', 0.5000001).black;
    expect(Math.abs(before - after)).toBeLessThan(1e-6);
    expect(transitionFrame('dip', 0).black).toBe(0);
    expect(transitionFrame('dip', 1).black).toBe(0);
  });

  it('clamps progress outside 0..1', () => {
    expect(transitionFrame('crossfade', -1).incoming).toBe(0);
    expect(transitionFrame('crossfade', 7).incoming).toBe(1);
  });

  it('the opening scene fades up from black over the whole transition', () => {
    expect(openingFrame('dip', 0)).toMatchObject({ incoming: 1, black: 1 });
    expect(openingFrame('dip', 0.5).black).toBeCloseTo(0.5, 12);
    expect(openingFrame('crossfade', 1).black).toBe(0);
  });
});
