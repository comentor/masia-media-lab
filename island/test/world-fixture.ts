/**
 * A small world model in the full model's shape, for the World explorer's browser test: the same mesh names (terrain_n, terrain_t1,
 * sea, lakes) on square lattices in km, written as a GLB by hand (positions and triangles, no materials), so the page reads it with
 * the loader it reads the real 52.8 MB model with. An island north of z = -30 with a cone peak; the sea at the model's level.
 */
import { SEA_Y_KM } from "../src/explore.ts";

export interface FixtureMesh {
  name: string;
  positions: Float32Array;
  indices: Uint32Array;
}

/** A lattice mesh: x0 .. x1 by z0 .. z1 at `step`, heights from f, two triangles a cell. */
export function latticeMesh(name: string, x0: number, x1: number, z0: number, z1: number, step: number, f: (x: number, z: number) => number): FixtureMesh {
  const nx = Math.round((x1 - x0) / step) + 1;
  const nz = Math.round((z1 - z0) / step) + 1;
  const positions = new Float32Array(nx * nz * 3);
  for (let j = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++) {
      const x = x0 + i * step;
      const z = z0 + j * step;
      positions.set([x, f(x, z), z], 3 * (j * nx + i));
    }
  }
  const indices = new Uint32Array((nx - 1) * (nz - 1) * 6);
  let k = 0;
  for (let j = 0; j < nz - 1; j++) {
    for (let i = 0; i < nx - 1; i++) {
      const a = j * nx + i;
      // counter-clockwise seen from above (+Y)
      indices.set([a, a + nx, a + 1, a + 1, a + nx, a + nx + 1], k);
      k += 6;
    }
  }
  return { name, positions, indices };
}

/** The island's ground: under the sea south of z = -30, land north of it rising to a 4 km cone at (5, -60). */
export const islandHeight = (x: number, z: number): number => (z < -30 ? Math.max(0.05, 4 - 0.15 * Math.hypot(x - 5, z + 60)) : -0.5);

export function fixtureMeshes(): FixtureMesh[] {
  return [
    latticeMesh("terrain_n", -10, 10, -120, 2, 0.5, islandHeight),
    latticeMesh("terrain_t1", -40, 40, -160, 6, 2, islandHeight),
    latticeMesh("sea", -200, 200, -300, 100, 20, () => SEA_Y_KM),
    latticeMesh("lakes", 14, 16, -38, -36, 0.5, () => 0.6),
  ];
}

/** The meshes as a GLB: one node a mesh, named as the mesh; positions with their bounds, 32-bit indices. */
export function glbOf(meshes: readonly FixtureMesh[]): Uint8Array {
  const parts: Uint8Array[] = [];
  let offset = 0;
  const bufferViews: object[] = [];
  const accessors: object[] = [];
  const add = (bytes: Uint8Array, target: number): number => {
    bufferViews.push({ buffer: 0, byteOffset: offset, byteLength: bytes.byteLength, target });
    parts.push(bytes);
    offset += bytes.byteLength;
    const pad = (4 - (offset % 4)) % 4;
    if (pad) {
      parts.push(new Uint8Array(pad));
      offset += pad;
    }
    return bufferViews.length - 1;
  };
  const gltfMeshes = meshes.map((m) => {
    const min = [Infinity, Infinity, Infinity];
    const max = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < m.positions.length; i++) {
      min[i % 3] = Math.min(min[i % 3]!, m.positions[i]!);
      max[i % 3] = Math.max(max[i % 3]!, m.positions[i]!);
    }
    const pv = add(new Uint8Array(m.positions.buffer, m.positions.byteOffset, m.positions.byteLength), 34962);
    accessors.push({ bufferView: pv, componentType: 5126, count: m.positions.length / 3, type: "VEC3", min, max });
    const pa = accessors.length - 1;
    const iv = add(new Uint8Array(m.indices.buffer, m.indices.byteOffset, m.indices.byteLength), 34963);
    accessors.push({ bufferView: iv, componentType: 5125, count: m.indices.length, type: "SCALAR" });
    return { name: m.name, primitives: [{ attributes: { POSITION: pa }, indices: accessors.length - 1, mode: 4 }] };
  });
  const json = {
    asset: { version: "2.0", generator: "world-fixture" },
    scene: 0,
    scenes: [{ nodes: meshes.map((_, i) => i) }],
    nodes: meshes.map((m, i) => ({ name: m.name, mesh: i })),
    meshes: gltfMeshes,
    accessors,
    bufferViews,
    buffers: [{ byteLength: offset }],
  };
  let jsonBytes = new TextEncoder().encode(JSON.stringify(json));
  const jsonPad = (4 - (jsonBytes.byteLength % 4)) % 4;
  if (jsonPad) jsonBytes = new Uint8Array([...jsonBytes, ...new Array<number>(jsonPad).fill(0x20)]);
  const total = 12 + 8 + jsonBytes.byteLength + 8 + offset;
  const out = new Uint8Array(total);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, 0x46546c67, true);
  dv.setUint32(4, 2, true);
  dv.setUint32(8, total, true);
  dv.setUint32(12, jsonBytes.byteLength, true);
  dv.setUint32(16, 0x4e4f534a, true);
  out.set(jsonBytes, 20);
  let at = 20 + jsonBytes.byteLength;
  dv.setUint32(at, offset, true);
  dv.setUint32(at + 4, 0x004e4942, true);
  at += 8;
  for (const p of parts) {
    out.set(p, at);
    at += p.byteLength;
  }
  return out;
}
