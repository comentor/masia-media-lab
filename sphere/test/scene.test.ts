import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { filmParams, sphereParams, type SphereParamsInput } from '../src/params';
import { buildSphere, poseAt, sameBuild, toneOf } from '../src/scene';

/** The three.js scene in Node: no GL is needed to build it, pose it and hash its geometry. */
describe('buildSphere: the scene, no GL needed', () => {
  it('builds the home sphere, its four petals, the rails and the capsule with its hatch', () => {
    const rig = buildSphere(sphereParams({ subject: 'both' }));
    const names = new Set<string>();
    rig.scene.traverse((o) => names.add(o.name));
    for (const n of ['home-skin', 'petal-0', 'petal-1', 'petal-2', 'petal-3', 'rail-knee1', 'rail-knee2', 'sled', 'capsule', 'capsule-hatch', 'capsule-skin'])
      expect(names.has(n), n).toBe(true);
    expect(rig.triangles).toBeGreaterThan(10_000);
    rig.dispose();
  });

  it('subject decides what is built', () => {
    const city = buildSphere(sphereParams({ subject: 'city' }));
    const capsule = buildSphere(sphereParams({ subject: 'capsule' }));
    expect(city.scene.getObjectByName('capsule')).toBeUndefined();
    expect(capsule.scene.getObjectByName('home')).toBeUndefined();
    expect(capsule.scene.getObjectByName('capsule')).toBeDefined();
  });

  it('a skin swap leaves the geometry hash alone; a pose changes it', () => {
    const p = filmParams('s04', { openAtS: -1, ejectAtS: -1 });
    const rig = buildSphere(p);
    rig.apply(poseAt(p, 0), 16 / 9);
    const bare = rig.geometryHash();
    const tex = new THREE.DataTexture(new Uint8Array([255, 0, 0, 255]), 1, 1);
    rig.setSkin(tex);
    rig.apply(poseAt(p, 0), 16 / 9);
    expect(rig.geometryHash()).toBe(bare);
    expect(rig.materials.skin.map).toBe(tex);
    expect(rig.materials.ballSkin.map).toBe(tex);
    const open = sphereParams({ ...p, open: 1 });
    rig.apply(poseAt(open, 0), 16 / 9);
    expect(rig.geometryHash()).not.toBe(bare);
  });

  it('the same params build the same geometry; the patina seed changes the vertex colours', () => {
    const a = buildSphere(sphereParams({ tone: 'patina', seed: 7 }));
    const b = buildSphere(sphereParams({ tone: 'patina', seed: 7 }));
    const c = buildSphere(sphereParams({ tone: 'patina', seed: 8 }));
    const p = sphereParams({ openAtS: -1, ejectAtS: -1 });
    for (const r of [a, b, c]) r.apply(poseAt(p, 0), 1);
    expect(a.geometryHash()).toBe(b.geometryHash());
    expect(a.geometryHash()).not.toBe(c.geometryHash());
    expect(toneOf('uniform', 1, 'home')(3, 4)).toEqual([1, 1, 1]);
  });

  it('the camera is set from the pose', () => {
    const p = filmParams('s05');
    const rig = buildSphere(p);
    const pose = poseAt(p, 2);
    rig.apply(pose, 2);
    expect(rig.camera.position.toArray()).toEqual([...pose.camera.position]);
    expect(rig.camera.aspect).toBe(2);
    expect(rig.materials.halo.uniforms.opacity!.value).toBeGreaterThan(0);
  });
});

/**
 * Geometry hashes of a layer that sets none of the new knobs, taken with the package as it was before they grew (the nest timings
 * hard-wired as defaults, no second sphere, no hatch timing). The hash covers every vertex buffer and world matrix.
 */
const PINS_BEFORE: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  none: { '0': '3101203db9e9822d', '4.2': '7977e1293abfa129', '9.5': 'd7bf9dcbe094c026', '12': 'f7bba5ae55f99dc4', '15': '4cc27a30f5e32d65' },
  /** Scene 3's params as the film spec holds them before this package's patch. */
  s03: { '0': '3101203db9e9822d', '12': '3101203db9e9822d', '24': '3101203db9e9822d' },
};
const S03_BEFORE: SphereParamsInput = { openAtS: -1, ejectAtS: -1, slowmo: 1, camTarget: 'subject', camDist: 75, camDistFrom: 900, camMoveS: 22, camAz: -40, camAzRate: 1.2, camEl: 10 };

