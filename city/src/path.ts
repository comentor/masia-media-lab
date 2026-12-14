/**
 * A camera path through the city in place of its zoom-out: flight keys (`@masia-media-lab/spec`, flight-path.ts), in metres on
 * the scene's axes, the units of the flight. A `city` layer names the path with its `path` param; without one the city flies the
 * zoom-out its timings plan, untouched.
 *
 * The keys are flown as written. What keeps the eye out of a home, a disc or the skin sphere is the check a tool runs before it
 * writes a path (`pathLow`): at every sample the eye must keep `MIN_CLEARANCE_M` from every surface (`clearanceAt`), the floor the
 * zoom-out keeps too. Up is +y, as in the zoom-out and the viewer's free camera.
 */
import { flightSampler, flightSeconds, simplifyFlight, type FlightFrames, type FlightKeys, type FlightPose } from '@masia-media-lab/spec';
import { buildCity } from './city';
import { clearanceAt, obstaclesOf, type Obstacles } from './clearance';
import { clipPlanes, FOV_DEG, type FlightCamera, type FlightPath, type FlightVariant } from './flight';
import { planRungs } from './rungs';
import { MEMBRANE_R } from './params';
import { rungAtDistance } from './timeline';
import type { Vec3 } from './vec3';

const UP: Vec3 = [0, 1, 0];

/** The camera of a pose: clip planes and rung from the eye-to-aim distance, the way the viewer's free camera sets them. */
export function poseCamera(path: Pick<FlightPath, 'rungs' | 'variant'>, pose: FlightPose): FlightCamera {
  const distance = Math.hypot(pose.look[0] - pose.eye[0], pose.look[1] - pose.eye[1], pose.look[2] - pose.eye[2]);
  return { position: pose.eye, target: pose.look, up: UP, fovDeg: pose.fovDeg, ...clipPlanes(distance), distance, rung: rungAtDistance(path.rungs, distance, path.variant.law) };
}

/** The camera of a key path at a flight second, over a stage's flight (for its rungs). */
export function pathCameras(path: Pick<FlightPath, 'rungs' | 'variant'>, keys: FlightKeys): (t: number) => FlightCamera {
  const at = flightSampler(keys, FOV_DEG);
  return (t) => poseCamera(path, at(t));
}

/**
 * The camera of a `city` layer at a flight second, as the film's world draws it: the keys of the camera path its `path` param
 * names, or without them the stage's planned zoom-out, untouched.
 */
export function layerCameras(path: FlightPath, keys?: FlightKeys): (t: number) => FlightCamera {
  return keys ? pathCameras(path, keys) : (t) => path.cameraAt(t);
}

/** How often a path is sampled when it is checked, per second (and at every key). */
export const CHECK_HZ = 30;

/** The closest a path comes to the city: the second, the eye, and its distance to the nearest surface (negative: inside it). */
export interface PathLow {
  readonly t: number;
  readonly eye: Vec3;
  readonly clearanceM: number;
}

/**
 * The closest the eye comes to any surface of the city along a key path, sampled at `CHECK_HZ` and at every key. A path is clear
 * when `clearanceM` is at least `MIN_CLEARANCE_M`. An eye out past the membrane by more than the closest so far is not measured:
 * everything lies inside the membrane (as `pathClearance` does it).
 */
export function pathLow(o: Obstacles, keys: FlightKeys): PathLow {
  const at = flightSampler(keys, FOV_DEG);
  const seconds = flightSeconds(keys);
  const times = new Set<number>(keys.keys.map((k) => k.at));
  for (let i = 0; i <= Math.ceil(seconds * CHECK_HZ); i++) times.add(Math.min(seconds, i / CHECK_HZ));
  let low: PathLow | null = null;
  for (const t of [...times].sort((a, b) => a - b)) {
    const eye = at(t).eye;
    const bound = Math.hypot(...eye) - MEMBRANE_R;
    if (low && bound >= low.clearanceM) continue;
    const clearanceM = clearanceAt(o, eye);
    if (!low || clearanceM < low.clearanceM) low = { t, eye, clearanceM };
  }
  return low!;
}

/** A planned flight as frames, `fps` per second over its length. */
export function flightFrames(path: Pick<FlightPath, 'cameraAt' | 'seconds'>, fps = 24): FlightFrames {
  const count = Math.round(path.seconds * fps) + 1;
  const frames = Array.from({ length: count }, (_, i) => {
    const t = Math.min(path.seconds, i / fps);
    const c = path.cameraAt(t);
    return { t: Math.round(t * 1e6) / 1e6, eye: [...c.position] as [number, number, number], look: [...c.target] as [number, number, number], fovDeg: c.fovDeg };
  });
  return { version: 1, scene: 'city', fps, frames };
}

/** A planned flight as editable keys: its frames, simplified within the spec's default tolerance. */
export function flightKeysOf(path: Pick<FlightPath, 'cameraAt' | 'seconds'>): FlightKeys {
  return simplifyFlight(flightFrames(path));
}

/** What a flight over a seed is checked against: the planned zoom-out (for its rungs and as the path a layer flies without one) and the city's surfaces. No three.js scene. */
export function cityGround(seed: number, variant: FlightVariant): { path: FlightPath; obstacles: Obstacles } {
  const city = buildCity(seed);
  return { path: planRungs(city, variant).path, obstacles: obstaclesOf(city) };
}
