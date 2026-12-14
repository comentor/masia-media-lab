/**
 * A camera path over the island in place of its own flight: flight keys (`@masia-media-lab/spec`, flight-path.ts), in metres on
 * the scene's axes, the units of the flight and the control pack. A layer names the path with its `path` param; without one the
 * island flies `islandFlight`, untouched.
 *
 * The keys are flown as written: the path sets its own height, so nothing here lifts the eye. What keeps it out of the ground is
 * the check a tool runs before it writes a path (`pathClearance`): at every sample the eye must stand `MIN_CLEARANCE_M` above the
 * highest ground (or the sea) within `MIN_CLEARANCE_M` of it, the same floor the island's own flight keeps under every beat.
 */
import { type FlightFrames, type FlightKeys, type FlightPose, flightSampler, flightSeconds, simplifyFlight } from "@masia-media-lab/spec";
import { FAR_M, FOV_DEG, type FlightCamera, type FlightGround, type IslandFlight, MIN_CLEARANCE_M, RING_M, highestNear, landmarks, metresOf, surfaceAt } from "./flight.ts";
import type { IslandParams } from "./params.ts";
import { flightSecond } from "./scene.ts";
import { DEFAULT_WORLD, type VariantName, WATER_M, buildWorld } from "./world.ts";

/** A path flown over a ground: its length, and the camera at a flight second, as `IslandFlight.cameraAt` gives it. */
export interface PathFlight {
  readonly seconds: number;
  readonly cameraAt: (t: number) => FlightCamera;
}

/** The camera of a pose over the ground: near plane from the ground near the eye, the way `islandFlight` sets it. */
export function poseCamera(g: FlightGround, pose: FlightPose): FlightCamera {
  const [x, y, z] = pose.eye;
  const clearanceM = y - highestNear(g, x, z, RING_M);
  return {
    position: pose.eye,
    target: pose.look,
    up: [0, 1, 0],
    fovDeg: pose.fovDeg,
    near: Math.min(150, Math.max(20, 0.5 * Math.min(clearanceM, RING_M))),
    far: FAR_M,
    distance: Math.hypot(pose.look[0] - x, pose.look[1] - y, pose.look[2] - z),
    clearanceM,
  };
}

export function pathFlight(g: FlightGround, keys: FlightKeys): PathFlight {
  const at = flightSampler(keys, FOV_DEG);
  return { seconds: flightSeconds(keys), cameraAt: (t) => poseCamera(g, at(t)) };
}

/**
 * The camera of an island layer at a layer second, as `viewer/film.ts` draws it: the keys of the camera path its `path` param
 * names, or without them the island's own flight, untouched; `startS` and `speed` map the layer second onto either.
 */
export function layerCameras(p: Pick<IslandParams, "startS" | "speed">, g: FlightGround, own: IslandFlight, keys?: FlightKeys): (layerS: number) => FlightCamera {
  const flight: PathFlight = keys ? pathFlight(g, keys) : { seconds: own.spec.seconds, cameraAt: own.cameraAt };
  return (layerS) => flight.cameraAt(flightSecond(p, layerS, flight.seconds));
}

/** How often a path is sampled when it is checked, per second (and at every key). */
export const CHECK_HZ = 30;

/** The lowest point of a path over the ground: the second, the eye, and its height above the floor (negative: below it). */
export interface PathLow {
  readonly t: number;
  readonly eye: readonly [number, number, number];
  /** metres between the eye and the highest ground within `MIN_CLEARANCE_M` of it */
  readonly clearanceM: number;
}

/**
 * The lowest the eye comes to the ground along a path: sampled at `CHECK_HZ` and at every key. A path is clear when the
 * returned `clearanceM` is at least `MIN_CLEARANCE_M`.
 */
export function pathClearance(g: FlightGround, keys: FlightKeys): PathLow {
  const at = flightSampler(keys, FOV_DEG);
  const seconds = flightSeconds(keys);
  const times = new Set<number>(keys.keys.map((k) => k.at));
  for (let i = 0; i <= Math.ceil(seconds * CHECK_HZ); i++) times.add(Math.min(seconds, i / CHECK_HZ));
  let low: PathLow | null = null;
  for (const t of [...times].sort((a, b) => a - b)) {
    const { eye } = at(t);
    const clearanceM = eye[1] - highestNear(g, eye[0], eye[2], MIN_CLEARANCE_M);
    if (!low || clearanceM < low.clearanceM) low = { t, eye, clearanceM };
  }
  return low!;
}

/** The ground of a seed and weld, read off the world as the viewer's payload hands it to the flight (no WebGL: node or a page). */
export function islandGround(seed: number, weld: VariantName): FlightGround {
  const world = buildWorld({ ...DEFAULT_WORLD, seed });
  return { w: world.opts.w, h: world.opts.h, cellM: world.opts.cellM, height: world.height[weld].data, mask: world.mask.data, centre: world.centre };
}

/** The island's own flight as frames, `fps` per second: what a path made from it is simplified from. */
export function flightFrames(flight: Pick<IslandFlight, "cameraAt" | "spec">, fps: number = flight.spec.fps): FlightFrames {
  const count = Math.round(flight.spec.seconds * fps) + 1;
  const frames = Array.from({ length: count }, (_, i) => {
    const t = Math.min(flight.spec.seconds, i / fps);
    const c = flight.cameraAt(t);
    return { t: Math.round(t * 1e6) / 1e6, eye: [...c.position] as [number, number, number], look: [...c.target] as [number, number, number], fovDeg: c.fovDeg };
  });
  return { version: 1, scene: "island", fps, frames };
}

/** The island's own flight as editable keys: its frames, simplified within the spec's default tolerance. */
export function flightKeysOf(flight: Pick<IslandFlight, "cameraAt" | "spec">): FlightKeys {
  return simplifyFlight(flightFrames(flight));
}

/** A named point of the ground a path may aim at or fly over, metres (x, ground height, z). */
export interface PathMark {
  readonly name: string;
  readonly at: readonly [number, number, number];
  readonly note: string;
}

/**
 * What a person names when they edit a path, read off the ground: the summit (the highest cell) and the centre of the land, plus
 * plain notes on what the ground does not have. Inland water is counted, not assumed: a land cell at or below the sea is a lake.
 */
export function islandMarks(g: FlightGround): { marks: PathMark[]; notes: string[] } {
  const m = landmarks(g);
  const point = (cx: number, cy: number): [number, number, number] => {
    const [x, z] = metresOf(g, cx, cy);
    return [Math.round(x * 10) / 10, Math.round(surfaceAt(g, x, z) * 10) / 10, Math.round(z * 10) / 10];
  };
  let land = 0;
  let wet = 0;
  for (let i = 0; i < g.w * g.h; i++) {
    if (g.mask[i]! <= 0.5) continue;
    land++;
    if (g.height[i]! <= WATER_M) wet++;
  }
  const notes = [
    wet === 0
      ? `no lake, river or other inland water: all ${land} land cells stand above the sea; the only water is the sea around the island`
      : `${wet} of ${land} land cells lie at or below the sea (inland water)`,
  ];
  return {
    marks: [
      { name: "summit", at: point(m.summit[0], m.summit[1]), note: "the highest ground of the island" },
      { name: "centre", at: point(m.centroid[0], m.centroid[1]), note: "the centre of the land" },
    ],
    notes,
  };
}
