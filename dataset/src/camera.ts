/**
 * Camera arithmetic that `verify` and the generator share: inverting a rigid column-major matrix, checking that a matrix
 * is rigid, and moving a point from one frame's pixels into another frame's through depth. Plain numbers only.
 *
 * Projection is the control pack's (`unproject`, `project`, `applyM4` from `@masia-media-lab/city/pack`), so a dataset
 * reads its pixels with the same formulas a pack does.
 */
import { applyM4, project, unproject, type PackIntrinsics } from '@masia-media-lab/city/pack';
import type { Vec3 } from '@masia-media-lab/city/vec3';

const at = (m: readonly number[], k: number): number => m[k] as number;

/** The inverse of a rigid column-major 4x4: the transposed rotation, and minus the transposed rotation times the translation. */
export function invertRigid(m: readonly number[]): number[] {
  const out = new Array<number>(16).fill(0);
  for (let col = 0; col < 3; col += 1) {
    for (let row = 0; row < 3; row += 1) out[col * 4 + row] = at(m, row * 4 + col);
  }
  for (let row = 0; row < 3; row += 1) {
    out[12 + row] = -(at(m, row * 4) * at(m, 12) + at(m, row * 4 + 1) * at(m, 13) + at(m, row * 4 + 2) * at(m, 14));
  }
  out[15] = 1;
  return out;
}

/** How far a column-major 4x4 is from rigid: the largest error of R^T R = I and of the bottom row, and det R. */
export function rigidity(m: readonly number[]): { readonly orthoError: number; readonly det: number } {
  let err = Math.max(Math.abs(at(m, 3)), Math.abs(at(m, 7)), Math.abs(at(m, 11)), Math.abs(at(m, 15) - 1));
  for (let a = 0; a < 3; a += 1) {
    for (let b = 0; b < 3; b += 1) {
      const dot = at(m, a * 4) * at(m, b * 4) + at(m, a * 4 + 1) * at(m, b * 4 + 1) + at(m, a * 4 + 2) * at(m, b * 4 + 2);
      err = Math.max(err, Math.abs(dot - (a === b ? 1 : 0)));
    }
  }
  const det =
    at(m, 0) * (at(m, 5) * at(m, 10) - at(m, 9) * at(m, 6)) -
    at(m, 4) * (at(m, 1) * at(m, 10) - at(m, 9) * at(m, 2)) +
    at(m, 8) * (at(m, 1) * at(m, 6) - at(m, 5) * at(m, 2));
  return { orthoError: err, det };
}

/** The 4x4 a three.js camera at `eye` looking at `target` with `up` gets as its world-to-view matrix, column-major. */
export function lookAtWorldToCamera(eye: Vec3, target: Vec3, up: Vec3): number[] {
  // view +Z points from the target to the eye; +X = up x Z; +Y = Z x X
  const z = norm3([eye[0] - target[0], eye[1] - target[1], eye[2] - target[2]]);
  const x = norm3(cross3(up, z));
  const y = cross3(z, x);
  // cameraToWorld has the axes as its columns and the eye as its translation
  return invertRigid([x[0], x[1], x[2], 0, y[0], y[1], y[2], 0, z[0], z[1], z[2], 0, eye[0], eye[1], eye[2], 1]);
}

const cross3 = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm3 = (a: Vec3): Vec3 => {
  const l = Math.hypot(a[0], a[1], a[2]);
  return [a[0] / l, a[1] / l, a[2] / l];
};

/** One frame as the reprojection check reads it. */
export interface DepthView {
  /** Eye-space depth in metres per pixel, row-major; 0 where there is no geometry. */
  readonly depth: Float64Array;
  /** Object id per pixel. */
  readonly ids: Uint8Array;
  readonly worldToCamera: readonly number[];
  readonly cameraToWorld: readonly number[];
}

/** What one pixel of frame k became in frame k + 1. */
export type PixelFate =
  | { readonly kind: 'empty' } // no geometry in frame k
  | { readonly kind: 'rim' } // geometry, but not inside one smooth surface in frame k (an edge, or a body under a few pixels)
  | { readonly kind: 'behind' } // the point is behind the next camera, or at its eye
  | { readonly kind: 'outside' } // it leaves the next frame (its 2x2 neighbourhood is not inside the image)
  | { readonly kind: 'edge'; readonly idsAgree: boolean } // its neighbourhood in k + 1 is not one smooth surface of one id
  | { readonly kind: 'checked'; readonly relError: number; readonly idsAgree: boolean };

/** Depth ratio across a pixel's neighbours above which they are treated as an edge, not a surface: the check skips them. */
export const SMOOTH_RATIO = 1.02;

