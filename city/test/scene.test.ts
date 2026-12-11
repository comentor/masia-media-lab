import { beforeAll, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { buildCity, type City } from '../src/city';
import { flightPath, MINI_FLIGHT } from '../src/flight';
import { cityRungs } from '../src/rungs';
import { buildScene, TONE, type CityScene } from '../src/scene';

let city: City;
let view: CityScene;
beforeAll(() => { city = buildCity(1); view = buildScene(city); });

describe('scene: built from the generator, no GL needed', () => {
  it('draws one instanced mesh per kind, with the generator counts', () => {
    const byName = new Map<string, THREE.InstancedMesh>();
    view.scene.traverse((o) => { if (o instanceof THREE.InstancedMesh) byName.set(o.name, o); });
    expect([...byName.keys()].sort()).toEqual(['avenues', 'blobs', 'discs', 'gatePads', 'homesDark', 'homesLit', 'hoops']);
    expect(byName.get('discs')!.count).toBe(846 * 3);
    expect(byName.get('hoops')!.count).toBe(2520);
    expect(byName.get('blobs')!.count).toBe(city.parts.blobs.count);
    for (const m of byName.values()) expect(m.frustumCulled).toBe(false);
  });

  it('light is one key, one rim and one fill; never a point light', () => {
    const lights: THREE.Light[] = [];
    view.scene.traverse((o) => { if (o instanceof THREE.Light) lights.push(o); });
    expect(lights.map((l) => l.type).sort()).toEqual(['DirectionalLight', 'DirectionalLight', 'HemisphereLight']);
    expect(lights.some((l) => l.type === 'PointLight')).toBe(false);
  });

  it('ACES tone mapping at exposure 1.85', () => {
    expect(TONE.mapping).toBe(THREE.ACESFilmicToneMapping);
    expect(TONE.exposure).toBe(1.85);
  });

  it('the Masia sphere is placed on the hero grono, and its ember on the sphere', () => {
    const hero = view.scene.getObjectByName('masia-sphere')!;
    expect(hero.position.toArray()).toEqual([...city.hero.center]);
    expect(view.scene.getObjectByName('ember')!.position.toArray()).toEqual([...city.hero.center]);
  });

  it('update() puts the camera where the flight says and the sky on the eye', () => {
    const path = flightPath(cityRungs(city), MINI_FLIGHT);
    const cam = path.cameraAt(2.4);
    view.update(cam, 2.4);
    expect(view.camera.position.toArray()).toEqual([...cam.position]);
    expect(view.camera.far).toBe(cam.far);
    expect(view.uniforms.time.value).toBe(2.4);
    for (const f of view.followers) expect(f.position.toArray()).toEqual([...cam.position]);
  });

  it('counts a triangle budget the render can be judged by', () => {
    expect(view.stats.triangles).toBeGreaterThan(500_000);
    expect(view.stats.triangles).toBeLessThan(3_000_000);
  });
});
