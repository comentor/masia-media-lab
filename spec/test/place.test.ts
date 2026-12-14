import { describe, expect, it } from 'vitest';
import { layerFadeAt, layerPlaceAt, placeKeysAt, placeKeysFrom, placeKeysUntil, type LayerPlaceKey } from '../src/index.ts';

const keys: LayerPlaceKey[] = [
  { tMs: 1_000, cx: 0.2, cy: 0.5, h: 0.2 },
  { tMs: 3_000, cx: 0.6, cy: 0.3, h: 0.4, rotDeg: 90, opacity: 0.5 },
];

describe('place', () => {
  it('holds the first key before it, the last after it, and moves in a straight line between', () => {
    expect(placeKeysAt(keys, 0)).toEqual({ cx: 0.2, cy: 0.5, h: 0.2, rotDeg: 0, opacity: 1 });
    expect(placeKeysAt(keys, 5_000)).toEqual({ cx: 0.6, cy: 0.3, h: 0.4, rotDeg: 90, opacity: 0.5 });
    const mid = placeKeysAt(keys, 2_000)!;
    expect(mid.cx).toBeCloseTo(0.4, 9);
    expect(mid.cy).toBeCloseTo(0.4, 9);
    expect(mid.h).toBeCloseTo(0.3, 9);
    expect(mid.rotDeg).toBeCloseTo(45, 9);
    expect(mid.opacity).toBeCloseTo(0.75, 9);
    expect(placeKeysAt([], 0)).toBeNull();
  });

  it('uses keys over a still place, and gives null for a layer that fills the frame', () => {
    expect(layerPlaceAt({ place: { cx: 0.5, cy: 0.5, h: 1 } }, 9)).toEqual({ cx: 0.5, cy: 0.5, h: 1, rotDeg: 0, opacity: 1 });
    expect(layerPlaceAt({ place: { cx: 0.5, cy: 0.5, h: 1 }, placeKeys: keys }, 0)?.cx).toBe(0.2);
    expect(layerPlaceAt({}, 0)).toBeNull();
  });

  it('fades in from 0 and out to 0 over the layer, and is 1 without fades', () => {
    const l = { startMs: 1_000, endMs: 5_000, fadeInMs: 1_000, fadeOutMs: 2_000 };
    expect(layerFadeAt(l, 0)).toBe(0);
    expect(layerFadeAt(l, 500)).toBeCloseTo(0.5, 9);
    expect(layerFadeAt(l, 1_500)).toBe(1);
    expect(layerFadeAt(l, 3_000)).toBeCloseTo(0.5, 9);
    expect(layerFadeAt(l, 4_000)).toBe(0);
    expect(layerFadeAt({ startMs: 0, endMs: 10 }, 5)).toBe(1);
  });

  it('cuts keys so both parts meet at the cut', () => {
    const head = placeKeysUntil(keys, 2_000)!;
    const tail = placeKeysFrom(keys, 2_000)!;
    expect(head.map((k) => k.tMs)).toEqual([1_000, 2_000]);
    expect(tail.map((k) => k.tMs)).toEqual([0, 1_000]);
    expect(placeKeysAt(head, 2_000)).toEqual(placeKeysAt(tail, 0));
    expect(placeKeysFrom(undefined, 5)).toBeUndefined();
  });
});
