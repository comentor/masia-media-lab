import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DEPTH_CODE_NONE, applyM4, decodeDepth, project, unproject, type PackIntrinsics } from '@masia-media-lab/city/pack';
import { decodePng, type PngImage } from '@masia-media-lab/city/png';
import type { Vec3 } from '@masia-media-lab/city/vec3';
import { SPHERE_ID_OF_OBJECT } from '../src/control-ids';
import { filmParams, type FilmSceneId, type SphereParamsInput } from '../src/params';
import { buildSphere, poseAt } from '../src/scene';

/**
 * Frame a of a pack carried into frame b through depth and the two cameras: every pixel of a static part is lifted to world space
 * with a's depth and a's camera, put down with b's camera, and compared with what b holds there. Only the numbers in the pack are
 * used, so a wrong depth encoding, a wrong camera record or a convention the reader would get wrong all show up as error here.
 */
export interface Reprojection {
  /** Pixels of a with geometry of a static id. */
  readonly candidates: number;
  /** Of those, the ones that land inside b. */
  readonly inFrame: number;
  /** Of those, the ones b shows with the same id (the rest are hidden in b, or at an edge). */
  readonly sameId: number;
  /** Median of |depth carried from a - depth in b| / depth in b over the same-id pixels. */
  readonly medianRelError: number;
  /** Share of the in-frame pixels with the same id and a relative error under `tolerance`. */
  readonly inlierShare: number;
}

interface CameraFile {
  intrinsics: PackIntrinsics;
  frames: { frame: number; near: number; far: number; worldToCamera: number[] }[];
}

const pad = (i: number): string => `f${String(i).padStart(4, '0')}.png`;
const png = (dir: string, pass: string, i: number): PngImage => decodePng(readFileSync(join(dir, pass, pad(i))));

/** The inverse of a rigid column-major world-to-view matrix, applied to a view-space point: R^T (p - t). */
function viewToWorld(m: readonly number[], p: Vec3): Vec3 {
  const d = [p[0] - (m[12] as number), p[1] - (m[13] as number), p[2] - (m[14] as number)];
  const col = (c: number): number => (m[c * 4] as number) * (d[0] as number) + (m[c * 4 + 1] as number) * (d[1] as number) + (m[c * 4 + 2] as number) * (d[2] as number);
  return [col(0), col(1), col(2)];
}

/**
 * Carry frame `a` of the pack in `dir` into frame `b`. `cameraForB` replaces b's camera with another written frame's (the
 * negative control: carry a into b as if the camera had not moved).
 */
export function reproject(dir: string, a: number, b: number, staticIds: ReadonlySet<number>, tolerance = 0.01, cameraForB = b): Reprojection {
  const cam = JSON.parse(readFileSync(join(dir, 'camera.json'), 'utf8')) as CameraFile;
  const frame = (i: number) => {
    const f = cam.frames.find((c) => c.frame === i);
    if (!f) throw new Error(`frame ${i} is not in ${dir}`);
    return f;
  };
  const [fa, fb, fcam] = [frame(a), frame(b), frame(cameraForB)];
  const intr = cam.intrinsics;
  const { width: w, height: h } = intr;
  const [depthA, idsA, depthB, idsB] = [png(dir, 'depth', a), png(dir, 'ids', a), png(dir, 'depth', b), png(dir, 'ids', b)];
  let candidates = 0;
  let inFrame = 0;
  let sameId = 0;
  let inliers = 0;
  const errors: number[] = [];
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const p = y * w + x;
      const id = idsA.samples[p] as number;
      const code = depthA.samples[p] as number;
      if (!staticIds.has(id) || code === DEPTH_CODE_NONE) continue;
      candidates += 1;
      const world = viewToWorld(fa.worldToCamera, unproject(intr, x, y, decodeDepth(code, fa.near, fa.far)));
      const v = applyM4(fcam.worldToCamera, world);
      if (v[2] >= 0) continue;
      const [u, t] = project(intr, v);
      const xb = Math.round(u);
      const yb = Math.round(t);
      if (xb < 0 || yb < 0 || xb >= w || yb >= h) continue;
      inFrame += 1;
      const q = yb * w + xb;
      if ((idsB.samples[q] as number) !== id) continue;
      sameId += 1;
      const zb = decodeDepth(depthB.samples[q] as number, fb.near, fb.far);
      const rel = Math.abs(-v[2] - zb) / zb;
      errors.push(rel);
      if (rel < tolerance) inliers += 1;
    }
  }
  errors.sort((m, n) => m - n);
  return {
    candidates, inFrame, sameId,
    medianRelError: errors.length ? (errors[errors.length >> 1] as number) : Number.NaN,
    inlierShare: inFrame ? inliers / inFrame : 0,
  };
}

/**
 * The ids none of whose parts move between layer seconds ta and tb of a scene: the model is posed in node (no GL) at both
 * seconds and every part's world matrix compared. A pose never touches a vertex (scene.ts), so the matrices are the motion.
 */
export function staticIds(scene: FilmSceneId, ta: number, tb: number, over: SphereParamsInput = {}): Set<number> {
  const params = filmParams(scene, over);
  const rig = buildSphere(params);
  const at = (t: number): Map<string, number[]> => {
    rig.apply(poseAt(params, t), 16 / 9);
    rig.scene.updateMatrixWorld(true);
    const out = new Map<string, number[]>();
    rig.scene.traverse((o) => { if (SPHERE_ID_OF_OBJECT[o.name] !== undefined) out.set(`${o.name}#${o.id}`, [...o.matrixWorld.elements, o.visible ? 1 : 0]); });
    return out;
  };
  const [ma, mb] = [at(ta), at(tb)];
  const moving = new Set<number>();
  const present = new Set<number>();
  for (const [key, ea] of ma) {
    const id = SPHERE_ID_OF_OBJECT[key.slice(0, key.indexOf('#'))] as number;
    present.add(id);
    const eb = mb.get(key) as number[];
    if (ea.some((v, k) => Math.abs(v - (eb[k] as number)) > 1e-9)) moving.add(id);
  }
  rig.dispose();
  return new Set([...present].filter((id) => !moving.has(id)));
}
