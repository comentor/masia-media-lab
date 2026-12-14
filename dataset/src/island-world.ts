/**
 * The island as a world for paired data: its seed builds the demo's world (`buildWorld`, the miniature the viewer and the
 * island's control pack draw), the weld variant of the ground is the one the pack flies by default, and the margin and
 * the near plane follow the island's flight (`MIN_CLEARANCE_M` = 60 m above the ground near the eye; near = half the
 * clearance, 20 to 150 m; far 120 km).
 *
 * Clearance here is a lower bound, not an exact distance: within a ring of `RING_M` around the eye no surface point is
 * higher than the highest grid corner of the cells the ring touches (the mesh interpolates between corners), so the eye's
 * height over that corner, capped at the ring's radius, is at most its distance to the ground.
 *
 * Shots: a point of land seen from 400 m to 5 km at 8 to 40 degrees down, or the whole island from 12 to 30 km at 25 to 55
 * degrees. The eye has to stay over the grid, where there is ground under it.
 */
import { buildWorld, DEFAULT_WORLD, hashGrid, WATER_M, type VariantName } from '@masia-media-lab/island';
import { FAR_M, FOV_DEG, landmarks, MIN_CLEARANCE_M, RING_M, surfaceAt, type FlightGround } from '@masia-media-lab/island/flight';
import type { Vec3 } from '@masia-media-lab/city/vec3';
import { logUniform, uniform, type Framing, type PathWorld, type Rng } from './path.ts';

/** The variant of the ground every clip flies: the weld, as the island's control pack does by default. */
export const ISLAND_WELD: VariantName = 'weld';

export interface IslandShotWorld extends PathWorld {
  readonly ground: FlightGround;
  readonly sample: (rng: Rng) => Framing;
  readonly params: Readonly<Record<string, unknown>>;
  /** The flown heights' hash, first 16 hex digits, as the island's page reports it. */
  readonly identity: string;
}

const deg = (d: number): number => (d * Math.PI) / 180;

export function islandShotWorld(seed: number): IslandShotWorld {
  const world = buildWorld({ ...DEFAULT_WORLD, seed });
  const { w, h, cellM } = world.opts;
  const ground: FlightGround = { w, h, cellM, height: world.height[ISLAND_WELD].data, mask: world.mask.data, centre: world.centre };
  const height = ground.height;
  // grid point (x, y) sits at ((x - (w - 1) / 2) cellM, (y - (h - 1) / 2) cellM) on the scene's x and z, in metres
  const halfX = ((w - 1) / 2) * cellM;
  const halfZ = ((h - 1) / 2) * cellM;
  const land: number[] = [];
  for (let i = 0; i < w * h; i += 1) if ((ground.mask[i] as number) > 0.5) land.push(i);
  const { centroid } = landmarks(ground);
  const centroidXZ: [number, number] = [(centroid[0] - (w - 1) / 2) * cellM, (centroid[1] - (h - 1) / 2) * cellM];

  /** The highest grid corner of every cell within `r` of (x, z), and the sea: nothing of the surface within `r` is higher. */
  const highestWithin = (x: number, z: number, r: number): number => {
    const fx = x / cellM + (w - 1) / 2;
    const fy = z / cellM + (h - 1) / 2;
    // a point within r lies in a cell whose corners are within r + one cell diagonal
    const reach = r / cellM + Math.SQRT2;
    const x0 = Math.max(0, Math.floor(fx - reach));
    const x1 = Math.min(w - 1, Math.ceil(fx + reach));
    const y0 = Math.max(0, Math.floor(fy - reach));
    const y1 = Math.min(h - 1, Math.ceil(fy + reach));
    let top = WATER_M;
    for (let y = y0; y <= y1; y += 1) {
      for (let xx = x0; xx <= x1; xx += 1) {
        if ((xx - fx) ** 2 + (y - fy) ** 2 <= reach * reach) top = Math.max(top, height[y * w + xx] as number);
      }
    }
    return top;
  };
  const clearance = (p: Vec3): number => Math.min(RING_M, p[1] - highestWithin(p[0], p[2], RING_M));

  const sample = (rng: Rng): Framing => {
    if (rng() < 0.2) {
      const fy = surfaceAt(ground, centroidXZ[0], centroidXZ[1]);
      return {
        subject: 'the whole island', focus: [centroidXZ[0], fy, centroidXZ[1]], distance0: logUniform(rng, 12_000, 30_000),
        azimuth0: uniform(rng, -Math.PI, Math.PI), elevation0: uniform(rng, deg(25), deg(55)), elevationRate: deg(1.5),
      };
    }
    const cell = land[Math.min(land.length - 1, Math.floor(rng() * land.length))] as number;
    const x = ((cell % w) - (w - 1) / 2) * cellM;
    const z = (Math.floor(cell / w) - (h - 1) / 2) * cellM;
    return {
      subject: 'a point of land', focus: [x, surfaceAt(ground, x, z), z], distance0: logUniform(rng, 400, 5000),
      azimuth0: uniform(rng, -Math.PI, Math.PI), elevation0: uniform(rng, deg(8), deg(40)), elevationRate: deg(3),
    };
  };

  return {
    ground,
    clearance,
    margin: MIN_CLEARANCE_M,
    refuse: (eye) => {
      if (Math.abs(eye[0]) > halfX || Math.abs(eye[2]) > halfZ) return 'the eye leaves the ground grid';
      if (eye[1] > 40_000) return 'the eye climbs over 40 km';
      return null;
    },
    // the island flight's rule: half the clearance, kept within 20 to 150 m; the far plane cuts the sea at 120 km
    planes: (_distance, c) => ({ near: Math.min(150, Math.max(20, 0.5 * Math.min(c, RING_M))), far: FAR_M }),
    fovDeg: FOV_DEG,
    sample,
    identity: hashGrid(world.height[ISLAND_WELD]).slice(0, 16),
    params: {
      generator: '@masia-media-lab/island buildWorld',
      seed,
      weld: ISLAND_WELD,
      heightsHash: hashGrid(world.height[ISLAND_WELD]).slice(0, 16),
      grid: { w, h, cellM },
      landCells: land.length,
      clearanceMarginM: MIN_CLEARANCE_M,
      clearanceRingM: RING_M,
      planes: 'near = min(150, max(20, min(clearance, 300) / 2)), far = 120000',
    },
  };
}
