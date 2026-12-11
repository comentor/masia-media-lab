import { describe, expect, it } from 'vitest';
import { buildTimeline, layerVisible, locate } from '../src/engine.ts';
import { loadMini } from './helpers/fixture.ts';

describe('timeline', () => {
  const spec = loadMini();
  const tl = buildTimeline(spec);

  it('lays scenes end to end, each taking durMs + pauseMs', () => {
    expect(tl.scenes.map((s) => [s.startMs, s.endMs, s.tailMs])).toEqual([
      [0, 4000, 4500],
      [4500, 9500, 10_100],
      [10_100, 13_100, 13_500],
    ]);
    expect(tl.totalMs).toBe(13_500);
  });

  it('skips parked scenes and closes the gap', () => {
    const parked = { ...spec, scenes: spec.scenes.map((s, i) => (i === 1 ? { ...s, parked: true } : s)) };
    const t = buildTimeline(parked);
    expect(t.scenes.map((s) => s.scene.id)).toEqual(['s01', 's03']);
    expect(t.scenes[1]!.startMs).toBe(4500);
    expect(t.totalMs).toBe(4500 + 3400);
  });

  it('locates an instant in its scene, with the previous scene running on underneath', () => {
    const at = locate(tl, 5000)!;
    expect(at.cur.scene.id).toBe('s02');
    expect(at.localMs).toBe(500);
    expect(at.prev?.scene.id).toBe('s01');
    expect(at.prevLocalMs).toBe(5000); // s01 keeps counting past its 4500 ms tail
    expect(locate(tl, 4499)!.cur.scene.id).toBe('s01');
    expect(locate(tl, 4500)!.cur.scene.id).toBe('s02');
  });

  it('clamps to the film and returns null for an empty one', () => {
    expect(locate(tl, -50)!.localMs).toBe(0);
    expect(locate(tl, 99_999)!.cur.scene.id).toBe('s03');
    expect(locate(buildTimeline({ scenes: [] }), 0)).toBeNull();
  });

  it('keeps a layer that runs to the scene end through the pause', () => {
    const scene = { durMs: 4000 };
    expect(layerVisible({ startMs: 0, endMs: 4000 }, scene, 4200)).toBe(true);
    expect(layerVisible({ startMs: 0, endMs: 2000 }, scene, 2500)).toBe(false);
    expect(layerVisible({ startMs: 500, endMs: 2000 }, scene, 499)).toBe(false);
  });
});