function hashes(input: SphereParamsInput, times: readonly string[]): Record<string, string> {
  const p = sphereParams(input);
  const rig = buildSphere(p);
  const out: Record<string, string> = {};
  for (const t of times) {
    rig.apply(poseAt(p, Number(t)), 16 / 9);
    out[t] = rig.geometryHash();
  }
  rig.dispose();
  return out;
}

describe('old layers draw what they drew', () => {
  it('a layer with no params: the same geometry, second by second, as before the knobs of this change', () => {
    expect(hashes({}, Object.keys(PINS_BEFORE.none!))).toEqual(PINS_BEFORE.none);
  });

  it("scene 3's old params: the same geometry as before", () => {
    expect(hashes(S03_BEFORE, Object.keys(PINS_BEFORE.s03!))).toEqual(PINS_BEFORE.s03);
  });

  it('the second sphere off, wherever its knobs stand, changes nothing', () => {
    const far = { secondDist: 900, secondAz: -30, secondEl: 40, secondScale: 3, secondSpin: 10, secondNest: false, secondOpen: 1 };
    expect(hashes(far, Object.keys(PINS_BEFORE.none!))).toEqual(PINS_BEFORE.none);
  });
});

describe('the second sphere in the scene', () => {
  const names = (input: SphereParamsInput): Set<string> => {
    const rig = buildSphere(sphereParams(input));
    const out = new Set<string>();
    rig.scene.traverse((o) => out.add(o.name));
    rig.dispose();
    return out;
  };

  it('is built only when on: a whole home sphere with its own nest, petals and rails and no capsule, beside the first', () => {
    const one = names({});
    const two = names({ second: true });
    for (const n of one) expect(two.has(n), n).toBe(true);
    for (const n of ['second', 'second-skin', 'second-petal-0-skin', 'second-petal-3-hinge', 'second-nest-well', 'second-rail-knee2', 'second-sled'])
      expect(two.has(n), n).toBe(true);
    expect([...one].some((n) => n.startsWith('second'))).toBe(false);
    expect([...two].filter((n) => n.startsWith('second-capsule'))).toEqual([]);
  });

  it('without its own nest it is a whole skin', () => {
    const bare = names({ second: true, secondNest: false });
    expect(bare.has('second-skin')).toBe(true);
    expect([...bare].filter((n) => n.startsWith('second-') && n !== 'second-skin')).toEqual([]);
  });

  it('stands at its placement, scaled, and its own petals open with secondOpen', () => {
    const p = sphereParams({ second: true, secondDist: 200, secondAz: 90, secondEl: 0, secondScale: 0.5 });
    const rig = buildSphere(p);
    rig.apply(poseAt(p, 0), 16 / 9);
    rig.scene.updateMatrixWorld(true);
    const g = rig.scene.getObjectByName('second')!;
    const at = new THREE.Vector3().setFromMatrixPosition(g.matrixWorld);
    expect(at.x).toBeCloseTo(200, 6);
    expect(new THREE.Vector3().setFromMatrixScale(g.matrixWorld).x).toBeCloseTo(0.5, 9);
    const shut = rig.geometryHash();
    const open = sphereParams({ ...p, secondOpen: 1 });
    rig.apply(poseAt(open, 0), 16 / 9);
    expect(rig.geometryHash()).not.toBe(shut);
    rig.dispose();
  });

  it('turning it on or off, or its nest, needs a rebuild; moving it does not', () => {
    const a = sphereParams({});
    expect(sameBuild(a, sphereParams({ second: true }))).toBe(false);
    expect(sameBuild(sphereParams({ second: true }), sphereParams({ second: true, secondNest: false }))).toBe(false);
    expect(sameBuild(sphereParams({ second: true }), sphereParams({ second: true, secondAz: 10, secondOpen: 1, secondScale: 2 }))).toBe(true);
    expect(sameBuild(a, sphereParams({ open: 1, hatchAtS: 3 }))).toBe(true);
  });
});
