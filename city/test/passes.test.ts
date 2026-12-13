import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { buildCity } from '../src/city';
import { ID, ID_LEGEND, NOT_SOLID } from '../src/pack';
import { classify } from '../src/passes';
import { buildScene } from '../src/scene';

/**
 * The passes draw the scene the bake draws, so the pack is only honest while every drawable in that scene is accounted
 * for. Sorting needs no GL, so this file holds the whole scene to the legend in node.
 */
const scene = buildScene(buildCity(1)).scene;

describe('classify: nothing the scene draws is left out of the pack', () => {
  it('sorts every drawable into an id or into the not-solid list', () => {
    const { solids, hidden } = classify(scene);
    const drawables: THREE.Object3D[] = [];
    scene.traverse((o) => { if (o instanceof THREE.Mesh || o instanceof THREE.Points || o instanceof THREE.Line) drawables.push(o); });
    expect(drawables.length).toBeGreaterThan(0);
    expect(solids.length + hidden.length).toBe(drawables.length);
  });

  it('gives the bodies the pack names their ids', () => {
    const { ids } = classify(scene);
    expect(ids).toEqual({
      skin: ID.skin, 'skin-lit': ID.skin, gatePads: ID.gatePad, avenues: ID.avenue, hoops: ID.hoop, discs: ID.disc,
      blobs: ID.blob, homesLit: ID.home, homesDark: ID.home, 'masia-sphere': ID.heart, ember: ID.ember,
    });
    // Every id but the sky is actually drawn by something; an id nothing can carry is a legend that lies.
    expect(new Set(Object.values(ids))).toEqual(new Set(ID_LEGEND.slice(1).map((e) => e.id)));
  });

  it('hides exactly the layers with no depth of their own', () => {
    const { hidden } = classify(scene);
    expect(hidden.map((o) => o.name).sort()).toEqual([...NOT_SOLID].sort());
  });

  it('refuses a drawable that is in neither table', () => {
    const extra = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial());
    extra.name = 'a-new-thing';
    scene.add(extra);
    try {
      expect(() => classify(scene)).toThrow(/"a-new-thing".*classify it in pack.ts/);
    } finally {
      scene.remove(extra);
    }
    expect(() => classify(scene)).not.toThrow();
  });
});
