/**
 * The camera of a flight-path frame as a pinhole: where a point of the scene lands in a W x H picture. This is the contract every
 * renderer of a path must meet (Blender in this package; a three.js renderer the same way), and the container test checks Blender
 * against it.
 *
 * Up is the scene's +Y. `fovDeg` is the vertical field of view; `shiftY` moves the view up by that fraction of the height, so a
 * point on the view axis lands at row H/2 + shiftY * H (rows count from the top).
 */
import type { FlightFrame } from '@masia-media-lab/spec';

type V3 = readonly [number, number, number];

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a: V3): V3 => {
  const l = Math.hypot(a[0], a[1], a[2]);
  return [a[0] / l, a[1] / l, a[2] / l];
};

/** The camera's basis: right, up and forward unit vectors. */
export function cameraBasis(f: Pick<FlightFrame, 'eye' | 'look'>): { right: V3; up: V3; forward: V3 } {
  const forward = norm(sub(f.look, f.eye));
  const right = norm(cross(forward, [0, 1, 0]));
  const up = cross(right, forward);
  return { right, up, forward };
}

/** Pixel position (x right, y down, from the top-left corner; pixel centres at .5) of a scene point, or null behind the camera. */
export function projectPoint(f: FlightFrame, p: V3, width: number, height: number): { x: number; y: number; depth: number } | null {
  const { right, up, forward } = cameraBasis(f);
  const d = sub(p, f.eye);
  const z = dot(d, forward);
  if (z <= 0) return null;
  const t = Math.tan((f.fovDeg * Math.PI) / 360);
  const ndcX = dot(d, right) / (z * t * (width / height));
  const ndcY = dot(d, up) / (z * t);
  return { x: width / 2 + (ndcX * width) / 2, y: height / 2 - (ndcY * height) / 2 + (f.shiftY ?? 0) * height, depth: z };
}

/** The horizontal field of view of a frame at an aspect ratio, degrees. */
export function horizontalFovDeg(f: Pick<FlightFrame, 'fovDeg'>, aspect: number): number {
  return (2 * Math.atan(Math.tan((f.fovDeg * Math.PI) / 360) * aspect) * 180) / Math.PI;
}
