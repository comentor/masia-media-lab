import { beforeAll, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { buildCity, type City } from '../src/city';
import { flightPath, MINI_FLIGHT } from '../src/flight';
import { ID_OF_OBJECT, NOT_SOLID } from '../src/pack';
import { classify } from '../src/passes';
import { cityRungs } from '../src/rungs';
import { buildScene, TONE, toneOf, VACUUM_TONE, type CityScene } from '../src/scene';
import {
  assignSurfaces, SHADOW_MAP_SIZE, shadowFit, SINGLE_SURFACE, SUN_DIR, SUN_RADIANCE, SURFACE_IDS, SURFACES, VACUUM_EXPOSURE,
} from '../src/vacuum';
import { SURFACE_ATTRIBUTE } from '../src/vacuum-material';

let city: City;
let day: CityScene; // the default look
let vac: CityScene; // the vacuum look
beforeAll(() => { city = buildCity(1); day = buildScene(city); vac = buildScene(city, 'vacuum'); });

const meshes = (view: CityScene): Map<string, THREE.Mesh> => {
  const out = new Map<string, THREE.Mesh>();
  view.scene.traverse((o) => { if (o instanceof THREE.Mesh) out.set(o.name, o); });
  return out;
};
const lights = (view: CityScene): THREE.Light[] => {
  const out: THREE.Light[] = [];
  view.scene.traverse((o) => { if (o instanceof THREE.Light) out.push(o); });
  return out;
};

describe('vacuum scene: one light, the Sun, and nothing else', () => {
  it('has exactly one light and it is directional', () => {
    const all = lights(vac);
    expect(all.map((l) => l.type)).toEqual(['DirectionalLight']);
    // no ambient, hemisphere, point, spot, rect-area, no light probe, no environment, no fog, no background to scatter anything
    expect(all.some((l) => l instanceof THREE.AmbientLight || l instanceof THREE.HemisphereLight || (l as { isLightProbe?: boolean }).isLightProbe)).toBe(false);
    expect(vac.scene.fog).toBeNull();
    expect(vac.scene.background).toBeNull();
    expect(vac.scene.environment).toBeNull();
    let probes = 0;
    vac.scene.traverse((o) => { if ((o as { isLightProbe?: boolean }).isLightProbe) probes += 1; });
    expect(probes).toBe(0);
  });

  it('the Sun is white, shines from SUN_DIR, and its rays are parallel (a directional light has no position to be near)', () => {
    const sun = lights(vac)[0] as THREE.DirectionalLight;
    expect(sun.color.getHex()).toBe(0xffffff);
    expect(sun.intensity).toBeCloseTo(SUN_RADIANCE * Math.PI, 12);
    const toSun = sun.position.clone().sub(sun.target.position).normalize();
    expect(toSun.toArray()).toEqual([...SUN_DIR].map((c) => expect.closeTo(c, 12)));
  });

  it('is fixed in the world: a child of the scene, not of the camera, and no frame of the flight turns it', () => {
    const sun = lights(vac)[0] as THREE.DirectionalLight;
    expect(sun.parent).toBe(vac.scene);
    expect(vac.camera.children).toHaveLength(0);
    expect(vac.followers).not.toContain(sun);
    const path = flightPath(cityRungs(city), MINI_FLIGHT);
    for (const t of [0, 1.7, 3.3, 5.9]) {
      vac.update(path.cameraAt(t), t);
      // A directional light has no place, only a direction: what follows the view is where its shadow map stands, along that direction.
      const toSun = sun.position.clone().sub(sun.target.position).normalize();
      expect(toSun.toArray(), `t = ${t}`).toEqual([...SUN_DIR].map((c) => expect.closeTo(c, 9)));
      expect(sun.parent).toBe(vac.scene);
    }
  });

  it('casts a shadow: the Sun does, every solid casts and receives it, and the box it covers follows the view', () => {
    const sun = lights(vac)[0] as THREE.DirectionalLight;
    expect(sun.castShadow).toBe(true);
    expect(sun.shadow.mapSize.toArray()).toEqual([SHADOW_MAP_SIZE, SHADOW_MAP_SIZE]);
    for (const [name, mesh] of meshes(vac)) {
      if (NOT_SOLID.includes(name)) continue;
      expect(mesh.castShadow, name).toBe(true);
      expect(mesh.receiveShadow, name).toBe(true);
    }
    const path = flightPath(cityRungs(city), MINI_FLIGHT);
    for (const t of [0, 2, 5.9]) {
      const cam = path.cameraAt(t);
      vac.update(cam, t);
      const fit = shadowFit(cam.target, cam.distance);
      expect(sun.target.position.toArray(), `t = ${t}`).toEqual([...fit.centre]);
      expect(sun.shadow.camera.right, `t = ${t}`).toBe(fit.reach);
      expect(sun.shadow.camera.far, `t = ${t}`).toBe(fit.far);
      expect(sun.shadow.normalBias, `t = ${t}`).toBe(fit.normalBias);
    }
  });

  it('the default look has no shadow at all', () => {
    for (const l of lights(day)) expect(l.castShadow, l.type).toBe(false);
    for (const [name, mesh] of meshes(day)) { expect(mesh.castShadow, name).toBe(false); expect(mesh.receiveShadow, name).toBe(false); }
  });

  it('draws no sky, no stars, no aurora and no membrane, which are exactly the layers the pack calls not solid', () => {
    const byName = meshes(vac);
    for (const name of NOT_SOLID) {
      const o = vac.scene.getObjectByName(name);
      expect(o, name).toBeDefined();
      expect(o!.visible, name).toBe(false);
    }
    for (const [name, mesh] of byName) if (!NOT_SOLID.includes(name)) expect(mesh.visible, name).toBe(true);
    // the default look draws all of them
    for (const name of NOT_SOLID) expect(day.scene.getObjectByName(name)!.visible, name).toBe(true);
  });

  it('draws no emitter: no emissive colour, no basic (unlit) material, no shader that writes a colour of its own', () => {
    for (const [name, mesh] of meshes(vac)) {
      if (NOT_SOLID.includes(name)) continue;
      const m = mesh.material as THREE.MeshStandardMaterial;
      expect(m, name).toBeInstanceOf(THREE.MeshStandardMaterial);
      expect(m.emissive.getHex(), name).toBe(0);
      expect(m.flatShading, name).toBe(false);
    }
  });

  it('the tone curve is ACES, exposed for sunlit surfaces; the default look keeps its own', () => {
    expect(VACUUM_TONE.mapping).toBe(THREE.ACESFilmicToneMapping);
    expect(VACUUM_TONE.exposure).toBe(VACUUM_EXPOSURE);
    expect(toneOf('vacuum')).toBe(VACUUM_TONE);
    expect(toneOf('default')).toBe(TONE);
    expect(TONE.exposure).toBe(1.85);
  });
});

describe('vacuum scene: the bodies are the default look\'s bodies', () => {
  it('has the same drawables in the same draw order, and the stage says which look it was built for', () => {
    expect(vac.look).toBe('vacuum');
    expect(day.look).toBe('default');
    const names = (view: CityScene): string[] => view.scene.children.filter((o) => o instanceof THREE.Mesh || o instanceof THREE.Points).map((o) => o.name);
    expect(names(vac)).toEqual(names(day));
    expect(vac.stats).toEqual(day.stats);
  });

  it('each body has the geometry, the instances and the raster state of the default look\'s', () => {
    const a = meshes(day);
    const b = meshes(vac);
    expect([...b.keys()]).toEqual([...a.keys()]);
    for (const [name, m] of a) {
      if (name === 'ember' || NOT_SOLID.includes(name)) continue; // the ember's cap is the same sphere cap (below); the rest are not drawn
      const v = b.get(name)!;
      expect(v.geometry.getAttribute('position').array, name).toEqual(m.geometry.getAttribute('position').array);
      expect(v.geometry.index?.array, name).toEqual(m.geometry.index?.array);
      expect(v.position.toArray(), name).toEqual(m.position.toArray());
      expect(v.renderOrder, name).toBe(m.renderOrder);
      if (m instanceof THREE.InstancedMesh) {
        const w = v as THREE.InstancedMesh;
        expect(w.count, name).toBe(m.count);
        expect(w.instanceMatrix.array, name).toEqual(m.instanceMatrix.array);
      }
      const [ma, mb] = [m.material as THREE.Material, v.material as THREE.Material];
      for (const key of ['side', 'depthTest', 'depthWrite', 'polygonOffset', 'polygonOffsetFactor', 'polygonOffsetUnits', 'transparent'] as const) {
        expect(mb[key], `${name}.${key}`).toBe(ma[key]);
      }
    }
    const [ea, eb] = [a.get('ember')!, b.get('ember')!];
    expect(eb.geometry.getAttribute('position').array).toEqual(ea.geometry.getAttribute('position').array);
    expect(eb.quaternion.toArray()).toEqual(ea.quaternion.toArray());
  });

  it('the passes see the same solids with the same ids, under either look', () => {
    const [a, b] = [classify(day.scene), classify(vac.scene)];
    expect(b.ids).toEqual(a.ids);
    expect(b.hidden.map((o) => o.name).sort()).toEqual([...NOT_SOLID].sort());
    expect(b.solids.map((s) => s.object.name)).toEqual(a.solids.map((s) => s.object.name));
  });

  it('says to the pack the same thing about flat normals whichever look drew the beauty (packFlat is the default look\'s rule)', () => {
    for (const [name, m] of meshes(day)) {
      if (!(name in ID_OF_OBJECT)) continue;
      const flat = (m.material as THREE.MeshStandardMaterial).flatShading === true;
      expect(m.userData.packFlat, `default ${name}`).toBe(flat);
      expect(meshes(vac).get(name)!.userData.packFlat, `vacuum ${name}`).toBe(flat);
    }
  });
});

describe('vacuum scene: which body is made of what', () => {
  it('every instanced body carries its assigned surface: colour from the albedo and tint, roughness and metalness beside it', () => {
    for (const [name, m] of meshes(vac)) {
      if (!(m instanceof THREE.InstancedMesh)) continue;
      const part = name as Parameters<typeof assignSurfaces>[1];
      const { surface, tint } = assignSurfaces(city.seed, part, m.count);
      const attr = m.geometry.getAttribute(SURFACE_ATTRIBUTE) as THREE.InstancedBufferAttribute;
      const colour = new THREE.Color();
      const want = new THREE.Color();
      const step = Math.max(1, Math.floor(m.count / 200));
      for (let i = 0; i < m.count; i += step) {
        const s = SURFACES[SURFACE_IDS[surface[i] as number] as keyof typeof SURFACES];
        expect(attr.getX(i), `${name}[${i}] roughness`).toBeCloseTo(s.roughness, 6);
        expect(attr.getY(i), `${name}[${i}] metalness`).toBeCloseTo(s.metalness, 6);
        m.getColorAt(i, colour);
        want.setHex(s.albedo, THREE.SRGBColorSpace).multiplyScalar(tint[i] as number);
        expect(colour.r, `${name}[${i}].r`).toBeCloseTo(want.r, 5);
        expect(colour.g, `${name}[${i}].g`).toBeCloseTo(want.g, 5);
        expect(colour.b, `${name}[${i}].b`).toBeCloseTo(want.b, 5);
      }
    }
  });

  it('uses all four surfaces somewhere in the city, so the reference has them to show', () => {
    const used = new Set<number>();
    for (const [name, m] of meshes(vac)) {
      if (!(m instanceof THREE.InstancedMesh)) continue;
      for (const k of assignSurfaces(city.seed, name as Parameters<typeof assignSurfaces>[1], m.count).surface) used.add(k);
    }
    expect([...used].sort()).toEqual([0, 1, 2, 3]);
  });

  it('the single bodies are made of the surfaces vacuum.ts names', () => {
    const byName = meshes(vac);
    for (const [name, id] of Object.entries(SINGLE_SURFACE)) {
      const m = byName.get(name)!.material as THREE.MeshStandardMaterial;
      expect(m.roughness, name).toBe(SURFACES[id].roughness);
      expect(m.metalness, name).toBe(SURFACES[id].metalness);
    }
  });

  it('the Masia sphere and the skin carry a grey panel factor and the stylised hue is gone', () => {
    for (const name of ['skin', 'masia-sphere']) {
      const g = meshes(vac).get(name)!.geometry;
      const c = g.getAttribute('color') as THREE.BufferAttribute;
      for (let i = 0; i < c.count; i += Math.max(1, Math.floor(c.count / 500))) {
        expect(c.getY(i), `${name}[${i}]`).toBe(c.getX(i));
        expect(c.getZ(i), `${name}[${i}]`).toBe(c.getX(i));
      }
    }
  });
});