/** Whether pixels `ks` are all covered, all one id, and within `SMOOTH_RATIO` of each other in depth. */
function smooth(v: DepthView, ks: readonly number[]): boolean {
  const id = v.ids[ks[0] as number];
  let lo = Infinity;
  let hi = 0;
  for (const k of ks) {
    const z = v.depth[k] as number;
    if (!(z > 0) || v.ids[k] !== id) return false;
    lo = Math.min(lo, z);
    hi = Math.max(hi, z);
  }
  return hi / lo <= SMOOTH_RATIO;
}

/**
 * Pixel (x, y) of frame `a`, through its depth and both cameras, into frame `b`. Only the inside of a surface is checked: the
 * pixel and its four neighbours in `a` must be one smooth surface of one id, and so must the four pixel centres of `b` the
 * point lands between. There `b`'s depth is the bilinear blend of 1/z, which is exact for a plane (1/z is affine in the
 * image for a plane), and the relative error is |z_b - z_expected| / z_expected. Edges and bodies a few pixels across are
 * left out because a pixel there is not a sample of one surface: which body wins it is decided by where the pixel centre
 * falls, which changes from frame to frame. A point that `b` sees covered by something nearer still shows up, as a large
 * error, so the check reads the share of small errors and the median, not the largest error.
 */
export function reprojectPixel(intr: PackIntrinsics, a: DepthView, b: DepthView, x: number, y: number): PixelFate {
  const { width, height } = intr;
  const k = y * width + x;
  const z = a.depth[k] as number;
  if (!(z > 0)) return { kind: 'empty' };
  if (x === 0 || y === 0 || x === width - 1 || y === height - 1 || !smooth(a, [k, k - 1, k + 1, k - width, k + width])) return { kind: 'rim' };
  const world = applyM4(a.cameraToWorld, unproject(intr, x, y, z));
  const v = applyM4(b.worldToCamera, world);
  const zExpected = -v[2];
  if (!(zExpected > 1e-6)) return { kind: 'behind' };
  const [u, w] = project(intr, v);
  const x0 = Math.floor(u);
  const y0 = Math.floor(w);
  if (x0 < 0 || y0 < 0 || x0 + 1 >= width || y0 + 1 >= height) return { kind: 'outside' };
  const n = [y0 * width + x0, y0 * width + x0 + 1, (y0 + 1) * width + x0, (y0 + 1) * width + x0 + 1];
  const id = a.ids[k] as number;
  const idsAgree = n.every((p) => b.ids[p] === id);
  if (!smooth(b, n)) return { kind: 'edge', idsAgree };
  const zs = n.map((p) => b.depth[p] as number);
  const fx = u - x0;
  const fy = w - y0;
  const inv = (1 - fy) * ((1 - fx) / (zs[0] as number) + fx / (zs[1] as number)) + fy * ((1 - fx) / (zs[2] as number) + fx / (zs[3] as number));
  return { kind: 'checked', relError: Math.abs(1 / inv - zExpected) / zExpected, idsAgree };
}

/** What a pair of frames says, summed over every pixel of the first. */
export interface PairStats {
  readonly frame: number;
  /** Pixels of frame k with geometry. */
  readonly covered: number;
  /** Of those, the ones inside one smooth surface in both frames, which got an error. */
  readonly checked: number;
  /** Share of the checked pixels with a relative depth error at or under `tolerance`. */
  readonly inlierShare: number;
  readonly medianRelError: number;
  /** Share of the checked pixels whose four neighbours in k + 1 carry the pixel's own id. */
  readonly idAgreement: number;
}

/** The reprojection statistics of frame `frame` into the next one. */
export function pairStats(intr: PackIntrinsics, a: DepthView, b: DepthView, frame: number, tolerance: number): PairStats {
  const errors: number[] = [];
  let covered = 0;
  let agree = 0;
  for (let y = 0; y < intr.height; y += 1) {
    for (let x = 0; x < intr.width; x += 1) {
      const f = reprojectPixel(intr, a, b, x, y);
      if (f.kind === 'empty') continue;
      covered += 1;
      if (f.kind !== 'checked') continue;
      errors.push(f.relError);
      if (f.idsAgree) agree += 1;
    }
  }
  const sorted = Float64Array.from(errors).sort();
  const checked = sorted.length;
  const median = checked === 0 ? 0 : checked % 2 === 1 ? (sorted[(checked - 1) / 2] as number) : ((sorted[checked / 2 - 1] as number) + (sorted[checked / 2] as number)) / 2;
  let inliers = 0;
  for (const e of sorted) if (e <= tolerance) inliers += 1;
  return {
    frame, covered, checked,
    inlierShare: checked === 0 ? 1 : inliers / checked,
    medianRelError: median,
    idAgreement: checked === 0 ? 1 : agree / checked,
  };
}
