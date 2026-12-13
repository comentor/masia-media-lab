/**
 * Browser entry of the island's control pack. It builds the demo's world in the page (the same `buildWorld` the viewer's web
 * worker runs), makes the miniature with one mesh per id (`Miniature`, the viewer's own builder), and for each frame of the
 * flight (`../src/flight.ts`) draws the beauty frame and the three geometry passes from the same objects, then quantises them
 * here, in the page, so only finished PNG samples cross back to node.
 *
 * Like the city's page, nothing reads a clock or a random number: `frame(i)` is a pure function of `i`.
 *
 * The scene is the viewer's, scaled by 1000 so the pack is in metres: the meshes, the water, the lights and the fog are the
 * viewer's; the camera is the flight's (its lens, its clip planes), and the renderer has no logarithmic depth buffer, because
 * the geometry pass writes its depth from `gl_FragCoord.w` and has no log-depth chunks.
 */
import * as THREE from "three";
import { ID, ID_PALETTE, ISLAND_ID_TABLES, cellIds } from "../src/classes.ts";
import { FOV_DEG, ISLAND_FLIGHT, type FlightCamera, type IslandFlight, islandFlight } from "../src/flight.ts";
import { hashGridBytes } from "../src/grid.ts";
import { DEFAULT_WORLD, type VariantName, buildWorld } from "../src/world.ts";
import { intrinsicsOf } from "@masia-media-lab/city/pack";
import { classify, makePasses, type Passes } from "@masia-media-lab/city/passes";
import { base64, quantiser, type PackFrame, type PackPageInfo } from "@masia-media-lab/city/control-quant";
import { BG, Miniature, WATER_KM, fogFor, lightLevel, makeLights } from "./miniature.ts";
import { viewPayload } from "./payload.ts";
import { sha256Hex } from "./sha256.ts";

export interface IslandConfig {
  readonly seed: number;
  readonly width: number;
  readonly height: number;
  /** which weld variant of the ground is flown and drawn */
  readonly weld: VariantName;
}

export type IslandInfo = PackPageInfo & {
  readonly weld: VariantName;
  /** sha-256 of the flown variant's heights as `hashGridBytes` quantises them, first 16 hex digits (the demo prints the weld one) */
  readonly heightsHash: string;
  readonly world: { readonly w: number; readonly h: number; readonly cellM: number; readonly landCells: number };
  readonly triangles: number;
  readonly flight: { readonly seconds: number; readonly fps: number; readonly clearanceFloorM: number };
  readonly beats: readonly {
    readonly id: string;
    readonly start: number;
    readonly end: number;
    readonly at: number;
    readonly frameStart: number;
    readonly frameEnd: number;
    readonly frameAt: number;
  }[];
};

export interface IslandFrame extends PackFrame {
  readonly drawCalls: number;
  readonly triangles: number;
}

/** The pack's sea: a square reaching this many km from the island's centre on each side (the far plane is 120 km), cut into squares of this many km. */
const SEA_HALF_KM = 150;
const SEA_CELL_KM = 2;
const SEA_SEGMENTS = (2 * SEA_HALF_KM) / SEA_CELL_KM;

/** The scene is in metres (the viewer's km, scaled by this). */
const M_PER_KM = 1000;

/**
 * Everything one seed and one size build: the renderer, the scene, the pass renderer and the flight, plus what `init` reports.
 * `islandStage` and `drawIsland` are the page's two halves, exported so another harness (the paired dataset) can draw the
 * same scene from a camera of its own; `init` and `frame` below are this pack's use of them.
 */
export interface IslandStage {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene: THREE.Scene;
  readonly camera: THREE.PerspectiveCamera;
  readonly passes: Passes;
  readonly flight: IslandFlight;
  readonly quantise: ReturnType<typeof quantiser>;
  readonly width: number;
  readonly height: number;
  readonly info: IslandInfo;
}

/** The camera one frame is drawn from: the flight's `cameraAt`, or any other camera of the same shape. */
export type IslandCamera = Pick<FlightCamera, "position" | "target" | "up" | "fovDeg" | "near" | "far" | "distance">;

let state: IslandStage | null = null;

