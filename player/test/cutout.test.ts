import { describe, expect, it } from 'vitest';
import { applyMask, discFalloff, discVisibility, lumaKey, maskVisibility, regionOf } from '../src/render/cutout.ts';

const px = (...rgba: number[][]) => new Uint8ClampedArray(rgba.flat());

describe('the luma key', () => {
  it('makes black see-through and a lit pixel as visible as its brightest channel, its colour divided back', () => {
    const d = px([0, 0, 0, 255], [255, 255, 255, 255], [64, 32, 0, 255]);
    lumaKey(d);
    expect([...d]).toEqual([0, 0, 0, 0, 255, 255, 255, 255, 255, 128, 0, 64]);
  });

  it('replaces the picture\'s own alpha: the faded edge of a glow is as visible as it is bright (the pulsar of scene 3 is solid)', () => {
    // a bright blue pixel the picture made nearly see-through, a dim one it made opaque, and a see-through one (no colour under it)
    const d = px([87, 146, 255, 45], [32, 48, 64, 255], [0, 0, 0, 0]);
    lumaKey(d);
    expect([...d]).toEqual([87, 146, 255, 255, 128, 191, 255, 64, 0, 0, 0, 0]);
  });

  it('keeps a body solid where its mask is white, however dark the body is: the eject sphere of scene 4 is opaque', () => {
    const d = px([10, 12, 20, 255], [0, 0, 0, 255], [40, 20, 10, 255]);
    lumaKey(d, new Uint8ClampedArray([255, 255, 0]));
    // inside the mask: fully visible, the colour as it is; outside it: the luma key alone
    expect([...d.slice(0, 8)]).toEqual([10, 12, 20, 255, 0, 0, 0, 255]);
    expect(d[11]).toBe(40);
  });
});

describe('the mask', () => {
  it('reads a mask picture as its brightness times its alpha', () => {
    expect([...maskVisibility(px([255, 255, 255, 255], [0, 0, 0, 255], [255, 255, 255, 0], [255, 0, 0, 255]))]).toEqual([255, 0, 0, 76]);
  });

  it('without the key, scales each pixel\'s alpha by the mask and leaves its colour', () => {
    const d = px([200, 100, 50, 255], [200, 100, 50, 255]);
    applyMask(d, new Uint8ClampedArray([255, 51]));
    expect([...d]).toEqual([200, 100, 50, 255, 200, 100, 50, 51]);
  });

  it('as a disc: whole out to r, a smooth fall over the feather, nothing past it', () => {
    expect(discFalloff(0.1, 0.2, 0.05)).toBe(1);
    expect(discFalloff(0.2, 0.2, 0.05)).toBe(1);
    expect(discFalloff(0.225, 0.2, 0.05)).toBeCloseTo(0.5, 9);
    expect(discFalloff(0.25, 0.2, 0.05)).toBe(0);
    expect(discFalloff(0.21, 0.2, 0)).toBe(0);
    // a 4 x 2 buffer over the whole of a 2:1 picture, a disc in its middle of radius 0.4 picture heights: the middle two columns
    const v = discVisibility({ cx: 0.5, cy: 0.5, r: 0.4 }, { x: 0, y: 0, w: 1, h: 1 }, 4, 2, 2);
    expect([...v]).toEqual([0, 255, 255, 0, 0, 255, 255, 0]);
  });

  it('needs only the square around a disc when nothing else cuts the picture', () => {
    const close = (r: { x: number; y: number; w: number; h: number }, want: [number, number, number, number]) => [r.x, r.y, r.w, r.h].forEach((v, i) => expect(v).toBeCloseTo(want[i]!, 9));
    close(regionOf({ mask: { circle: { cx: 0.5, cy: 0.5, r: 0.1, feather: 0.05 } } }, 16 / 9), [0.5 - 0.15 / (16 / 9), 0.35, 0.3 / (16 / 9), 0.3]);
    expect(regionOf({ key: 'luma', mask: { circle: { cx: 0.5, cy: 0.5, r: 0.1 } } }, 16 / 9)).toEqual({ x: 0, y: 0, w: 1, h: 1 });
    expect(regionOf({ mask: { src: 'm.png' } }, 1)).toEqual({ x: 0, y: 0, w: 1, h: 1 });
    // clipped to the picture
    close(regionOf({ mask: { circle: { cx: 0, cy: 1, r: 0.2 } } }, 1), [0, 0.8, 0.2, 0.2]);
  });
});
