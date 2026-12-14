/**
 * The island's scene as the control pack and the film layer draw it: the demo's world for one seed, the miniature with one mesh
 * per id, the sea cut into squares, the viewer's lights and fog, everything in metres, and the flight over the flown variant.
 * The control page (`control-page.ts`) adds its renderer and passes to this; the film layer (`film.ts`) adds only a renderer.
 */
import * as THREE from "three";
import { cellIds } from "../src/classes.ts";
import { type FlightGround, ISLAND_FLIGHT, type IslandFlight, islandFlight } from "../src/flight.ts";
import { hashGridBytes } from "../src/grid.ts";
import { DEFAULT_WORLD, type VariantName, buildWorld } from "../src/world.ts";
import { Miniature, SKY, WATER_KM, fogFor, lightLevel, makeLights } from "./miniature.ts";
import { type ViewPayload, viewPayload } from "./payload.ts";
import { sha256Hex } from "./sha256.ts";

/** The pack's sea: a square reaching this many km from the island's centre on each side (the far plane is 120 km), cut into squares of this many km. */
const SEA_HALF_KM = 150;
const SEA_CELL_KM = 2;
const SEA_SEGMENTS = (2 * SEA_HALF_KM) / SEA_CELL_KM;

/** The scene is in metres (the viewer's km, scaled by this). */
export const M_PER_KM = 1000;

export interface IslandScene {
  readonly scene: THREE.Scene;
  readonly data: ViewPayload;
  readonly mini: Miniature;
  /** one id per grid cell (`cellIds`) */
  readonly ids: Uint8Array;
  readonly flight: IslandFlight;
  /** the ground the flight was made from (a camera path is flown over it too) */
  readonly ground: FlightGround;
  /** sha-256 of the flown variant's heights as `hashGridBytes` quantises them, first 16 hex digits */
  readonly heightsHash: string;
}

export function islandScene(seed: number, weld: VariantName): IslandScene {
  const world = buildWorld({ ...DEFAULT_WORLD, seed });
  const data = viewPayload(world);
  const ids = cellIds(world, weld);
  const mini = new Miniature(data, weld, ids);
  // The viewer's sea is two triangles 800 km wide, and over so large a triangle the rasteriser's interpolated depth is off by
  // metres (measured: 1 to 9 m, with the sign changing from frame to frame). Cut into squares the sea is as exact as the land.
  mini.water.geometry.dispose();
  mini.water.geometry = new THREE.PlaneGeometry(2 * SEA_HALF_KM, 2 * SEA_HALF_KM, SEA_SEGMENTS, SEA_SEGMENTS)
    .rotateX(-Math.PI / 2)
    .translate(0, WATER_KM, 0);
  const heightsHash = sha256Hex(hashGridBytes(world.height[weld])).slice(0, 16);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(SKY);
  // The viewer's fog, for the same subject (the land's half diagonal), in metres.
  const { near, far } = fogFor(mini.radius * M_PER_KM);
  scene.fog = new THREE.Fog(SKY, near, far);
  const lights = makeLights();
  lightLevel(lights, false);
  scene.add(...lights.all);
  mini.group.scale.setScalar(M_PER_KM);
  scene.add(mini.group);

  const ground: FlightGround = { w: data.w, h: data.h, cellM: data.cellM, height: data.heights[weld], mask: data.mask, centre: data.centre };
  const flight = islandFlight(ground, ISLAND_FLIGHT);
  return { scene, data, mini, ids, flight, ground, heightsHash };
}
