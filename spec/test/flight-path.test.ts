import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  FLIGHT_TOLERANCE,
  FlightFramesSchema,
  FlightKeysSchema,
  flightFit,
  flightFrameAt,
  flightKeysArtifact,
  flightKeysAt,
  flightKeysDataUrl,
  flightKeysFromJson,
  flightKeysFromSrc,
  flightSampler,
  parseFlightFrames,
  sampleFlightKeys,
  sha256Hex,
  simplifyFlight,
  type FlightFrame,
  type FlightFrames,
  type FlightKeys,
} from '../src/index.ts';

const frame = (t: number, z = 0) => ({ t, eye: [0, 6, z] as [number, number, number], look: [0, 6, z - 1] as [number, number, number], fovDeg: 58.7 });
const path = (frames: FlightFrame[] = [frame(0), frame(1 / 30, -0.1), frame(2 / 30, -0.2)]): FlightFrames => ({ version: 1, scene: 'island', fps: 30, frames });

describe('flight frames', () => {
  it('accepts a plain path, with and without a lens shift', () => {
    expect(parseFlightFrames(path()).frames).toHaveLength(3);
    const shifted = path([{ ...frame(0), shiftY: -0.04 }]);
    expect(parseFlightFrames(shifted).frames[0]!.shiftY).toBe(-0.04);
  });

  it('refuses what a renderer could not fly', () => {
    const passes = (p: unknown) => FlightFramesSchema.safeParse(p).success;
    expect(passes({ ...path(), version: 2 })).toBe(false);
    expect(passes({ ...path(), fps: 0 })).toBe(false);
    expect(passes({ ...path(), frames: [] })).toBe(false);
    expect(passes({ ...path(), scene: 'Island 7' })).toBe(false);
    expect(passes({ ...path(), scene: 'sphere' })).toBe(false); // not a scene that flies a camera path (FLIGHT_SCENES)
    expect(passes({ ...path(), extra: 1 })).toBe(false);
    expect(passes(path([{ ...frame(0), fovDeg: 180 }]))).toBe(false);
    expect(passes(path([{ ...frame(0), eye: [0, Number.NaN, 0] }]))).toBe(false);
    expect(passes(path([{ ...frame(0), roll: 0 } as never]))).toBe(false);
  });

  it('says which frame is wrong and why', () => {
    expect(() => parseFlightFrames(path([frame(0), frame(0)]))).toThrow(/frames\.1\.t: t must grow/);
    expect(() => parseFlightFrames(path([{ ...frame(0), look: [0, 6, 0] }]))).toThrow(/look is the eye itself/);
    expect(() => parseFlightFrames(path([{ ...frame(0), look: [0, 0, 0] }]))).toThrow(/straight up or down/);
  });

  it('finds the frame on screen at a time', () => {
    const p = path();
    expect(flightFrameAt(p, -1).t).toBe(0);
    expect(flightFrameAt(p, 0.04).t).toBeCloseTo(1 / 30);
    expect(flightFrameAt(p, 2 / 30).t).toBeCloseTo(2 / 30);
    expect(flightFrameAt(p, 9).t).toBeCloseTo(2 / 30);
  });
});

const keys: FlightKeys = {
  version: 1,
  scene: 'island',
  interpolation: 'hermite',
  keys: [
    { at: 0, eye: [0, 100, 0], look: [0, 0, -1000] },
    { at: 2, eye: [200, 150, -300], look: [100, 0, -1500] },
    { at: 5, eye: [500, 400, -600], look: [300, 0, -2000], fovDeg: 40 },
    { at: 6, eye: [520, 420, -700], look: [300, 0, -2100], ease: 'inOutSine' },
    { at: 9, eye: [800, 900, -900], look: [400, 0, -2400] },
  ],
};

describe('flight keys', () => {
  it('passes through every key and holds the ends', () => {
    const at = flightSampler(keys, 30);
    for (const k of keys.keys) {
      const p = at(k.at);
      p.eye.forEach((v, i) => expect(v).toBeCloseTo(k.eye[i]!, 9));
      p.look.forEach((v, i) => expect(v).toBeCloseTo(k.look[i]!, 9));
    }
    expect(at(-1).eye).toEqual([0, 100, 0]);
    expect(at(20).eye).toEqual([800, 900, -900]);
  });

  it('holds the lens: the first named one before it, the last named one after it, linear between', () => {
    const at = flightSampler(keys, 30);
    expect(at(0).fovDeg).toBe(40);
    expect(at(5.5).fovDeg).toBe(40);
    expect(at(8).fovDeg).toBe(40);
    const none = flightSampler({ keys: keys.keys.map(({ fovDeg: _f, ...k }) => k) }, 33);
    expect(none(3).fovDeg).toBe(33);
    const two = flightSampler({ keys: [{ ...keys.keys[0]!, fovDeg: 20 }, { ...keys.keys[1]!, fovDeg: 40 }] }, 33);
    expect(two(1).fovDeg).toBeCloseTo(30, 9);
  });

  it('starts and stops without a jolt (zero end slopes) and is C1 at an inner key', () => {
    const at = flightSampler(keys, 30);
    const v = (t: number, d = 1e-5) => (at(t + d).eye[0] - at(t - d).eye[0]) / (2 * d);
    expect(Math.abs((at(1e-4).eye[0] - at(0).eye[0]) / 1e-4)).toBeLessThan(0.1);
    expect(v(2 - 1e-4)).toBeCloseTo(v(2 + 1e-4), 1);
  });

  it('the ease warps the span it starts: inOutSine stops the camera at both ends of it', () => {
    const at = flightSampler(keys, 30);
    const d = 1e-4;
    expect(Math.abs(at(6 - d).eye[0] - at(6).eye[0]) / d).toBeGreaterThan(1);
    expect(Math.abs(at(6 + d).eye[0] - at(6).eye[0]) / d).toBeLessThan(0.1);
  });

  it('is a pure function of the keys and the second', () => {
    expect(flightKeysAt(keys, 3.3, 30)).toEqual(flightKeysAt(structuredClone(keys), 3.3, 30));
  });

  it('refuses times that do not rise, a path of one key, an eye on its aim', () => {
    const bad = structuredClone(keys);
    bad.keys[2]!.at = 2;
    expect(FlightKeysSchema.safeParse(bad).success).toBe(false);
    expect(FlightKeysSchema.safeParse({ ...keys, keys: [keys.keys[0]] }).success).toBe(false);
    const onAim = structuredClone(keys);
    onAim.keys[1]!.look = [...onAim.keys[1]!.eye];
    expect(FlightKeysSchema.safeParse(onAim).success).toBe(false);
    expect(FlightKeysSchema.safeParse(keys).success).toBe(true);
  });

  it('samples into the per-frame form', () => {
    const frames = sampleFlightKeys(keys, 24, 30);
    expect(FlightFramesSchema.parse(frames)).toEqual(frames);
    expect(frames.frames).toHaveLength(9 * 24 + 1);
    expect(frames.frames[24]!.t).toBe(1);
  });
});

