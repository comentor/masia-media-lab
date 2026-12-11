import { describe, expect, it } from 'vitest';
import { layerVisible, resolveTime, sceneSpans, totalDurationMs } from '../src/engine.ts';
import { loadLore, loadMini } from './helpers/fixture.ts';

/** Film time is defined by `@masia-media-lab/spec`; these tests pin what the player reads from it. */
describe('film time', () => {
  const spec = loadMini();

  it('lays scenes end to end, each taking durMs + pauseMs', () => {
    expect(sceneSpans(spec).map((s) => [s.startMs, s.endMs, s.pauseEndMs])).toEqual([
      [0, 4000, 4500],
      [4500, 9500, 10_100],
      [10_100, 13_100, 13_500],
    ]);
    expect(totalDurationMs(spec)).toBe(13_500);
  });

  it('skips parked scenes and closes the gap', () => {
    const parked = { ...spec, scenes: spec.scenes.map((s, i) => (i === 1 ? { ...s, parked: true } : s)) };
    expect(sceneSpans(parked).map((s) => s.sceneId)).toEqual(['s01', 's03']);
    expect(sceneSpans(parked)[1]!.startMs).toBe(4500);
    expect(totalDurationMs(parked)).toBe(4500 + 3400);
  });

  it('holds the last millisecond through a pause', () => {
    expect(resolveTime(spec, 4200)).toMatchObject({ sceneId: 's01', localMs: 3999, inPause: true });
    expect(resolveTime(spec, 4499)).toMatchObject({ sceneId: 's01', localMs: 3999 });
    expect(resolveTime(spec, 4500)).toMatchObject({ sceneId: 's02', localMs: 0, inPause: false });
  });

  it('runs a transition over the first ms of the incoming scene, from the outgoing scene held on its last frame', () => {
    const at = resolveTime(spec, 4500 + 450)!;
    expect(at.transition).toEqual({ kind: 'crossfade', progress: 0.5, fromSceneId: 's01', fromLocalMs: 3999 });
    expect(resolveTime(spec, 4500 + 900)!.transition).toBeNull();
    expect(resolveTime(spec, 10_100 + 5)!.transition).toBeNull(); // a cut has none
    expect(resolveTime(spec, 300)!.transition).toMatchObject({ kind: 'dip', fromSceneId: null }); // the opening scene fades in
  });

  it('has no instant before 0 or at the end', () => {
    expect(resolveTime(spec, -1)).toBeNull();
    expect(resolveTime(spec, 13_500)).toBeNull();
    expect(resolveTime(spec, 13_499)).not.toBeNull();
  });

  it('puts the example film where its scenes add up to, about 30 s', () => {
    const lore = loadLore();
    const sum = lore.scenes.filter((s) => !s.parked).reduce((a, s) => a + s.durMs + s.pauseMs, 0);
    expect(totalDurationMs(lore)).toBe(sum);
    expect(sum).toBeGreaterThan(28_000);
    expect(sum).toBeLessThan(32_000);
  });
});

describe('layer visibility', () => {
  const scene = { durMs: 4000 };

  it('is the window [startMs, endMs)', () => {
    expect(layerVisible({ startMs: 500, endMs: 2000 }, scene, 499)).toBe(false);
    expect(layerVisible({ startMs: 500, endMs: 2000 }, scene, 500)).toBe(true);
    expect(layerVisible({ startMs: 500, endMs: 2000 }, scene, 1999)).toBe(true);
    expect(layerVisible({ startMs: 500, endMs: 2000 }, scene, 2000)).toBe(false);
  });

  it('keeps a layer that runs to the scene end through the pause, because the pause holds localMs at durMs - 1', () => {
    const spec = loadMini();
    const at = resolveTime(spec, 4300)!; // inside s01's pause
    const s01 = spec.scenes[0]!;
    const sky = s01.layers.find((l) => l.id === 'sky')!;
    const title = s01.layers.find((l) => l.id === 'title')!; // ends at 3400
    expect(layerVisible(sky, s01, at.localMs)).toBe(true);
    expect(layerVisible(title, s01, at.localMs)).toBe(false);
  });
});
