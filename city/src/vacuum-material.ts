/**
 * The vacuum look's materials: three's own MeshStandardMaterial (one directional light, no environment, no ambient, so a
 * surface is lit by the Sun or it is black) with two small patches to its shader, and nothing else of its own.
 *
 *   per-instance surface   an instanced part has many bodies and one draw: the colour of each body is its instance colour (the
 *                          same channel the default look paints with) and its roughness and metalness come from one more
 *                          per-instance attribute. The instances, their order and their matrices are the default look's.
 *   sphere normals         the skin and the Masia sphere are non-indexed, so their stored normals are the facets'. The beauty
 *                          pass shades them smooth, as the sphere they are, from the position (a unit sphere centred on the
 *                          object); the geometry itself, which the passes draw, is not touched.
 */
import * as THREE from 'three';
import type { Instances } from './city';
import { assignSurfaces, SURFACE_IDS, SURFACES, type InstancedPart, type Surface, type SurfaceId } from './vacuum';

/** 0xRRGGBB (sRGB) to a linear colour, which is what three.js shades with. */
const linear = (hex: number): THREE.Color => new THREE.Color().setHex(hex, THREE.SRGBColorSpace);

export interface VacuumMaterialOptions {
  /** One body with one surface (the skin, the Masia sphere, the foil panels): roughness and metalness are uniforms. */
  readonly surface?: Surface;
  /** Many bodies: roughness and metalness are read per instance from the `aSurface` attribute, the colour from the instance colour. */
  readonly perInstance?: boolean;
  /** Shade the object as the unit sphere it is: the normal is the position's direction. */
  readonly sphereNormals?: boolean;
  /** The geometry carries a colour per vertex (a grey factor from `panelTone`). */
  readonly vertexColors?: boolean;
}

/** Attribute with each instance's roughness (x) and metalness (y). */
export const SURFACE_ATTRIBUTE = 'aSurface';

export function vacuumMaterial(opts: VacuumMaterialOptions): THREE.MeshStandardMaterial {
  const { surface, perInstance = false, sphereNormals = false, vertexColors = false } = opts;
  if (!perInstance && !surface) throw new Error('vacuumMaterial: a body with no per-instance surface needs the surface it is made of');
  const material = new THREE.MeshStandardMaterial({
    // Smooth: the default look shades these flat, and that is what makes them read as scutes; a vacuum body is one smooth shape.
    flatShading: false,
    vertexColors,
    color: surface ? linear(surface.albedo) : new THREE.Color(1, 1, 1),
    roughness: surface?.roughness ?? 1,
    metalness: surface?.metalness ?? 0,
  });
  material.onBeforeCompile = (shader) => {
    if (perInstance) {
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>\nattribute vec2 ${SURFACE_ATTRIBUTE};\nvarying vec2 vSurface;`)
        .replace('#include <begin_vertex>', `#include <begin_vertex>\nvSurface = ${SURFACE_ATTRIBUTE};`);
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying vec2 vSurface;')
        .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = vSurface.x;')
        .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = vSurface.y;');
    }
    if (sphereNormals) {
      shader.vertexShader = shader.vertexShader.replace('#include <beginnormal_vertex>', 'vec3 objectNormal = normalize( position );');
    }
  };
  // The patched source is the same text for every material of a kind, so the program cache needs the kind to tell them apart.
  material.customProgramCacheKey = () => `vacuum:${perInstance ? 'instance' : 'one'}:${sphereNormals ? 'sphere' : 'mesh'}`;
  return material;
}

/**
 * The instanced mesh of one part in the vacuum look: the default look's instances (matrices, order, count), with the colour of
 * each body taken from its surface and its roughness and metalness stored beside it.
 */
export function vacuumInstances(geometry: THREE.BufferGeometry, material: THREE.Material, data: Instances, name: string, seed: number, part: InstancedPart): THREE.InstancedMesh {
  const mesh = new THREE.InstancedMesh(geometry, material, Math.max(1, data.count));
  mesh.name = name;
  mesh.count = data.count;
  (mesh.instanceMatrix.array as Float32Array).set(data.matrices);
  mesh.instanceMatrix.needsUpdate = true;
  const { surface, tint } = assignSurfaces(seed, part, data.count);
  const attribute = new Float32Array(Math.max(1, data.count) * 2);
  const albedo = SURFACE_IDS.map((id) => linear(SURFACES[id].albedo));
  const colour = new THREE.Color();
  for (let i = 0; i < data.count; i += 1) {
    const k = surface[i] as number;
    const s = SURFACES[SURFACE_IDS[k] as SurfaceId];
    mesh.setColorAt(i, colour.copy(albedo[k] as THREE.Color).multiplyScalar(tint[i] as number));
    attribute[i * 2] = s.roughness;
    attribute[i * 2 + 1] = s.metalness;
  }
  geometry.setAttribute(SURFACE_ATTRIBUTE, new THREE.InstancedBufferAttribute(attribute, 2));
  // The instances span 100 km; the bounding sphere of one unit mesh says nothing about them.
  mesh.frustumCulled = false;
  return mesh;
}
