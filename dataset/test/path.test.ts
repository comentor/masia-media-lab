import { describe, expect, it } from 'vitest';
import { K0_R } from '@masia-media-lab/city/params';
import { mulberry32 } from '@masia-media-lab/city/rng';
import { len, sub, type Vec3 } from '@masia-media-lab/city/vec3';
import { cityShotWorld } from '../src/city-world.ts';
import { FPS, pathSeedOf, worldSeedOf } from '../src/format.ts';
import { islandShotWorld } from '../src/island-world.ts';
import { checkPath, clipCameras, moveAt, moveBounds, planPath, type Move, type PathWorld } from '../src/path.ts';

/**
 * The camera path, in node: a seed is a path, two seeds are two paths, and every accepted path keeps the world's margin
 * from the geometry, checked again here with the world's full clearance (no culling) and far denser than the planner looks.
 */
const FRAMES = 16;
const city = cityShotWorld(worldSeedOf(1, 'city', 0));
const city2 = cityShotWorld(worldSeedOf(1, 'city', 1));
const island = islandShotWorld(worldSeedOf(1, 'island', 0));
type World = PathWorld & { sample: Parameters<typeof planPath>[2] };
const plan = (w: World, seed: number, frames = FRAMES) => planPath(w, mulberry32(seed), w.sample, frames, FPS);
const eyes = (m: Move, frames = FRAMES): Vec3[] => Array.from({ length: frames }, (_, i) => moveAt(m, i / FPS).eye);
/** The same world without its culled clearance: every body counts. */
const full = (w: PathWorld): PathWorld => ({ ...w, clearanceFor: undefined });

describe('seeds', () => {
  it('derives every clip its own world seed in 1..1e6, not in a progression', () => {
    const seeds = Array.from({ length: 200 }, (_, i) => worldSeedOf(1, 'city', i));
    for (const s of seeds) expect(s >= 1 && s <= 1_000_000 && Number.isInteger(s)).toBe(true);
    expect(new Set(seeds).size).toBe(seeds.length);
    const steps = new Set(seeds.slice(1).map((s, i) => (s - (seeds[i] as number) + 1_000_000) % 1_000_000));
    expect(steps.size).toBeGreaterThan(190);
    expect(worldSeedOf(1, 'city', 5)).toBe(worldSeedOf(1, 'city', 5));
    expect(worldSeedOf(1, 'city', 5)).not.toBe(worldSeedOf(1, 'island', 5));
    expect(worldSeedOf(1, 'city', 5)).not.toBe(worldSeedOf(2, 'city', 5));
  });

  it('gives paths their own stream, apart from the world seed', () => {
    const seeds = Array.from({ length: 500 }, (_, i) => pathSeedOf(1, 'island', i));
    expect(new Set(seeds).size).toBe(seeds.length);
    expect(pathSeedOf(1, 'city', 0)).not.toBe(worldSeedOf(1, 'city', 0) - 1);
  });
});

describe('a seed is a path', () => {
  it('draws the same path from the same seed, attempts included', () => {
    for (const w of [city, island] as World[]) {
      const a = plan(w, 12345);
      const b = plan(w, 12345);
      expect(b.move).toEqual(a.move);
      expect(b.attempts).toBe(a.attempts);
      expect(clipCameras(w, b.move, FRAMES, FPS)).toEqual(clipCameras(w, a.move, FRAMES, FPS));
    }
  });

  it('draws different trajectories from different seeds', () => {
    for (const w of [city, island] as World[]) {
      const paths = Array.from({ length: 12 }, (_, k) => eyes(plan(w, pathSeedOf(1, 'city', k)).move));
      for (let a = 0; a < paths.length; a += 1) {
        for (let b = a + 1; b < paths.length; b += 1) {
          const apart = Math.max(...(paths[a] as Vec3[]).map((e, i) => len(sub(e, (paths[b] as Vec3[])[i] as Vec3))));
          expect(apart).toBeGreaterThan(1);
        }
      }
    }
  });
});

describe('a path keeps clear of the geometry', () => {
  /** Every accepted path, checked with the full clearance at its frames and at 32 points between every two frames. */
  function keepsClear(w: World, seeds: readonly number[]): number {
    let least = Infinity;
    for (const seed of seeds) {
      const p = plan(w, seed);
      expect(checkPath(full(w), p.move, FRAMES, FPS).ok).toBe(true);
      const steps = (FRAMES - 1) * 32;
      for (let k = 0; k <= steps; k += 1) {
        const c = w.clearance(moveAt(p.move, ((FRAMES - 1) / FPS) * (k / steps)).eye);
        least = Math.min(least, c);
        expect(c).toBeGreaterThanOrEqual(w.margin);
      }
      for (const cam of clipCameras(w, p.move, FRAMES, FPS)) {
        expect(cam.near).toBeLessThan(cam.clearanceM);
        expect(cam.far).toBeGreaterThan(cam.near);
      }
      const { centre, radius } = moveBounds(p.move, FRAMES, FPS);
      for (const e of eyes(p.move)) expect(len(sub(e, centre))).toBeLessThanOrEqual(radius);
    }
    return least;
  }

  it('in the city, for 40 seeds over two cities', () => {
    const seeds = Array.from({ length: 20 }, (_, k) => pathSeedOf(9, 'city', k));
    expect(keepsClear(city as World, seeds)).toBeGreaterThanOrEqual(city.margin);
    expect(keepsClear(city2 as World, seeds)).toBeGreaterThanOrEqual(city2.margin);
  });

  it('over the island, for 25 seeds', () => {
    const seeds = Array.from({ length: 25 }, (_, k) => pathSeedOf(9, 'island', k));
    expect(keepsClear(island as World, seeds)).toBeGreaterThanOrEqual(island.margin);
  });

  it('refuses a route that crosses a body between two frames that are both clear', () => {
    // one ball of radius 10 at the origin; frame 0 is 30 m east of it, frame 1 30 m west: both clear, the chord through it
    const ball: PathWorld = { clearance: (p) => len(p) - 10, margin: 1, planes: () => ({ near: 1, far: 100 }), fovDeg: 40 };
    const move: Move = {
      kind: 'truck', subject: 'test', focus: [0, 0, 0], distance0: 30, azimuth0: 0, elevation0: 0,
      azimuthRate: 0, elevationRate: 0, distanceRate: 0, truck: [-60 * FPS, 0, 0], pan: [0, 0, 0],
    };
    const r = checkPath(ball, move, 2, FPS);
    expect(r.ok).toBe(false);
    expect(r.reason).toMatch(/between frames 0 and 1/);
    // the same move, slow enough to stay 1 m clear of the ball at its nearest, passes
    expect(checkPath(ball, { ...move, truck: [-1, 0, 0], focus: [0, 0, 12] }, 2, FPS).ok).toBe(true);
  });

  it('refuses an eye inside a body', () => {
    const move: Move = {
      kind: 'orbit', subject: 'test', focus: city.city.hero.center, distance0: 0.5 * K0_R, azimuth0: 0, elevation0: 0,
      azimuthRate: 0.1, elevationRate: 0, distanceRate: 0, truck: [0, 0, 0], pan: [0, 0, 0],
    };
    expect(checkPath(city, move, 4, FPS).reason).toMatch(/frame 0/);
  });
});