describe('simplifyFlight', () => {
  it('turns a sampled path back into fewer keys that match every frame within the tolerance', () => {
    const frames = sampleFlightKeys(keys, 60, 30);
    const back = simplifyFlight(frames);
    expect(FlightKeysSchema.parse(back)).toEqual(back);
    expect(back.keys.length).toBeLessThan(frames.frames.length / 4);
    expect(flightFit(back, frames)).toBeLessThanOrEqual(1);
    expect(back.keys[0]!.at).toBe(0);
    expect(back.keys.at(-1)!.at).toBe(9);
  });

  it('keeps a straight line at constant speed down to its two ends, and leaves a fixed lens out', () => {
    const line: FlightFrames = {
      version: 1,
      scene: 'city',
      fps: 30,
      frames: Array.from({ length: 61 }, (_, i) => ({ t: i / 30, eye: [i, 50, 0], look: [i, 0, -100], fovDeg: 35 })),
    };
    const back = simplifyFlight(line);
    // a Hermite curve with zero end slopes is not a constant-speed line, so the ends need a few keys more than two
    expect(back.keys.length).toBeLessThan(12);
    expect(back.keys.every((k) => k.fovDeg === undefined)).toBe(true);
    expect(flightFit(back, line)).toBeLessThanOrEqual(1);
  });

  it('a tighter tolerance keeps more keys', () => {
    const frames = sampleFlightKeys(keys, 60, 30);
    const loose = simplifyFlight(frames, { ...FLIGHT_TOLERANCE, eyeShare: 0.05, aimDeg: 2 });
    const tight = simplifyFlight(frames, { ...FLIGHT_TOLERANCE, eyeShare: 0.001, aimDeg: 0.05 });
    expect(tight.keys.length).toBeGreaterThan(loose.keys.length);
  });

  it('a single frame becomes a hold', () => {
    const one: FlightFrames = { version: 1, scene: 'island', fps: 24, frames: [{ t: 0, eye: [0, 1, 0], look: [0, 0, -1], fovDeg: 30 }] };
    const back = simplifyFlight(one);
    expect(back.keys).toHaveLength(2);
    expect(FlightKeysSchema.safeParse(back).success).toBe(true);
  });

  it('flightKeysFromJson takes either form', () => {
    expect(flightKeysFromJson(keys)).toEqual(keys);
    const frames = sampleFlightKeys(keys, 30, 30);
    expect(flightKeysFromJson(frames).keys.length).toBeGreaterThan(1);
  });
});

describe('data URL', () => {
  it('round-trips, stays readable and hashes the JSON text', () => {
    const src = flightKeysDataUrl(keys);
    expect(src.startsWith('data:application/json,{"version":1')).toBe(true);
    expect(flightKeysFromSrc(src)).toEqual(keys);
    const art = flightKeysArtifact(keys);
    expect(art.sha256).toBe(sha256Hex(JSON.stringify(keys)));
    expect(art.bytes).toBe(JSON.stringify(keys).length);
    expect(flightKeysFromSrc('media/path.json')).toBeNull();
  });

  it('a fetch reads it back', async () => {
    const res = await fetch(flightKeysDataUrl(keys));
    expect(await res.json()).toEqual(keys);
  });
});

describe('the two forms on disk', () => {
  it('the film\'s island flight (island/flights/film.json, frames with a lens shift) is a path of frames, and reads as keys', () => {
    const json: unknown = JSON.parse(readFileSync(new URL('../../island/flights/film.json', import.meta.url), 'utf8'));
    const frames = parseFlightFrames(json);
    expect(frames.frames).toHaveLength(900);
    const keys = flightKeysFromJson(json);
    expect(FlightKeysSchema.safeParse(keys).success).toBe(true);
    expect(flightFit(keys, frames)).toBeLessThanOrEqual(1);
  });
});
