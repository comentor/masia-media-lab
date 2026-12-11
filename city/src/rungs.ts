/**
 * The four rungs of the miniature flight, taken from the generated city: the Masia sphere, its grono, the seed node, the
 * whole city. Each rung says what must fit the frame and from which side it is seen; the flight only joins them.
 * `planRungs` is the clearance planning: the first three rungs are seen from one side of the avenue, and the side is the
 * first one (nearest the preferred view) from which the whole flight stays MIN_CLEARANCE_M clear of every surface.
 */
import { MIN_CLEARANCE_M, obstaclesOf, pathClearance, type Obstacles } from './clearance';
import type { City } from './city';
import { fitDistance, fitSphere, flightPath, type FlightVariant, MINI_FLIGHT, type Rung } from './flight';
import { DISC_R, GRONO_AXIS_M, GRONO_BOUND_M, K0_R, MEMBRANE_R } from './params';
import { norm, rotateAround, type Vec3 } from './vec3';

const UP: Vec3 = [0, 1, 0];
const AVENUE: Vec3 = [1, 0, 0];

/** The rungs seen from the preferred side, turned `swingDeg` about the seed avenue. */
export function cityRungs(city: City, swingDeg = 0): Rung[] {
  const node = city.nodes[city.seedNode];
  if (!node) throw new Error('cityRungs: the city has no seed node');
  const turn = (v: Vec3): Vec3 => norm(rotateAround(norm(v), AVENUE, (swingDeg * Math.PI) / 180));
  const outside = turn([1, 0.15, 0.3]);
  const nodeView = turn([0.9, 0.32, 0.36]);
  const cityView = norm([1, 0.45, 0.25]);
  const nodeReach = DISC_R + GRONO_AXIS_M + GRONO_BOUND_M;
  const hero = city.hero.center;
  return [
    { id: 'sphere', target: hero, dir: outside, up: UP, distance: fitDistance(K0_R, 0.85) },
    { id: 'grono', target: hero, dir: outside, up: UP, distance: fitDistance(GRONO_BOUND_M, 0.8) },
    { id: 'node', target: node.p, dir: nodeView, up: UP, distance: fitDistance(nodeReach, 0.9) },
    { id: 'city', target: [0, 0, 0], dir: cityView, up: UP, distance: fitSphere(MEMBRANE_R, 1.12) },
  ];
}

export interface RungPlan {
  readonly rungs: Rung[];
  /** Turn about the seed avenue that was chosen, degrees (0 = the preferred side). */
  readonly swingDeg: number;
  /** Smallest distance from the eye to any surface over the planned flight, metres. */
  readonly clearanceM: number;
  readonly tried: number;
}

/** Candidates are tried in order of distance from the preferred side: 0, +15, -15, +30, -30 ... 180 degrees. */
export const SWING_STEP_DEG = 15;

export function planRungs(city: City, variant: FlightVariant = MINI_FLIGHT, obstacles: Obstacles = obstaclesOf(city)): RungPlan {
  let best: RungPlan | null = null;
  let tried = 0;
  for (let k = 0; k <= 180 / SWING_STEP_DEG; k += 1) {
    for (const sign of k === 0 ? [1] : [1, -1]) {
      const swingDeg = sign * k * SWING_STEP_DEG;
      const rungs = cityRungs(city, swingDeg);
      const clearanceM = pathClearance(obstacles, flightPath(rungs, variant), 2);
      tried += 1;
      if (clearanceM >= MIN_CLEARANCE_M) return { rungs, swingDeg, clearanceM, tried };
      if (!best || clearanceM > best.clearanceM) best = { rungs, swingDeg, clearanceM, tried };
    }
  }
  return { ...(best as RungPlan), tried };
}