export function islandStage(cfg: IslandConfig): IslandStage {
  const world = buildWorld({ ...DEFAULT_WORLD, seed: cfg.seed });
  const data = viewPayload(world);
  const ids = cellIds(world, cfg.weld);
  const mini = new Miniature(data, cfg.weld, ids);
  // The viewer's sea is two triangles 800 km wide, and over so large a triangle the rasteriser's interpolated depth is off by
  // metres (measured: 1 to 9 m, with the sign changing from frame to frame). Cut into squares the sea is as exact as the land.
  mini.water.geometry.dispose();
  mini.water.geometry = new THREE.PlaneGeometry(2 * SEA_HALF_KM, 2 * SEA_HALF_KM, SEA_SEGMENTS, SEA_SEGMENTS)
    .rotateX(-Math.PI / 2)
    .translate(0, WATER_KM, 0);
  const heightsHash = sha256Hex(hashGridBytes(world.height[cfg.weld])).slice(0, 16);

  const canvas = document.getElementById("c") as HTMLCanvasElement;
  // The renderer of the viewer's beauty (antialiased, a canvas that keeps what was drawn), at pixel ratio 1 so the frame is exactly the size asked for.
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(1);
  renderer.setSize(cfg.width, cfg.height, false);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.setClearColor(BG);
  const gl = renderer.getContext();
  const dbg = gl.getExtension("WEBGL_debug_renderer_info");
  const glName = dbg ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL)) : "unknown";

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(BG);
  // The viewer's fog, for the same subject (the land's half diagonal), in metres.
  const { near, far } = fogFor(mini.radius * M_PER_KM);
  scene.fog = new THREE.Fog(BG, near, far);
  const lights = makeLights();
  lightLevel(lights, false);
  scene.add(...lights.all);
  mini.group.scale.setScalar(M_PER_KM);
  scene.add(mini.group);

  const flight = islandFlight({ w: data.w, h: data.h, cellM: data.cellM, height: data.heights[cfg.weld], mask: data.mask, centre: data.centre }, ISLAND_FLIGHT);
  const camera = new THREE.PerspectiveCamera(FOV_DEG, cfg.width / cfg.height, 1, 1000);

  const passes = makePasses(renderer, scene, camera, cfg.width, cfg.height, classify(scene, ISLAND_ID_TABLES));
  const maxId = Math.max(...Object.values(passes.classified));
  if (maxId >= ID_PALETTE.length) throw new Error(`control: id ${maxId} has no palette entry`);
  for (const id of new Set(ids)) if (id < ID.shore) throw new Error(`control: a cell carries id ${id}, which is no land id`);

  let landCells = 0;
  for (let i = 0; i < data.mask.length; i++) if (data.mask[i]! > 0.5) landCells++;
  const info: IslandInfo = {
    seed: cfg.seed,
    weld: cfg.weld,
    heightsHash,
    fps: flight.spec.fps,
    frames: flight.frames,
    intrinsics: intrinsicsOf(cfg.width, cfg.height, FOV_DEG),
    classified: passes.classified,
    beats: flight.beats.map((b) => ({ id: b.id, start: b.start, end: b.end, at: b.at, frameStart: b.frameStart, frameEnd: b.frameEnd, frameAt: b.frameAt })),
    gl: glName,
    world: { w: data.w, h: data.h, cellM: data.cellM, landCells },
    triangles: mini.triangles,
    flight: { seconds: flight.spec.seconds, fps: flight.spec.fps, clearanceFloorM: Math.min(...flight.keys.map((k) => k.clearance)) },
  };
  return { renderer, scene, camera, passes, flight, quantise: quantiser(cfg.width, cfg.height), width: cfg.width, height: cfg.height, info };
}

function init(cfg: IslandConfig): IslandInfo {
  state = islandStage(cfg);
  return state.info;
}

function frame(i: number): IslandFrame {
  if (!state) throw new Error("control: frame() before init()");
  const t = state.flight.frameTime(i);
  return drawIsland(state, i, t, state.flight.cameraAt(t));
}

/** Draw frame `i` (at `t` seconds) from `cam`: beauty first, then the three passes of the same objects, quantised. */
export function drawIsland(stage: IslandStage, i: number, t: number, cam: IslandCamera): IslandFrame {
  const { renderer, scene, camera, passes, quantise } = stage;
  camera.fov = cam.fovDeg;
  camera.near = cam.near;
  camera.far = cam.far;
  camera.up.set(...cam.up);
  camera.position.set(...cam.position);
  camera.updateProjectionMatrix();
  camera.lookAt(...cam.target);
  camera.updateMatrixWorld(true);

  // Beauty first and untouched: its data URL is taken before any render target is bound.
  renderer.render(scene, camera);
  const beauty = renderer.domElement.toDataURL("image/png");
  const calls = renderer.info.render.calls;
  const triangles = renderer.info.render.triangles;
  const bufs = passes.render();
  const q = quantise(bufs, cam.near, cam.far);

  return {
    beauty,
    depth: base64(q.depth),
    normals: base64(q.normals),
    ids: base64(q.ids),
    camera: {
      frame: i, t, near: cam.near, far: cam.far, distanceM: cam.distance,
      eye: cam.position, target: cam.target, up: cam.up,
      worldToCamera: [...camera.matrixWorldInverse.elements],
    },
    idBlend: q.idBlend,
    drawCalls: calls,
    triangles,
  };
}

(window as unknown as { __mmlIsland: { init: typeof init; frame: typeof frame } }).__mmlIsland = { init, frame };
