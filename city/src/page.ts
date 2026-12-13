/**
 * Browser entry of the render. The page does no animation of its own: `__mml.frame(i)` builds frame `i` from the frame index
 * alone (t = i / fps), renders it and hands back the PNG. No requestAnimationFrame, no Date, no Math.random is read, so a frame
 * is the same whenever and in whatever order it is asked for. The drawing itself is `frame.ts`, which the viewer's exact-frame
 * mode calls too.
 */
import type { City } from './city';
import type { FlightPath } from './flight';
import { buildStage, frameTarget, glRendererName, renderFrame, type FrameTarget, type RenderedFrame, type Stage } from './frame';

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

export interface FrameResult extends RenderedFrame {
  /** The page clock when the frame was drawn (the harness steps it by frame, to prove nothing reads wall time). */
  readonly clockMs: number;
}

let stage: Stage;
let target: FrameTarget;

function init(cfg: RenderConfig): PageInfo {
  target = frameTarget(document.getElementById('c') as HTMLCanvasElement, cfg.width, cfg.height);
  const gl = glRendererName(target.renderer);
  stage = buildStage(cfg.seed);
  const { city, plan, path, view } = stage;
  return {
    seed: cfg.seed, geometryHash: city.hash, counts: city.counts, fps: path.variant.fps, frames: path.frames, seconds: path.variant.seconds,
    cruise: path.cruise, beatSpeed: path.beatSpeed, rungs: path.rungs.map((r) => ({ id: r.id, distance: r.distance })), beats: path.beats,
    triangles: view.stats.triangles, swingDeg: plan.swingDeg, clearanceM: plan.clearanceM, gl,
  };
}

function frame(i: number): FrameResult {
  return { ...renderFrame(target, stage, i), clockMs: performance.now() };
}

(window as unknown as { __mml: { init: typeof init; frame: typeof frame } }).__mml = { init, frame };
