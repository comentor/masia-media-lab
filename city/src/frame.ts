/**
 * One frame, drawn the way the bake draws it. The bake page (`page.ts`) and the viewer's exact-frame mode both call this file,
 * so a frame index gives the same pixels in either: the city, the planned rungs, the flight and the scene come from the seed,
 * the renderer has the bake's settings and size, and the camera comes from the path at t = i / fps. Nothing here reads a clock.
 */
import * as THREE from 'three';
import { buildCity, type City } from './city';
import { flightPath, MINI_FLIGHT, type FlightCamera, type FlightPath, type FlightVariant } from './flight';
import { DEFAULT_LOOK, type Look } from './look.mjs';
import { planRungs, type RungPlan } from './rungs';
import { buildScene, toneOf, type CityScene } from './scene';

/** What a seed builds: the city, the planned rungs, the flight over them and the three.js scene. */
export interface Stage {
  /** How the scene is lit and coloured. Only beauty depends on it: the city, the rungs and the flight are the seed's. */
  readonly look: Look;
  readonly city: City;
  readonly plan: RungPlan;
  readonly path: FlightPath;
  readonly view: CityScene;
}

/**
 * The stage of a seed. `variant` is the flight's timing (default: the miniature's, which is what the bake draws), `look` how the
 * beauty pass is lit (default: the film's).
 */
export function buildStage(seed: number, variant: FlightVariant = MINI_FLIGHT, look: Look = DEFAULT_LOOK): Stage {
  const city = buildCity(seed);
  const plan = planRungs(city, variant);
  const path = flightPath(plan.rungs, variant);
  return { look, city, plan, path, view: buildScene(city, look) };
}

/** The same stage in another look: the city, the plan and the flight are kept, the scene is built again. */
export function restyle(stage: Stage, look: Look): Stage {
  return look === stage.look ? stage : { ...stage, look, view: buildScene(stage.city, look) };
}

/**
 * Release what a stage put on the GPU: geometries, materials, and the per-instance buffers of every instanced mesh (the matrices
 * and colours of all the spheres, which `geometry.dispose()` does not free). The renderer outlives the stage, so they would stay.
 *
 * A holder that still draws the stage afterwards gets it back: three.js uploads a disposed geometry, instance buffer and program
 * again at the next draw. `world.ts` relies on that for an evicted stage that a shot still holds, and the export package has a
 * test for it: a film of four flights (one more than `KEEP_STAGES`) disposes its first stage while it loads and draws it
 * afterwards, and its frames are equal to those of a film of that flight alone.
 */
export function disposeStage(stage: Stage): void {
  stage.view.scene.traverse((o) => {
    const { geometry, material } = o as THREE.Object3D & { geometry?: THREE.BufferGeometry; material?: THREE.Material | THREE.Material[] };
    if ((o as Partial<THREE.InstancedMesh>).isInstancedMesh) (o as THREE.InstancedMesh).dispose();
    geometry?.dispose();
    for (const m of Array.isArray(material) ? material : material ? [material] : []) m.dispose();
  });
}

/** The look of every renderer that draws the city: sRGB output, ACES tone mapping at the look's exposure, shadows where the look has them. */
export function applyLook(renderer: THREE.WebGLRenderer, look: Look = DEFAULT_LOOK): void {
  const tone = toneOf(look);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = tone.mapping;
  renderer.toneMappingExposure = tone.exposure;
  renderer.shadowMap.enabled = look === 'vacuum';
  renderer.shadowMap.type = THREE.PCFShadowMap;
}

/** A renderer set up as the bake's: pixel ratio 1, a canvas of exactly width x height, the buffer kept for the read-back. */
export interface FrameTarget {
  /** The look its tone mapping is set for; it draws only stages of the same look. */
  readonly look: Look;
  readonly renderer: THREE.WebGLRenderer;
  readonly width: number;
  readonly height: number;
}

export function frameTarget(canvas: HTMLCanvasElement, width: number, height: number, look: Look = DEFAULT_LOOK): FrameTarget {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(1);
  renderer.setSize(width, height, false);
  applyLook(renderer, look);
  return { look, renderer, width, height };
}

/** The GL implementation behind a renderer (a GPU, or SwiftShader for software GL), when the browser says. */
export function glRendererName(renderer: THREE.WebGLRenderer): string {
  const gl = renderer.getContext();
  const dbg = gl.getExtension('WEBGL_debug_renderer_info');
  return dbg ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL)) : 'unknown';
}

/**
 * Draw the flight at second `t`: the camera from the path, the aspect from the target's size. Any real `t` works (the path
 * holds its first view before 0 and its last after the end); a bake frame is the special case t = i / fps (`drawFrame`).
 */
export function drawAt(target: FrameTarget, stage: Stage, t: number): FlightCamera {
  if (target.look !== stage.look) throw new Error(`frame: a renderer toned for the "${target.look}" look cannot draw a "${stage.look}" stage`);
  const { path, view } = stage;
  const cam = path.cameraAt(t);
  view.camera.aspect = target.width / target.height;
  view.update(cam, t);
  target.renderer.render(view.scene, view.camera);
  return cam;
}

/** Draw frame `i`: t = i / fps, the camera from the path, the aspect from the target's size. */
export function drawFrame(target: FrameTarget, stage: Stage, i: number): { readonly t: number; readonly cam: FlightCamera } {
  const { path } = stage;
  if (!Number.isInteger(i) || i < 0 || i >= path.frames) throw new Error(`frame ${i} is outside 0..${path.frames - 1}`);
  const t = path.frameTime(i);
  return { t, cam: drawAt(target, stage, t) };
}

export interface RenderedFrame {
  /** The frame as a PNG data URL. */
  readonly png: string;
  readonly t: number;
  readonly distance: number;
  readonly rung: number;
  readonly drawCalls: number;
  readonly triangles: number;
}

/** Draw frame `i` and read it back as a PNG, with what the renderer counted. */
export function renderFrame(target: FrameTarget, stage: Stage, i: number): RenderedFrame {
  const { t, cam } = drawFrame(target, stage, i);
  const { renderer } = target;
  return {
    png: (renderer.domElement as HTMLCanvasElement).toDataURL('image/png'),
    t, distance: cam.distance, rung: cam.rung,
    drawCalls: renderer.info.render.calls, triangles: renderer.info.render.triangles,
  };
}
