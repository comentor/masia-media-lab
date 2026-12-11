import { describe, expect, it } from 'vitest';
import { applyLayerView, IDENTITY_CAMERA, layerView, parallaxFactor, projectPoint, sampleCamera, type CameraKey } from '../src/engine.ts';

/**
 * The camera model is defined by `@masia-media-lab/spec`; these tests pin the behavior the player depends on (so a change in the
 * spec shows up here) and test the one piece the player adds: the Canvas transform.
 */
const cam = (keys: CameraKey[]) => ({ keys });
const keys: CameraKey[] = [
  { tMs: 0, x: 0, y: 0, zoom: 1, ease: 'linear' },
  { tMs: 1000, x: 0.2, y: -0.1, zoom: 4, rotDeg: 10, ease: 'linear' },
  { tMs: 3000, x: 0.2, y: -0.1, zoom: 4, rotDeg: 10 },
];

describe('camera keyframes', () => {
  it('is the identity with no keys, and holds before the first and after the last key', () => {
    expect(sampleCamera(cam([]), 500)).toEqual(IDENTITY_CAMERA);
    expect(sampleCamera(cam(keys), -100)).toEqual({ x: 0, y: 0, zoom: 1, rotDeg: 0 });
    expect(sampleCamera(cam(keys), 9999)).toEqual({ x: 0.2, y: -0.1, zoom: 4, rotDeg: 10 });
  });

  it('interpolates pan and roll linearly and zoom geometrically', () => {
    const mid = sampleCamera(cam(keys), 500);
    expect(mid.x).toBeCloseTo(0.1, 12);
    expect(mid.y).toBeCloseTo(-0.05, 12);
    expect(mid.rotDeg).toBeCloseTo(5, 12);
    expect(mid.zoom).toBeCloseTo(2, 12); // sqrt(1 * 4), not the arithmetic 2.5
  });

  it('eases the segment that STARTS at a key, with the three named curves', () => {
    const at = (ease: CameraKey['ease'], t: number) =>
      sampleCamera(cam([{ tMs: 0, x: 0, y: 0, zoom: 1, ease }, { tMs: 1000, x: 1, y: 0, zoom: 1 }]), t).x;
    expect(at('outCubic', 500)).toBeCloseTo(0.875, 12); // 1 - 0.5^3
    expect(at('inOutSine', 500)).toBeCloseTo(0.5, 12);
    expect(at('inOutSine', 250)).toBeCloseTo((1 - Math.cos(Math.PI * 0.25)) / 2, 12);
    expect(at('linear', 250)).toBeCloseTo(0.25, 12);
  });

  it('is linear when a key names no ease', () => {
    expect(sampleCamera(cam([{ tMs: 0, x: 0, y: 0, zoom: 1 }, { tMs: 1000, x: 1, y: 0, zoom: 1 }]), 250).x).toBeCloseTo(0.25, 12);
  });

  it('is a pure function of its inputs (no mutation, same answer twice)', () => {
    const c = cam(keys);
    const before = JSON.stringify(c);
    expect(sampleCamera(c, 700)).toEqual(sampleCamera(c, 700));
    expect(JSON.stringify(c)).toBe(before);
  });
});

describe('parallax by z', () => {
  const frame = { w: 1280, h: 720 };
  const cam1 = { x: 0.1, y: 0, zoom: 1, rotDeg: 0 };
  const layer = (z: number, kind: 'image' | 'text' = 'image') => ({ kind, z });

  it('z = 0 is the focal plane: it follows the camera 1:1', () => {
    expect(parallaxFactor(0)).toBe(1);
    const v = layerView(cam1, layer(0));
    expect(v.dx).toBeCloseTo(-0.1, 12);
    expect(projectPoint(v, frame, { x: 640, y: 360 }).x).toBeCloseTo(640 - 128, 9);
  });

  it('far layers (larger z) move less, near layers (negative z) more', () => {
    const shift = (z: number) => 640 - projectPoint(layerView(cam1, layer(z)), frame, { x: 640, y: 360 }).x;
    expect(shift(8)).toBeCloseTo(128 / 9, 9);
    expect(shift(1)).toBeCloseTo(64, 9);
    expect(shift(8)).toBeLessThan(shift(1));
    expect(shift(1)).toBeLessThan(shift(0));
    expect(shift(0)).toBeLessThan(shift(-0.2));
  });

  it('text layers ignore the camera', () => {
    const v = layerView({ x: 0.5, y: 0.5, zoom: 3, rotDeg: 30 }, layer(0, 'text'));
    expect(v).toEqual({ dx: 0, dy: 0, scale: 1, rotDeg: 0 });
    expect(projectPoint(v, frame, { x: 100, y: 200 })).toEqual({ x: 100, y: 200 });
  });

  it('zoom scales a layer by 1 + (zoom - 1) * p about the frame centre', () => {
    const v = layerView({ x: 0, y: 0, zoom: 3, rotDeg: 0 }, layer(1));
    expect(v.scale).toBeCloseTo(2, 12); // p = 0.5
    expect(projectPoint(v, frame, { x: 740, y: 360 }).x).toBeCloseTo(640 + 100 * 2, 9);
  });
});

/** A recording 2D transform: enough of the Canvas API to compare `applyLayerView` with `projectPoint`. */
function matrixRecorder() {
  let m = [1, 0, 0, 1, 0, 0]; // a b c d e f
  const mul = (n: number[]) => {
    const [a, b, c, d, e, f] = m as [number, number, number, number, number, number];
    const [na, nb, nc, nd, ne, nf] = n as [number, number, number, number, number, number];
    m = [a * na + c * nb, b * na + d * nb, a * nc + c * nd, b * nc + d * nd, a * ne + c * nf + e, b * ne + d * nf + f];
  };
  return {
    translate: (x: number, y: number) => mul([1, 0, 0, 1, x, y]),
    rotate: (r: number) => mul([Math.cos(r), Math.sin(r), -Math.sin(r), Math.cos(r), 0, 0]),
    scale: (x: number, y: number) => mul([x, 0, 0, y, 0, 0]),
    apply: (p: { x: number; y: number }) => ({ x: m[0]! * p.x + m[2]! * p.y + m[4]!, y: m[1]! * p.x + m[3]! * p.y + m[5]! }),
  };
}

describe('applyLayerView', () => {
  const frame = { w: 1280, h: 720 };
  it('moves points exactly where projectPoint says, for any camera and depth', () => {
    for (const state of [{ x: 0.1, y: -0.05, zoom: 1.4, rotDeg: 7 }, { x: -0.2, y: 0.1, zoom: 0.8, rotDeg: -20 }, IDENTITY_CAMERA]) {
      for (const z of [-0.2, 0, 0.5, 4, 8]) {
        const view = layerView(state, { kind: 'procedural', z });
        const rec = matrixRecorder();
        applyLayerView(rec, view, frame);
        for (const p of [{ x: 0, y: 0 }, { x: 640, y: 360 }, { x: 1000, y: 100 }]) {
          const a = rec.apply(p);
          const b = projectPoint(view, frame, p);
          expect(a.x).toBeCloseTo(b.x, 9);
          expect(a.y).toBeCloseTo(b.y, 9);
        }
      }
    }
  });

  it('leaves the context untouched for an identity view', () => {
    const calls: string[] = [];
    applyLayerView(
      { translate: (x, y) => calls.push(`t${x},${y}`), rotate: () => calls.push('r'), scale: () => calls.push('s') },
      { dx: 0, dy: 0, scale: 1, rotDeg: 0 },
      frame,
    );
    expect(calls).toEqual(['t640,360', 't-640,-360']);
  });
});
