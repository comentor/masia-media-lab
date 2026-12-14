import { describe, expect, it } from 'vitest';
import { flightFrameAt, flightPathSchema, parseFlightPath, type FlightFrame, type FlightPath } from '../src/index.ts';

const frame = (t: number, z = 0) => ({ t, eye: [0, 6, z] as [number, number, number], look: [0, 6, z - 1] as [number, number, number], fovDeg: 58.7 });
const path = (frames: FlightFrame[] = [frame(0), frame(1 / 30, -0.1), frame(2 / 30, -0.2)]): FlightPath => ({ version: 1, scene: 'island', fps: 30, frames });

describe('flight path', () => {
  it('accepts a plain path, with and without a lens shift', () => {
    expect(parseFlightPath(path()).frames).toHaveLength(3);
    const shifted = path([{ ...frame(0), shiftY: -0.04 }]);
    expect(parseFlightPath(shifted).frames[0]!.shiftY).toBe(-0.04);
  });

  it('refuses what a renderer could not fly', () => {
    const passes = (p: unknown) => flightPathSchema.safeParse(p).success;
    expect(passes({ ...path(), version: 2 })).toBe(false);
    expect(passes({ ...path(), fps: 0 })).toBe(false);
    expect(passes({ ...path(), frames: [] })).toBe(false);
    expect(passes({ ...path(), scene: 'Island 7' })).toBe(false);
    expect(passes({ ...path(), extra: 1 })).toBe(false);
    expect(passes(path([{ ...frame(0), fovDeg: 180 }]))).toBe(false);
    expect(passes(path([{ ...frame(0), eye: [0, Number.NaN, 0] }]))).toBe(false);
    expect(passes(path([{ ...frame(0), roll: 0 } as never]))).toBe(false);
  });

  it('says which frame is wrong and why', () => {
    expect(() => parseFlightPath(path([frame(0), frame(0)]))).toThrow(/frames\.1\.t: t must grow/);
    expect(() => parseFlightPath(path([{ ...frame(0), look: [0, 6, 0] }]))).toThrow(/look is the eye itself/);
    expect(() => parseFlightPath(path([{ ...frame(0), look: [0, 0, 0] }]))).toThrow(/straight up or down/);
  });

  it('finds the frame on screen at a time', () => {
    const p = path();
    expect(flightFrameAt(p, -1).t).toBe(0);
    expect(flightFrameAt(p, 0.04).t).toBeCloseTo(1 / 30);
    expect(flightFrameAt(p, 2 / 30).t).toBeCloseTo(2 / 30);
    expect(flightFrameAt(p, 9).t).toBeCloseTo(2 / 30);
  });
});
