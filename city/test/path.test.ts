import { flightFit, flightSampler } from '@masia-media-lab/spec';
import { describe, expect, it } from 'vitest';
import { MIN_CLEARANCE_M } from '../src/clearance';
import { FOV_DEG, MINI_FLIGHT } from '../src/flight';
import { cityGround, flightFrames, flightKeysOf, pathCameras, pathLow } from '../src/path';

const { path, obstacles } = cityGround(1, MINI_FLIGHT);
const keys = flightKeysOf(path);

describe('a camera path through the city', () => {
  it('reads the miniature as keys that keep every frame within the tolerance', () => {
    const frames = flightFrames(path);
    expect(frames.frames).toHaveLength(Math.round(path.seconds * 24) + 1);
    expect(keys.keys.length).toBeGreaterThan(4);
    expect(keys.keys.length).toBeLessThan(frames.frames.length / 2);
    expect(flightFit(keys, frames)).toBeLessThanOrEqual(1);
  });

  it('flies the keys as written, with the flight lens and a rung read from the aim distance', () => {
    const camera = pathCameras(path, keys);
    const at = flightSampler(keys, FOV_DEG);
    for (const t of [0, 1.5, 3, 4.5, path.seconds]) {
      const cam = camera(t);
      expect(cam.position).toEqual(at(t).eye);
      expect(cam.target).toEqual(at(t).look);
      expect(cam.fovDeg).toBe(FOV_DEG);
      expect(cam.near).toBeLessThan(cam.far);
      expect(cam.rung).toBeGreaterThanOrEqual(0);
      expect(cam.rung).toBeLessThanOrEqual(path.rungs.length);
    }
  });

  it('finds where a path comes closest to a surface: the own flight keeps the floor, a key inside a home does not', () => {
    const low = pathLow(obstacles, keys);
    expect(low.clearanceM).toBeGreaterThanOrEqual(MIN_CLEARANCE_M - 0.5);
    const i = 1;
    const k = keys.keys[i]!;
    const sunk = { ...keys, keys: keys.keys.map((key, j) => (j === i ? { ...key, eye: [...k.look] as [number, number, number] } : key)) };
    const hit = pathLow(obstacles, sunk);
    expect(hit.clearanceM).toBeLessThan(MIN_CLEARANCE_M);
    expect(Math.abs(hit.t - k.at)).toBeLessThan(0.5);
  });
});
