import { describe, expect, it } from 'vitest';
import {
  DEPTH_CODE_MAX, DEPTH_CODE_MIN, DEPTH_CODE_NONE, ID, ID_LEGEND, ID_OF_OBJECT, ID_PALETTE, NORMAL_CODE_ZERO,
  decodeDepth, decodeNormalComponent, depthRelativeStep, encodeDepth, encodeNormalComponent, intrinsicsOf,
  project, unproject,
} from '../src/pack';
import { decodePng, encodeGray16, encodeIndexed8, encodeRgb16, toBigEndian } from '../src/png';
import { FLIGHT_FOCAL_MM, FOV_DEG, flightPath } from '../src/flight';
import { buildCity } from '../src/city';
import { cityRungs } from '../src/rungs';

/**
 * The half of the control pack that is arithmetic: what the encodings cost, what the legend promises, and whether the
 * camera maths round-trips. No browser, no GL, no files — `control-pack.test.ts` is where the pixels are judged.
 */

/** The two extremes the flight actually asks for: the first frame's near plane and the last frame's far plane (the 40 s zoom-out ends 450 km out). */
const path = flightPath(cityRungs(buildCity(1)));
const NEAR_FIRST = path.cameraAt(0).near;
const FAR_LAST = path.cameraAt(path.frameTime(path.frames - 1)).far;

describe('depth: logarithmic, 16 bits, with 0 kept for "nothing here"', () => {
  it('spans six orders of magnitude at a constant fraction of z', () => {
    expect(NEAR_FIRST).toBeCloseTo(0.3, 6);
    expect(FAR_LAST).toBeGreaterThan(1_000_000);
    const step = depthRelativeStep(NEAR_FIRST, FAR_LAST);
    // One code is a fixed fraction of z, so a millimetre matters at 40 m and a metre matters at 50 km.
    expect(step).toBeLessThan(2.4e-4);
    expect(step * 41.5).toBeLessThan(0.01); // under a centimetre on the first beat
    expect(step * 50_000).toBeLessThan(12); // under twelve metres on the whole city
    expect(step * 457_000).toBeLessThan(110); // and about a hundred on the last view, the city small in space
  });

  it('round-trips every decade of the flight to within one code', () => {
    const step = depthRelativeStep(NEAR_FIRST, FAR_LAST);
    for (const z of [0.3, 1, 10, 41.5, 300, 850, 8300, 50_000, 151_748, 457_000]) {
      const code = encodeDepth(z, NEAR_FIRST, FAR_LAST);
      expect(code).toBeGreaterThanOrEqual(DEPTH_CODE_MIN);
      expect(code).toBeLessThanOrEqual(DEPTH_CODE_MAX);
      expect(Math.abs(decodeDepth(code, NEAR_FIRST, FAR_LAST) - z) / z).toBeLessThan(step);
    }
  });

  it('the near and far planes themselves are the end codes, exactly', () => {
    expect(encodeDepth(NEAR_FIRST, NEAR_FIRST, FAR_LAST)).toBe(DEPTH_CODE_MIN);
    expect(encodeDepth(FAR_LAST, NEAR_FIRST, FAR_LAST)).toBe(DEPTH_CODE_MAX);
    expect(decodeDepth(DEPTH_CODE_MIN, NEAR_FIRST, FAR_LAST)).toBeCloseTo(NEAR_FIRST, 9);
    expect(decodeDepth(DEPTH_CODE_MAX, NEAR_FIRST, FAR_LAST)).toBeCloseTo(FAR_LAST, 4);
  });

  it('nothing lands on code 0 by accident, and code 0 is not a surface on the eye', () => {
    for (const z of [1e-9, NEAR_FIRST / 1000, NEAR_FIRST, FAR_LAST * 1000, 1e12]) {
      expect(encodeDepth(z, NEAR_FIRST, FAR_LAST)).not.toBe(DEPTH_CODE_NONE);
    }
    for (const bad of [0, -5, Number.NaN, Number.POSITIVE_INFINITY]) expect(encodeDepth(bad, NEAR_FIRST, FAR_LAST)).toBe(DEPTH_CODE_NONE);
    expect(decodeDepth(DEPTH_CODE_NONE, NEAR_FIRST, FAR_LAST)).toBe(0);
  });

  it('linear 16-bit metres, the obvious alternative, would lose the Masia sphere', () => {
    // Why the encoding is logarithmic: the same 65535 codes spread linearly over the far plane.
    const linearStep = FAR_LAST / (DEPTH_CODE_MAX - DEPTH_CODE_MIN);
    expect(linearStep).toBeGreaterThan(2); // metres per code, against a sphere 33.02 m across
    expect(depthRelativeStep(NEAR_FIRST, FAR_LAST) * 41.5).toBeLessThan(linearStep / 200);
  });
});

describe('normals: 16 bits a component, centred so the axes are exact', () => {
  it('-1, 0 and +1 survive the round trip exactly', () => {
    for (const c of [-1, 0, 1]) expect(decodeNormalComponent(encodeNormalComponent(c))).toBe(c);
    expect(encodeNormalComponent(0)).toBe(NORMAL_CODE_ZERO);
  });

  it('every other component comes back within half a step', () => {
    const step = 1 / (NORMAL_CODE_ZERO - 1);
    for (let c = -1; c <= 1; c += 0.0137) {
      expect(Math.abs(decodeNormalComponent(encodeNormalComponent(c)) - c)).toBeLessThanOrEqual(step / 2 + 1e-12);
    }
    expect(step).toBeLessThan(3.1e-5);
  });

  it('a unit vector stays a unit vector to within three steps of length', () => {
    let worst = 0;
    for (let i = 0; i < 400; i += 1) {
      const a = (i * 2.399963229728653) % (2 * Math.PI);
      const y = 1 - (2 * (i + 0.5)) / 400;
      const r = Math.sqrt(1 - y * y);
      const n = [r * Math.cos(a), y, r * Math.sin(a)].map((c) => decodeNormalComponent(encodeNormalComponent(c)));
      worst = Math.max(worst, Math.abs(Math.hypot(...(n as [number, number, number])) - 1));
    }
    expect(worst).toBeLessThan(3 / (NORMAL_CODE_ZERO - 1));
  });
});

