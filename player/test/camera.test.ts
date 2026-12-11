import { describe, expect, it } from 'vitest';
import { IDENTITY_CAMERA, layerView, projectPoint, sampleCamera, type CameraKey } from '../src/engine.ts';

const keys: CameraKey[] = [
  { tMs: 0, x: 0, y: 0, zoom: 1, ease: 'linear' },
  { tMs: 1000, x: 0.2, y: -0.1, zoom: 4, rotDeg: 10, ease: 'linear' },
  { tMs: 3000, x: 0.2, y: -0.1, zoom: 4, rotDeg: 10 },
];

describe('sampleCamera', () => {
  it('is the identity with no keys, and holds before the first and after the last key', () => {
    expect(sampleCamera([], 500)).toEqual(IDENTITY_CAMERA);
    expect(sampleCamera(keys, -100)).toEqual({ x: 0, y: 0, zoom: 1, rotDeg: 0 });
    expect(sampleCamera(keys, 9999)).toEqual({ x: 0.2, y: -0.1, zoom: 4, rotDeg: 10 });
  });

  it('interpolates pan and roll linearly and zoom geometrically', () => {
    const mid = sampleCamera(keys, 500);
    expect(mid.x).toBeCloseTo(0.1, 12);
    expect(mid.y).toBeCloseTo(-0.05, 12);
    expect(mid.rotDeg).toBeCloseTo(5, 12);
    expect(mid.zoom).toBeCloseTo(2, 12); // sqrt(1 * 4), not the arithmetic 2.5
  });

  it('eases the segment that LEAVES a key', () => {
    const eased: CameraKey[] = [
      { tMs: 0, x: 0, y: 0, zoom: 1, ease: 'outCubic' },
      { tMs: 1000, x: 1, y: 0, zoom: 1 },
    ];
    expect(sampleCamera(eased, 500).x).toBeCloseTo(0.875, 12); // 1 - 0.5^3
    const sine: CameraKey[] = [{ ...eased[0]!, ease: 'inOutSine' }, eased[1]!];
    expect(sampleCamera(sine, 500).x).toBeCloseTo(0.5, 12);
    expect(sampleCamera(sine, 250).x).toBeCloseTo((1 - Math.cos(Math.PI * 0.25)) / 2, 12);
  });

  it('defaults to inOutSine when a key names no ease', () => {
    const k: CameraKey[] = [{ tMs: 0, x: 0, y: 0, zoom: 1 }, { tMs: 1000, x: 1, y: 0, zoom: 1 }];
    expect(sampleCamera(k, 250).x).toBeCloseTo((1 - Math.cos(Math.PI * 0.25)) / 2, 12);
  });

  it('sorts unsorted keys on a copy and never mutates the input', () => {
    const shuffled = [keys[2]!, keys[0]!, keys[1]!];
    const before = JSON.stringify(shuffled);
    expect(sampleCamera(shuffled, 500)).toEqual(sampleCamera(keys, 500));
    expect(JSON.stringify(shuffled)).toBe(before);
  });

  it('survives two keys at the same instant', () => {
    const k: CameraKey[] = [{ tMs: 100, x: 0, y: 0, zoom: 1 }, { tMs: 100, x: 1, y: 1, zoom: 2 }];
    expect(sampleCamera(k, 100).x).toBe(1);
    expect(sampleCamera(k, 50).x).toBe(0);
  });
});

describe('parallax by z', () => {
  const frame = { w: 1280, h: 720 };
  const cam = { x: 0.1, y: 0, zoom: 1, rotDeg: 0 };

  it('z = 0 is locked to the screen', () => {
    const v = layerView({ x: 0.5, y: 0.5, zoom: 3, rotDeg: 30 }, 0, frame);
    expect(projectPoint(v, frame, { x: 100, y: 200 })).toEqual({ x: 100, y: 200 });
  });

  it('pans by z times the camera move', () => {
    // camera 0.1 frame-widths right = 128 px; a point at the frame center moves LEFT by z * 128
    for (const [z, shift] of [[0.25, 32], [0.5, 64], [1, 128], [2, 256]] as const) {
      const p = projectPoint(layerView(cam, z, frame), frame, { x: 640, y: 360 });
      expect(p.x).toBeCloseTo(640 - shift, 9);
      expect(p.y).toBeCloseTo(360, 9);
    }
  });

  it('far layers move less than near layers (the parallax)', () => {
    const at = (z: number) => projectPoint(layerView(cam, z, frame), frame, { x: 640, y: 360 }).x;
    expect(640 - at(0.2)).toBeLessThan(640 - at(1));
    expect(640 - at(1)).toBeLessThan(640 - at(1.8));
  });

  it('scales as zoom^z about the frame center', () => {
    const v = layerView({ x: 0, y: 0, zoom: 4, rotDeg: 0 }, 0.5, frame);
    expect(v.scale).toBeCloseTo(2, 12);
    expect(projectPoint(v, frame, { x: 740, y: 360 }).x).toBeCloseTo(640 + 100 * 2, 9);
  });

  it('rolls by min(z, 1) * rotDeg', () => {
    expect(layerView({ x: 0, y: 0, zoom: 1, rotDeg: 20 }, 0.5, frame).rotRad).toBeCloseTo((10 * Math.PI) / 180, 12);
    expect(layerView({ x: 0, y: 0, zoom: 1, rotDeg: 20 }, 3, frame).rotRad).toBeCloseTo((20 * Math.PI) / 180, 12);
  });
});
