/**
 * Camera model (2.5D). Pure functions: the player and the exporter call these, so a push-in looks
 * the same in the browser and in the encoded file.
 *
 *  - Keys are sorted by tMs. Before the first key the camera holds the first key; after the last, the last.
 *  - Between two keys the span uses the ease of the EARLIER key (default linear).
 *  - x, y, rotDeg interpolate linearly in the eased parameter; zoom interpolates geometrically
 *    (z0 * (z1/z0)^e), so a push-in has constant perceived speed.
 *  - No keys = a static identity camera.
 */
import type { Camera, CameraKey, Ease, Layer } from './schema.ts';

export interface CameraState {
  x: number;
  y: number;
  zoom: number;
  rotDeg: number;
}

export const IDENTITY_CAMERA: CameraState = { x: 0, y: 0, zoom: 1, rotDeg: 0 };

export function applyEase(ease: Ease | undefined, t: number): number {
  const u = Math.min(1, Math.max(0, t));
  switch (ease) {
    case 'inOutSine':
      return -(Math.cos(Math.PI * u) - 1) / 2;
    case 'outCubic':
      return 1 - (1 - u) ** 3;
    default:
      return u;
  }
}

const stateOf = (k: CameraKey): CameraState => ({ x: k.x, y: k.y, zoom: k.zoom, rotDeg: k.rotDeg ?? 0 });

export function sampleCamera(camera: Camera, tMs: number): CameraState {
  const keys = camera.keys;
  if (keys.length === 0) return { ...IDENTITY_CAMERA };
  const first = keys[0]!;
  if (tMs <= first.tMs) return stateOf(first);
  const last = keys[keys.length - 1]!;
  if (tMs >= last.tMs) return stateOf(last);
  for (let i = 0; i < keys.length - 1; i += 1) {
    const a = keys[i]!;
    const b = keys[i + 1]!;
    if (tMs < a.tMs || tMs > b.tMs) continue;
    const span = b.tMs - a.tMs;
    const e = span <= 0 ? 1 : applyEase(a.ease, (tMs - a.tMs) / span);
    const lerp = (p: number, q: number): number => p + (q - p) * e;
    return {
      x: lerp(a.x, b.x),
      y: lerp(a.y, b.y),
      zoom: a.zoom * (b.zoom / a.zoom) ** e,
      rotDeg: lerp(a.rotDeg ?? 0, b.rotDeg ?? 0),
    };
  }
  return stateOf(last);
}

/** Parallax factor of a layer depth: 1 at the focal plane (z = 0), 0.5 at z = 1, > 1 for negative z (closer). */
export function parallaxFactor(z: number): number {
  return 1 / (1 + Math.max(z, -0.9));
}

export interface LayerView {
  /** Translation in frame widths / heights, applied after scaling about the frame centre. */
  dx: number;
  dy: number;
  scale: number;
  rotDeg: number;
}

/**
 * How a camera state moves one layer. Text layers are screen-space overlays and ignore the camera
 * (identity view); every other kind follows it by depth:
 *   dx = -x * p, dy = -y * p, scale = 1 + (zoom - 1) * p, rotation = rotDeg   (p = parallaxFactor(z))
 */
export function layerView(cam: CameraState, layer: Pick<Layer, 'kind' | 'z'>): LayerView {
  if (layer.kind === 'text') return { dx: 0, dy: 0, scale: 1, rotDeg: 0 };
  const p = parallaxFactor(layer.z);
  return { dx: -cam.x * p, dy: -cam.y * p, scale: 1 + (cam.zoom - 1) * p, rotDeg: cam.rotDeg };
}

const keyAt = (tMs: number, s: CameraState, ease?: Ease): CameraKey => ({
  tMs,
  x: s.x,
  y: s.y,
  zoom: s.zoom,
  ...(s.rotDeg !== 0 ? { rotDeg: s.rotDeg } : {}),
  ...(ease ? { ease } : {}),
});

/**
 * Cut a camera at scene time `cutMs` into the part before and the part after (the tail re-based to 0).
 * Both halves hold the exact camera state at the cut, so the picture does not jump across the seam.
 * Limit: an eased span that the cut falls into is re-eased over each half, so position and zoom are
 * continuous at the seam but the speed there is not (linear spans are exact).
 */
export function splitCamera(camera: Camera, cutMs: number): { head: Camera; tail: Camera; stateAtCut: CameraState | null } {
  const keys = camera.keys;
  if (keys.length === 0) return { head: { keys: [] }, tail: { keys: [] }, stateAtCut: null };
  const last = keys[keys.length - 1]!;
  const state = sampleCamera(camera, cutMs);
  const before = keys.filter((k) => k.tMs < cutMs).map((k) => ({ ...k }));
  const head: CameraKey[] = cutMs > last.tMs ? before : before.length > 0 ? [...before, keyAt(cutMs, state)] : [keyAt(0, state)];
  let tail: CameraKey[];
  if (cutMs >= last.tMs) tail = [keyAt(0, state)];
  else if (cutMs < keys[0]!.tMs) tail = keys.map((k) => ({ ...k, tMs: k.tMs - cutMs }));
  else {
    const span = [...keys].reverse().find((k) => k.tMs <= cutMs);
    tail = [keyAt(0, state, span?.ease), ...keys.filter((k) => k.tMs > cutMs).map((k) => ({ ...k, tMs: k.tMs - cutMs }))];
  }
  return { head: { keys: head }, tail: { keys: tail }, stateAtCut: state };
}
