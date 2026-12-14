/**
 * The island as a layer of a film: what the player's `island` engine calls (`player/src/engines/island.ts`). One layer is the
 * scene of the control pack (`stage-scene.ts`: the same world, meshes, sea, lights and fog) flown by the same flight, drawn
 * into one shared WebGL canvas at the frame's size. Nothing here reads a clock or a random number: `frame(layerS)` is a pure
 * function of the params and the second.
 */
import type { FlightKeys } from "@masia-media-lab/spec";
import * as THREE from "three";
import { FOV_DEG } from "../src/flight.ts";
import { type IslandParams, islandParams } from "../src/params.ts";
import { pathFlight } from "../src/path.ts";
import { flightSecond } from "../src/scene.ts";
import { SKY } from "./miniature.ts";
import { type IslandScene, islandScene } from "./stage-scene.ts";

export type LayerParams = Readonly<Record<string, number | string | boolean>>;

/** One layer prepared at one size. */
export interface IslandShot {
  /** Layer second `layerS` (the player has added `timeOffsetMs`), drawn: a canvas that holds only until the next `frame` call of any shot. */
  frame(layerS: number): HTMLCanvasElement;
}

export interface IslandWorld {
  /**
   * Parse the params (throws on a bad knob), build the world (a few seconds of CPU the first time a seed is asked for) and draw frame 0. Throws when WebGL is not there.
   * `path`: the keys of the camera path the layer's `path` param names (the caller reads the artifact); without it the island's own flight.
   */
  shot(params: LayerParams, width: number, height: number, path?: FlightKeys): IslandShot;
}

/** Built scenes by seed and ground: two layers of one island share one. */
const scenes = new Map<string, IslandScene>();
function sceneOf(p: IslandParams): IslandScene {
  const key = `${p.seed}/${p.weld}`;
  let s = scenes.get(key);
  if (!s) {
    s = islandScene(p.seed, p.weld);
    scenes.set(key, s);
  }
  return s;
}

/** One renderer for every shot: a WebGL context is a scarce thing, and a new player must not leave one behind. */
let shared: { renderer: THREE.WebGLRenderer; width: number; height: number } | null = null;
function rendererOf(width: number, height: number): THREE.WebGLRenderer {
  if (shared && shared.width === width && shared.height === height) return shared.renderer;
  if (shared) {
    shared.renderer.dispose();
    shared.renderer.forceContextLoss();
  }
  const canvas = document.createElement("canvas");
  // The control pack's beauty renderer: antialiased, pixel ratio 1 so the frame is exactly the size asked for.
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(1);
  renderer.setSize(width, height, false);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.setClearColor(SKY);
  shared = { renderer, width, height };
  return renderer;
}

export const islandWorld: IslandWorld = {
  shot(layerParams, width, height, path) {
    const p = islandParams(layerParams);
    const stage = sceneOf(p);
    const flight = path ? pathFlight(stage.ground, path) : { seconds: stage.flight.spec.seconds, cameraAt: stage.flight.cameraAt };
    const camera = new THREE.PerspectiveCamera(FOV_DEG, width / height, 1, 1000);
    const draw = (layerS: number): HTMLCanvasElement => {
      const renderer = rendererOf(width, height);
      const cam = flight.cameraAt(flightSecond(p, layerS, flight.seconds));
      camera.fov = cam.fovDeg;
      camera.near = cam.near;
      camera.far = cam.far;
      camera.up.set(...cam.up);
      camera.position.set(...cam.position);
      camera.updateProjectionMatrix();
      camera.lookAt(...cam.target);
      camera.updateMatrixWorld(true);
      renderer.render(stage.scene, camera);
      return renderer.domElement;
    };
    // One frame now, while the player prepares: the first draw compiles the shaders.
    draw(0);
    return { frame: draw };
  },
};
