/**
 * Browser entry of the render. The page does no animation of its own: `__mml.frame(i)` builds frame `i` from the frame index
 * alone (t = i / fps), renders it and hands back the PNG. No requestAnimationFrame, no Date, no Math.random is read, so a frame
 * is the same whenever and in whatever order it is asked for. The drawing itself is `frame.ts`, which the viewer's exact-frame
 * mode calls too.
 */
import type * as THREE from 'three';
import type { City } from './city';
import { DEFAULT_FLIGHT, flightNamed, type FlightPath } from './flight';
import { buildStage, frameTarget, glRendererName, renderFrame, type FrameTarget, type RenderedFrame, type Stage } from './frame';

/** `flight` names the flight (see `FLIGHTS`); left out, it is the default one. */
export interface RenderConfig { readonly seed: number; readonly width: number; readonly height: number; readonly flight?: string }

export interface PageInfo {
  readonly seed: number;
  /** The name of the flight. */
  readonly flight: string;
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

export interface FrameResult extends RenderedFrame {
  /** The page clock when the frame was drawn (the harness steps it by frame, to prove nothing reads wall time). */
  readonly clockMs: number;
}

let stage: Stage;
let target: FrameTarget;

function init(cfg: RenderConfig): PageInfo {
  target = frameTarget(document.getElementById('c') as HTMLCanvasElement, cfg.width, cfg.height);
  const gl = glRendererName(target.renderer);
  stage = buildStage(cfg.seed, cfg.flight === undefined ? DEFAULT_FLIGHT : flightNamed(cfg.flight));
  const { city, plan, path, view } = stage;
  return {
    seed: cfg.seed, flight: path.variant.id, geometryHash: city.hash, counts: city.counts, fps: path.variant.fps, frames: path.frames, seconds: path.variant.seconds,
    cruise: path.cruise, beatSpeed: path.beatSpeed, rungs: path.rungs.map((r) => ({ id: r.id, distance: r.distance })), beats: path.beats,
    triangles: view.stats.triangles, swingDeg: plan.swingDeg, clearanceM: plan.clearanceM, gl,
  };
}

function frame(i: number): FrameResult {
  return { ...renderFrame(target, stage, i), clockMs: performance.now() };
}

/**
 * What the control pack renders its geometry passes from (`src/control-page.ts`). It hands back the very renderer, scene and
 * camera this file just drew beauty with, so a pass cannot drift from the picture it describes.
 */
export interface PageInternals {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene: THREE.Scene;
  readonly camera: THREE.PerspectiveCamera;
  readonly city: City;
  readonly path: FlightPath;
}

const internals = (): PageInternals => ({ renderer: target.renderer, scene: stage.view.scene, camera: stage.view.camera, city: stage.city, path: stage.path });

(window as unknown as { __mml: { init: typeof init; frame: typeof frame; internals: typeof internals } }).__mml = { init, frame, internals };