describe('the id legend', () => {
  it('is contiguous from 0, unique by name and by id, and 0 is the sky', () => {
    expect(ID_LEGEND.map((e) => e.id)).toEqual(ID_LEGEND.map((_, i) => i));
    expect(new Set(ID_LEGEND.map((e) => e.name)).size).toBe(ID_LEGEND.length);
    expect(ID_LEGEND[0]?.name).toBe('sky');
    expect(ID.sky).toBe(0);
  });

  it('names the bodies the pack promises to separate', () => {
    for (const name of ['sky', 'skin', 'home', 'heart', 'disc', 'hoop', 'avenue'] as const) expect(ID[name]).toBeTypeOf('number');
  });

  it('gives every id a palette entry, and no two the same colour', () => {
    expect(ID_PALETTE).toHaveLength(ID_LEGEND.length);
    expect(new Set(ID_PALETTE).size).toBe(ID_PALETTE.length);
    expect(ID_PALETTE.length).toBeLessThanOrEqual(256); // an indexed PNG has one byte per pixel
  });

  it('classifies only ids that exist', () => {
    for (const [name, id] of Object.entries(ID_OF_OBJECT)) {
      expect(ID_LEGEND[id], `"${name}" maps to id ${id}`).toBeDefined();
      expect(id).toBeGreaterThan(0); // nothing solid may claim the sky
    }
  });
});

describe('the camera: intrinsics and the pixel convention', () => {
  const intr = intrinsicsOf(1280, 720, FOV_DEG);

  it('is the lens the flight says it is', () => {
    expect(intr.focalMm).toBeCloseTo(FLIGHT_FOCAL_MM, 9);
    expect(intr.focalPx).toBeCloseTo(360 / Math.tan((FOV_DEG * Math.PI) / 360), 9);
    expect(intr.principalPointPx).toEqual([640, 360]);
  });

  it('the centre of the image looks straight down -Z', () => {
    const p = unproject(intr, 639.5, 359.5, 100);
    expect(p[0]).toBeCloseTo(0, 9);
    expect(p[1]).toBeCloseTo(0, 9);
    expect(p[2]).toBe(-100);
  });

  it('y runs DOWN the image: a pixel above the centre sees a point above the axis', () => {
    expect(unproject(intr, 639.5, 100, 50)[1]).toBeGreaterThan(0);
    expect(unproject(intr, 639.5, 600, 50)[1]).toBeLessThan(0);
    expect(unproject(intr, 1000, 359.5, 50)[0]).toBeGreaterThan(0);
  });

  it('unproject and project are each other, at every depth', () => {
    for (const [x, y] of [[0, 0], [1279, 719], [640, 360], [37, 512]] as const) {
      for (const z of [0.3, 41.5, 850, 50_000]) {
        const [bx, by] = project(intr, unproject(intr, x, y, z));
        expect(bx).toBeCloseTo(x, 6);
        expect(by).toBeCloseTo(y, 6);
      }
    }
  });
});

describe('the PNG flavours the pack writes', () => {
  const W = 7;
  const H = 5;

  it('16-bit grey keeps the low byte, which an 8-bit codec would drop', () => {
    const samples = Uint16Array.from({ length: W * H }, (_, i) => (i * 9973) % 65536);
    const img = decodePng(encodeGray16(W, H, toBigEndian(samples)));
    expect([img.width, img.height, img.depth, img.channels]).toEqual([W, H, 16, 1]);
    expect([...img.samples]).toEqual([...samples]);
    expect(samples.some((v) => (v & 0xff) !== 0)).toBe(true);
  });

  it('16-bit RGB round-trips three channels a pixel', () => {
    const samples = Uint16Array.from({ length: W * H * 3 }, (_, i) => (i * 40503) % 65536);
    const img = decodePng(encodeRgb16(W, H, toBigEndian(samples)));
    expect([img.depth, img.channels]).toEqual([16, 3]);
    expect([...img.samples]).toEqual([...samples]);
  });

  it('the indexed file stores the id itself, and the palette only decides what a viewer shows', () => {
    const indices = Uint8Array.from({ length: W * H }, (_, i) => i % ID_PALETTE.length);
    const img = decodePng(encodeIndexed8(W, H, indices, ID_PALETTE));
    expect([img.depth, img.channels]).toEqual([8, 1]);
    expect([...img.samples]).toEqual([...indices]);
    expect(img.palette).toEqual([...ID_PALETTE]);
  });

  it('the same samples give the same bytes, every time', () => {
    const samples = Uint16Array.from({ length: W * H }, (_, i) => i * 1000);
    const a = encodeGray16(W, H, toBigEndian(samples));
    const b = encodeGray16(W, H, toBigEndian(samples));
    expect([...a]).toEqual([...b]);
  });

  it('refuses what it cannot write', () => {
    expect(() => encodeIndexed8(W, H, new Uint8Array(W * H), [])).toThrow(/palette/);
    expect(() => decodePng(new Uint8Array(32))).toThrow(/not a PNG/);
  });
});
