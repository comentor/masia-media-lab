import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { applyM4, decodeDepth, encodeDepth, intrinsicsOf, unproject } from '@masia-media-lab/city/pack';
import type { Vec3 } from '@masia-media-lab/city/vec3';
import { invertRigid, lookAtWorldToCamera, pairStats, rigidity, type DepthView } from '../src/camera.ts';

/** The camera arithmetic `verify` rests on, against three.js and against a scene whose depth is known in closed form. */
const intr = intrinsicsOf(256, 144, 40);

describe('matrices', () => {
  it('builds the world-to-view matrix three.js builds for a camera looking from an eye at a target', () => {
    const cases: [Vec3, Vec3][] = [[[0, 50, 0], [0, 0, -200]], [[-748.69, 9234.13, 6779.56], [-810.04, 9174.68, 6980.93]], [[12000, 3000, -500], [0, 0, 0]]];
    for (const [eye, target] of cases) {
      const cam = new THREE.PerspectiveCamera(40, 16 / 9, 1, 1000);
      cam.position.set(...eye);
      cam.up.set(0, 1, 0);
      cam.lookAt(...target);
      cam.updateMatrixWorld();
      const want = cam.matrixWorldInverse.elements;
      const got = lookAtWorldToCamera(eye, target, [0, 1, 0]);
      got.forEach((v, k) => expect(Math.abs(v - (want[k] as number))).toBeLessThan(1e-9 * Math.max(1, Math.abs(eye[0]) + Math.abs(eye[1]) + Math.abs(eye[2]))));
      const r = rigidity(got);
      expect(r.orthoError).toBeLessThan(1e-12);
      expect(r.det).toBeCloseTo(1, 12);
      // the inverse puts the eye at the origin of view space, and back
      const back = applyM4(invertRigid(got), applyM4(got, [1, 2, 3]));
      back.forEach((v, k) => expect(v).toBeCloseTo(([1, 2, 3] as const)[k] as number, 6));
      applyM4(got, eye).forEach((v) => expect(Math.abs(v)).toBeLessThan(1e-6));
    }
  });

  it('tells a matrix that is not rigid', () => {
    const m = lookAtWorldToCamera([0, 10, 0], [0, 0, -50], [0, 1, 0]);
    m[0] = (m[0] as number) * 1.001;
    expect(rigidity(m).orthoError).toBeGreaterThan(1e-4);
  });
});

/** A camera over the plane y = 0 and the exact depth of the plane in each of its pixels. */
function groundView(eye: Vec3, target: Vec3, quantise: { near: number; far: number } | null = null): DepthView {
  const worldToCamera = lookAtWorldToCamera(eye, target, [0, 1, 0]);
  const cameraToWorld = invertRigid(worldToCamera);
  const depth = new Float64Array(intr.width * intr.height);
  for (let y = 0; y < intr.height; y += 1) {
    for (let x = 0; x < intr.width; x += 1) {
      // the world point at depth 1 through this pixel; the plane is where the ray from the eye through it reaches y = 0
      const p = applyM4(cameraToWorld, unproject(intr, x, y, 1));
      const dy = p[1] - eye[1];
      let z = dy < 0 ? -eye[1] / dy : 0;
      if (quantise && z > 0) z = decodeDepth(encodeDepth(z, quantise.near, quantise.far), quantise.near, quantise.far);
      depth[y * intr.width + x] = z;
    }
  }
  return { depth, ids: new Uint8Array(depth.length).map((_, k) => (depth[k] as number) > 0 ? 1 : 0), worldToCamera, cameraToWorld };
}

describe('reprojection', () => {
  // looking 45 degrees down at the ground, so most of the frame is ground and not too oblique to count as one surface
  const a = groundView([0, 200, 0], [0, 0, -200]);
  const b = groundView([3, 201, -4], [2, 0, -205]);

  it('is exact on a plane: 1/z blends linearly across the image', () => {
    const s = pairStats(intr, a, b, 0, 1e-9);
    expect(s.checked).toBeGreaterThan(0.4 * s.covered);
    expect(s.inlierShare).toBe(1);
    expect(s.medianRelError).toBeLessThan(1e-12);
    expect(s.idAgreement).toBe(1);
  });

  it('keeps to the 16-bit step when depth is quantised as the dataset stores it', () => {
    const q = { near: 1, far: 40_000 };
    const s = pairStats(intr, groundView([0, 200, 0], [0, 0, -200], q), groundView([3, 201, -4], [2, 0, -205], q), 0, 2e-3);
    expect(s.inlierShare).toBe(1);
    expect(s.medianRelError).toBeLessThan(Math.log(q.far / q.near) / 65534);
  });

  it('sees a camera that is not where its matrix says', () => {
    // two metres up: a move along the plane would not show, since the plane looks the same from anywhere above it at one height
    const moved = lookAtWorldToCamera([3, 203, -4], [2, 2, -205], [0, 1, 0]);
    const s = pairStats(intr, a, { ...b, worldToCamera: moved, cameraToWorld: invertRigid(moved) }, 0, 2e-3);
    expect(s.medianRelError).toBeGreaterThan(1e-3);
  });

  it('sees depth that is off by a factor', () => {
    const s = pairStats(intr, a, { ...b, depth: b.depth.map((z) => z * 1.002) }, 0, 1e-3);
    expect(s.medianRelError).toBeGreaterThan(1.5e-3);
    expect(s.inlierShare).toBeLessThan(0.01);
  });
});
