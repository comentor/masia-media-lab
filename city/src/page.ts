/**
 * Browser entry of the render. The page does no animation of its own: `__mml.frame(i)` builds frame `i` from the frame index
 * alone (t = i / fps), renders it and hands back the PNG. No requestAnimationFrame, no Date, no Math.random is read, so a frame
 * is the same whenever and in whatever order it is asked for.
 */
import * as THREE from 'three';
import { buildCity, type City } from './city';
import { flightPath, MINI_FLIGHT, type FlightPath } from './flight';
import { planRungs, type RungPlan } from './rungs';
import { buildScene, TONE, type CityScene } from './scene';

export interface RenderConfig { readonly seed: number; readonly width: number; readonly height: number }

export interface PageInfo {
  readonly seed: number;
  readonly geometryHash: string;
  readonly counts: City['counts'];
  readonly fps: number;
  readonly frames: number;
  readonly seconds: number;
  readonly cruise: number;
  readonly beatSpeed: number;
  readonly rungs: readonly { id: string; distance: number }[];
  readonly beats: FlightPath['beats'];
  readonly triangles: number;
  readonly swingDeg: number;
  readonly clearanceM: number;
  readonly gl: string;
}

export interface FrameResult {
  readonly png: string;
  readonly t: number;
  readonly distance: number;
  readonly rung: number;
  readonly drawCalls: number;
  readonly triangles: number;
  /** The page clock when the frame was drawn (the harness steps it by frame, to prove nothing reads wall time). */
  readonly clockMs: number;
}

let city: City;
let path: FlightPath;
let plan: RungPlan;
let view: CityScene;
let renderer: THREE.WebGLRenderer;
let glName = '';

function init(cfg: RenderConfig): PageInfo {
  const canvas = document.getElementById('c') as HTMLCanvasElement;
  renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(1);
  renderer.setSize(cfg.width, cfg.height, false);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = TONE.mapping;
  renderer.toneMappingExposure = TONE.exposure;
  const gl = renderer.getContext();
  const dbg = gl.getExtension('WEBGL_debug_renderer_info');
  glName = dbg ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL)) : 'unknown';

  city = buildCity(cfg.seed);
  plan = planRungs(city, MINI_FLIGHT);
  path = flightPath(plan.rungs, MINI_FLIGHT);
  view = buildScene(city);
  view.camera.aspect = cfg.width / cfg.height;
  return {
    seed: cfg.seed, geometryHash: city.hash, counts: city.counts, fps: MINI_FLIGHT.fps, frames: path.frames, seconds: MINI_FLIGHT.seconds,
    cruise: path.cruise, beatSpeed: path.beatSpeed, rungs: path.rungs.map((r) => ({ id: r.id, distance: r.distance })), beats: path.beats,
    triangles: view.stats.triangles, swingDeg: plan.swingDeg, clearanceM: plan.clearanceM, gl: glName,
  };
}

function frame(i: number): FrameResult {
  if (!Number.isInteger(i) || i < 0 || i >= path.frames) throw new Error(`frame ${i} is outside 0..${path.frames - 1}`);
  const t = path.frameTime(i);
  const cam = path.cameraAt(t);
  view.update(cam, t);
  renderer.render(view.scene, view.camera);
  return {
    png: (renderer.domElement as HTMLCanvasElement).toDataURL('image/png'),
    t, distance: cam.distance, rung: cam.rung,
    drawCalls: renderer.info.render.calls, triangles: renderer.info.render.triangles,
    clockMs: performance.now(),
  };
}

(window as unknown as { __mml: { init: typeof init; frame: typeof frame } }).__mml = { init, frame };
