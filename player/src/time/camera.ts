import type { CameraKey, EaseName } from '../types.ts';
import { ease, lerp } from './easing.ts';

/**
 * The 2.5D camera. State at one instant:
 *   x, y     where the camera looks, in frame units (1 = one full frame width / height)
 *   zoom     1 = framed as authored; > 1 closer
 *   rotDeg   roll, degrees, clockwise
 */
export interface CameraState {
  x: number;
  y: number;
  zoom: number;
  rotDeg: number;
}

export const IDENTITY_CAMERA: CameraState = Object.freeze({ x: 0, y: 0, zoom: 1, rotDeg: 0 });

const isSorted = (keys: readonly CameraKey[]): boolean => keys.every((k, i) => i === 0 || keys[i - 1]!.tMs <= k.tMs);

/**
 * Camera state at scene-local time `tMs`. Keys hold before the first and after the last. A key's `ease` shapes the
 * segment that LEAVES it (key i to key i+1); the default is `inOutSine`, the move a camera operator makes.
 * Zoom interpolates geometrically (in log space), so a 1x -> 2x move feels as even as a 2x -> 4x one; x, y and the
 * roll interpolate linearly. Unsorted keys are sorted on a copy; the input is never mutated.
 */
export function sampleCamera(keys: readonly CameraKey[], tMs: number, defaultEase: EaseName = 'inOutSine'): CameraState {
  if (keys.length === 0) return IDENTITY_CAMERA;
  const ks = isSorted(keys) ? keys : [...keys].sort((a, b) => a.tMs - b.tMs);
  const first = ks[0]!;
  const last = ks[ks.length - 1]!;
  if (tMs >= last.tMs) return stateOf(last);
  if (tMs < first.tMs) return stateOf(first);
  // the segment [i, i+1] with ks[i].tMs <= tMs < ks[i+1].tMs (binary search); two keys at one instant make a cut,
  // and the later one is in force from that instant
  let lo = 0;
  let hi = ks.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (ks[mid]!.tMs <= tMs) lo = mid;
    else hi = mid;
  }
  const a = ks[lo]!;
  const b = ks[hi]!;
  if (tMs === a.tMs) return stateOf(a);
  const e = ease(a.ease ?? defaultEase, (tMs - a.tMs) / (b.tMs - a.tMs));
  return {
    x: lerp(a.x, b.x, e),
    y: lerp(a.y, b.y, e),
    zoom: Math.exp(lerp(Math.log(safeZoom(a.zoom)), Math.log(safeZoom(b.zoom)), e)),
    rotDeg: lerp(a.rotDeg ?? 0, b.rotDeg ?? 0, e),
  };
}

const safeZoom = (z: number): number => (z > 1e-6 ? z : 1e-6);
const stateOf = (k: CameraKey): CameraState => ({ x: k.x, y: k.y, zoom: safeZoom(k.zoom), rotDeg: k.rotDeg ?? 0 });

/**
 * One layer's view of the camera. `z` is the layer's parallax depth, a scroll factor:
 *   z = 0   locked to the screen (captions, overlays); the camera does not touch it
 *   z = 1   the reference plane: pans by the full camera move, scales by the full zoom
 *   z < 1   far (sky, stars): moves and scales less
 *   z > 1   near (foreground): moves and scales more
 * Pan scales linearly with z, zoom as zoom^z, roll as min(z, 1): all three are 0 at z = 0 and continuous in z.
 *
 * Screen position of a layer point p (design pixels, frame center c):
 *     p' = c + R(roll) * scale * (p - c - z * (x * w, y * h))
 */
export interface LayerView {
  scale: number;
  rotRad: number;
  /** Pre-scale offset of the layer content, design pixels. */
  panX: number;
  panY: number;
}

export function layerView(cam: CameraState, z: number, frame: { w: number; h: number }): LayerView {
  const depth = z > 0 ? z : 0;
  return {
    scale: cam.zoom ** depth,
    rotRad: (cam.rotDeg * Math.PI * Math.min(depth, 1)) / 180,
    panX: -depth * cam.x * frame.w,
    panY: -depth * cam.y * frame.h,
  };
}

/** The layer view as a Canvas2D matrix applied about the frame center: translate, rotate, scale, translate. */
export function applyLayerView(
  ctx: Pick<CanvasRenderingContext2D, 'translate' | 'rotate' | 'scale'>,
  view: LayerView,
  frame: { w: number; h: number },
): void {
  ctx.translate(frame.w / 2, frame.h / 2);
  if (view.rotRad !== 0) ctx.rotate(view.rotRad);
  if (view.scale !== 1) ctx.scale(view.scale, view.scale);
  ctx.translate(-frame.w / 2 + view.panX, -frame.h / 2 + view.panY);
}

/** Where a layer point lands on screen under a view (the formula above, for tests and hit-testing). */
export function projectPoint(view: LayerView, frame: { w: number; h: number }, p: { x: number; y: number }): { x: number; y: number } {
  const dx = (p.x - frame.w / 2 + view.panX) * view.scale;
  const dy = (p.y - frame.h / 2 + view.panY) * view.scale;
  const c = Math.cos(view.rotRad);
  const s = Math.sin(view.rotRad);
  return { x: frame.w / 2 + dx * c - dy * s, y: frame.h / 2 + dx * s + dy * c };
}
