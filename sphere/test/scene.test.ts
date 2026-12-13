import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { filmParams, sphereParams } from '../src/params';
import { buildSphere, poseAt, toneOf } from '../src/scene';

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
