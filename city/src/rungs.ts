/**
 * The rungs of the flight, taken from the generated city: the Masia sphere, its grono, the seed node, the floor of the city,
 * the dandelions (a wide view of many nodes), the whole city and the city small in space. Each rung says what must fit the
 * frame and from which side it is seen; the flight only joins them. A variant flies some of them (`FlightVariant.rungs`).
 * `planRungs` is the clearance planning: the first three rungs are seen from one side of the avenue, and the side is the
 * first one (nearest the preferred view) from which the whole flight stays MIN_CLEARANCE_M clear of every surface.
 */
import { avenueTubes, MIN_CLEARANCE_M, obstaclesOf, pathClearance, type Obstacles } from './clearance';
import type { City } from './city';
import { DEFAULT_FLIGHT, fitDistance, fitSphere, flightPath, type FlightPath, type FlightVariant, type Rung, RUNG_IDS } from './flight';
import { DISC_R, GRONO_AXIS_M, GRONO_BOUND_M, K0_R, MEMBRANE_R, SKIN_R } from './params';
import { add, mul, norm, rotateAround, type Vec3 } from './vec3';

const UP: Vec3 = [0, 1, 0];
const AVENUE: Vec3 = [1, 0, 0];

/** The dandelions look at the seed avenue's node of the second layer, this much further out: between the second and third layers. */
export const WIDE_TARGET_SCALE = 1.2;
/** The dandelions frame a sphere this fraction of the whole city across (the whole starfish), with this margin. */
export const WIDE_FRACTION = 0.3;
export const WIDE_MARGIN = 1.05;
/** The farthest rung is the whole city this many times further out: small in space and still readable. */
export const MAX_FACTOR = 9;
/** A rung with its own height is never nearer than this many times the one before, so that ln D grows. */
export const MIN_RUNG_STEP = 1.25;

/** The floor: an eye 649 m above the skin, 60 degrees round from the seed avenue, looking at the skin 28 degrees round. */
const FLOOR_EYE_HEIGHT_M = 649;
const FLOOR_EYE_DEG = 60;
const FLOOR_AIM_DEG = 28;

const radians = (deg: number): number => (deg * Math.PI) / 180;
/** A point on the horizontal circle through the seed avenue, `deg` round towards +Z, at `radius`. */
const onCircle = (deg: number, radius: number): Vec3 => [radius * Math.cos(radians(deg)), 0, radius * Math.sin(radians(deg))];

/**
 * Every rung of the city, in the order of `RUNG_IDS`, seen from the preferred side turned `swingDeg` about the seed avenue;
 * the grono is given `gronoAir` times its distance, so the whole cluster reads and is not cut by the frame.
 */
export function cityRungs(city: City, swingDeg = 0, gronoAir = 1): Rung[] {
  const node = city.nodes[city.seedNode];
  if (!node) throw new Error('cityRungs: the city has no seed node');
  const turn = (v: Vec3): Vec3 => norm(rotateAround(norm(v), AVENUE, (swingDeg * Math.PI) / 180));
  const outside = turn([1, 0.15, 0.3]);
  const nodeView = turn([0.9, 0.32, 0.36]);
  const cityView = norm([1, 0.45, 0.25]);
  const nodeReach = DISC_R + GRONO_AXIS_M + GRONO_BOUND_M;
  const hero = city.hero.center;
  const nodeDistance = fitDistance(nodeReach, 0.9);
  const floorEye = onCircle(FLOOR_EYE_DEG, SKIN_R + FLOOR_EYE_HEIGHT_M);
  const floorAim = onCircle(FLOOR_AIM_DEG, SKIN_R);
  const floorLook = norm([floorEye[0] - floorAim[0], 0, floorEye[2] - floorAim[2]]);
  const floorDistance = Math.hypot(floorEye[0] - floorAim[0], floorEye[2] - floorAim[2]);
  const cityDistance = fitSphere(MEMBRANE_R, 1.12);
  const byId: Record<(typeof RUNG_IDS)[number], Rung> = {
    sphere: { id: 'sphere', target: hero, dir: outside, up: UP, distance: fitDistance(K0_R, 0.85) },
    grono: { id: 'grono', target: hero, dir: outside, up: UP, distance: fitDistance(GRONO_BOUND_M, 0.8) * gronoAir },
    node: { id: 'node', target: node.p, dir: nodeView, up: UP, distance: nodeDistance },
    floor: { id: 'floor', target: floorAim, dir: floorLook, up: norm(floorEye), distance: Math.max(floorDistance, nodeDistance * MIN_RUNG_STEP) },
    dandelions: {
      id: 'dandelions', target: mul(node.p, WIDE_TARGET_SCALE), dir: norm(add(norm(node.p), cityView)), up: UP,
      distance: fitDistance(MEMBRANE_R * WIDE_FRACTION, 1 / WIDE_MARGIN),
    },
    city: { id: 'city', target: [0, 0, 0], dir: cityView, up: UP, distance: cityDistance },
    max: { id: 'max', target: [0, 0, 0], dir: cityView, up: UP, distance: cityDistance * MAX_FACTOR },
  };
  return RUNG_IDS.map((id) => byId[id]);
}

export interface RungPlan {
  /** The rungs of the variant, in the order it flies them. */
  readonly rungs: Rung[];
  /** The flight over them, with the detours of the variant (if it has any) planned. */
  readonly path: FlightPath;
  /** Turn about the seed avenue that was chosen, degrees (0 = the preferred side). */
  readonly swingDeg: number;
  /** Smallest distance from the eye to any surface over the planned flight, metres. */
  readonly clearanceM: number;
  readonly tried: number;
}

/** Candidates are tried in order of distance from the preferred side: 0, +15, -15, +30, -30 ... 180 degrees. */
export const SWING_STEP_DEG = 15;

/** The detours' obstacles in this city: the centre of every node and the axis of every avenue. */
export function detourObstacles(city: City): { readonly avoid: Vec3[]; readonly tubes: ReturnType<typeof avenueTubes> } {
  return { avoid: city.nodes.map((n) => n.p), tubes: avenueTubes(city) };
}

export function planRungs(city: City, variant: FlightVariant = DEFAULT_FLIGHT, obstacles: Obstacles = obstaclesOf(city)): RungPlan {
  const wantsDetours = variant.nodeClearanceM !== undefined || variant.tubeFrameFraction !== undefined;
  const options = wantsDetours ? detourObstacles(city) : {};
  let best: RungPlan | null = null;
  let tried = 0;
  for (let k = 0; k <= 180 / SWING_STEP_DEG; k += 1) {
    for (const sign of k === 0 ? [1] : [1, -1]) {
      const swingDeg = sign * k * SWING_STEP_DEG;
      const all = cityRungs(city, swingDeg, variant.gronoAir);
      const rungs = variant.rungs.map((id) => all[RUNG_IDS.indexOf(id)] as Rung);
      // The side is chosen on the nominal path (planning detours is a second's work); the path that is kept is checked again.
      const nominal = flightPath(rungs, variant);
      tried += 1;
      let candidate: RungPlan = { rungs, path: nominal, swingDeg, clearanceM: pathClearance(obstacles, nominal, 2), tried };
      if (candidate.clearanceM >= MIN_CLEARANCE_M && wantsDetours) {
        const path = flightPath(rungs, variant, options);
        candidate = { rungs, path, swingDeg, clearanceM: pathClearance(obstacles, path, 2), tried };
      }
      if (candidate.clearanceM >= MIN_CLEARANCE_M) return candidate;
      if (!best || candidate.clearanceM > best.clearanceM) best = candidate;
    }
  }
  return { ...(best as RungPlan), tried };
}
