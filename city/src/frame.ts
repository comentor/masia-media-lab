/**
 * One frame, drawn the way the bake draws it. The bake page (`page.ts`) and the viewer's exact-frame mode both call this file,
 * so a frame index gives the same pixels in either: the city, the planned rungs, the flight and the scene come from the seed,
 * the renderer has the bake's settings and size, and the camera comes from the path at t = i / fps. Nothing here reads a clock.
 */
import * as THREE from 'three';
import { buildCity, type City } from './city';
import { DEFAULT_FLIGHT, type FlightCamera, type FlightPath, type FlightVariant } from './flight';
import { planRungs, type RungPlan } from './rungs';
import { buildScene, TONE, type CityScene } from './scene';

/** What a seed builds: the city, the planned rungs, the flight over them and the three.js scene. */
export interface Stage {
  readonly city: City;
  readonly plan: RungPlan;
  readonly path: FlightPath;
  readonly view: CityScene;
}

/** The stage of a seed. `variant` is the flight (default: the zoom-out, which is what the bake draws). */
export function buildStage(seed: number, variant: FlightVariant = DEFAULT_FLIGHT): Stage {
  const city = buildCity(seed);
  const plan = planRungs(city, variant);
  return { city, plan, path: plan.path, view: buildScene(city) };
}

/** The look of every renderer that draws the city: sRGB output, ACES tone mapping at the scene's exposure. */
export function applyTone(renderer: THREE.WebGLRenderer): void {
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = TONE.mapping;
  renderer.toneMappingExposure = TONE.exposure;
}

/** A renderer set up as the bake's: pixel ratio 1, a canvas of exactly width x height, the buffer kept for the read-back. */
export interface FrameTarget {
  readonly renderer: THREE.WebGLRenderer;
  readonly width: number;
  readonly height: number;
}

export function frameTarget(canvas: HTMLCanvasElement, width: number, height: number): FrameTarget {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(1);
  renderer.setSize(width, height, false);
  applyTone(renderer);
  return { renderer, width, height };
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
  return drawCamera(target, stage, stage.path.cameraAt(t), t);
}

/** Draw the stage from a given camera at second `t` (the second moves what moves in the scene): a camera path's frame. */
export function drawCamera(target: FrameTarget, stage: Stage, cam: FlightCamera, t: number): FlightCamera {
  const { view } = stage;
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
