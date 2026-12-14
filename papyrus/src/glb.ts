/**
 * The letter stone's shape, read from its GLB (the `stone-geometry` artifact: twelve primitives, one per face, positions with
 * KHR_mesh_quantization). The software raster needs flat faces only, so each primitive becomes one plane (area-weighted
 * normal, offset at the face's outermost vertex) and the stone is the intersection of the twelve half-spaces: a convex solid
 * with twelve polygon faces, scaled to a circumradius of 0.5 and turned so that face 0 looks at the camera (+z) at rest.
 * The viewer and any WebGL host load the same GLB as it is.
 */

export type V3 = readonly [number, number, number];

export interface StoneFace {
  /** Unit outward normal and the polygon (counter-clockwise seen from outside), in the rest frame. */
  n: V3;
  pts: V3[];
  centre: V3;
  /** Unit vector on the face that is "up" for its letter; face 0 at rest has it on screen up (+y). */
  up: V3;
  /** Radius of the largest circle around the centre inside the polygon. */
  inR: number;
}

export interface StoneShape {
  faces: StoneFace[];
}

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const scale = (a: V3, k: number): V3 => [a[0] * k, a[1] * k, a[2] * k];
const len = (a: V3): number => Math.hypot(a[0], a[1], a[2]);
const norm = (a: V3): V3 => scale(a, 1 / len(a));

interface GltfAccessor { bufferView: number; byteOffset?: number; componentType: number; count: number; type: string; normalized?: boolean }
interface GltfJson {
  accessors: GltfAccessor[];
  bufferViews: { byteOffset?: number; byteLength: number; byteStride?: number }[];
  meshes: { primitives: { attributes: Record<string, number>; indices?: number }[] }[];
  nodes?: { mesh?: number; scale?: number[]; translation?: number[]; rotation?: number[] }[];
}

const COMPONENTS: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };

function readAccessor(json: GltfJson, bin: DataView, i: number): number[][] {
  const a = json.accessors[i] as GltfAccessor;
  const bv = json.bufferViews[a.bufferView] as GltfJson['bufferViews'][number];
  const n = COMPONENTS[a.type] as number;
  const size = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 }[a.componentType] as number;
  const stride = bv.byteStride ?? n * size;
  const base = (bv.byteOffset ?? 0) + (a.byteOffset ?? 0);
  const out: number[][] = [];
  for (let k = 0; k < a.count; k += 1) {
    const row: number[] = [];
    for (let c = 0; c < n; c += 1) {
      const o = base + k * stride + c * size;
      let v: number;
      switch (a.componentType) {
        case 5120: v = bin.getInt8(o); if (a.normalized) v = Math.max(v / 127, -1); break;
        case 5121: v = bin.getUint8(o); if (a.normalized) v /= 255; break;
        case 5122: v = bin.getInt16(o, true); if (a.normalized) v = Math.max(v / 32767, -1); break;
        case 5123: v = bin.getUint16(o, true); if (a.normalized) v /= 65535; break;
        case 5125: v = bin.getUint32(o, true); break;
        default: v = bin.getFloat32(o, true);
      }
      row.push(v);
    }
    out.push(row);
  }
  return out;
}

/** Parse the GLB into twelve flat faces. Throws when the file is not one mesh of 12 primitives. */
export function stoneFromGlb(glb: Uint8Array): StoneShape {
  const dv = new DataView(glb.buffer, glb.byteOffset, glb.byteLength);
  if (dv.getUint32(0, true) !== 0x46546c67) throw new Error('stone: not a GLB');
  const jsonLen = dv.getUint32(12, true);
  const json = JSON.parse(new TextDecoder().decode(glb.subarray(20, 20 + jsonLen))) as GltfJson;
  const binLen = dv.getUint32(20 + jsonLen, true);
  const bin = new DataView(glb.buffer, glb.byteOffset + 28 + jsonLen, binLen);
  const mesh = json.meshes[0];
  if (!mesh || mesh.primitives.length !== 12) throw new Error(`stone: expected one mesh of 12 face primitives, got ${mesh?.primitives.length ?? 0}`);
  const node = json.nodes?.find((n) => n.mesh === 0);
  if (node?.rotation && node.rotation.some((v, k) => Math.abs(v - (k === 3 ? 1 : 0)) > 1e-6)) throw new Error('stone: a rotated mesh node is not supported');
  const s = (node?.scale ?? [1, 1, 1]) as [number, number, number];
  const tr = (node?.translation ?? [0, 0, 0]) as [number, number, number];
  const planes: { n: V3; d: number }[] = [];
  const all: V3[] = [];
  for (const prim of mesh.primitives) {
    const pos = readAccessor(json, bin, prim.attributes.POSITION as number).map((r): V3 => [(r[0] as number) * s[0] + tr[0], (r[1] as number) * s[1] + tr[1], (r[2] as number) * s[2] + tr[2]]);
    const idx = prim.indices !== undefined ? readAccessor(json, bin, prim.indices).map((r) => r[0] as number) : pos.map((_, k) => k);
    let acc: V3 = [0, 0, 0];
    const used = new Set<number>();
    for (let k = 0; k + 2 < idx.length; k += 3) {
      const a = pos[idx[k] as number] as V3;
      const b = pos[idx[k + 1] as number] as V3;
      const c = pos[idx[k + 2] as number] as V3;
      acc = [acc[0], acc[1], acc[2]].map((v, q) => v + (cross(sub(b, a), sub(c, a))[q] as number)) as unknown as V3;
      used.add(idx[k] as number).add(idx[k + 1] as number).add(idx[k + 2] as number);
    }
    const n = norm(acc);
    let d = -Infinity;
    for (const k of used) {
      const p = pos[k] as V3;
      d = Math.max(d, dot(n, p));
      all.push(p);
    }
    planes.push({ n, d });
  }
  // centre on the vertex centroid
  const c: V3 = scale(all.reduce((m, p) => [m[0] + p[0], m[1] + p[1], m[2] + p[2]] as V3, [0, 0, 0] as V3), 1 / all.length);
  const P = planes.map((q) => ({ n: q.n, d: q.d - dot(q.n, c) }));
  // vertices: triples of planes that meet inside every half-space
  const verts: { p: V3; on: number[] }[] = [];
  for (let a = 0; a < 12; a += 1) {
    for (let b = a + 1; b < 12; b += 1) {
      for (let e = b + 1; e < 12; e += 1) {
        const A = P[a] as (typeof P)[number];
        const B = P[b] as (typeof P)[number];
        const E = P[e] as (typeof P)[number];
        const bc = cross(B.n, E.n);
        const det = dot(A.n, bc);
        if (Math.abs(det) < 1e-9) continue;
        const x = scale([...scale(bc, A.d)].map((v, q) => v + (scale(cross(E.n, A.n), B.d)[q] as number) + (scale(cross(A.n, B.n), E.d)[q] as number)) as unknown as V3, 1 / det);
        if (P.some((q) => dot(q.n, x) > q.d + 1e-6)) continue;
        const near = verts.find((v) => len(sub(v.p, x)) < 1e-6);
        if (near) for (const k of [a, b, e]) { if (!near.on.includes(k)) near.on.push(k); }
        else verts.push({ p: x, on: [a, b, e] });
      }
    }
  }
  const R = Math.max(...verts.map((v) => len(v.p)));
  const k = 0.5 / R;
  // rest frame: turn face 0's normal onto +z (shortest arc), then roll so its "up" is +y
  const n0 = P[0]!.n;
  const axis = cross(n0, [0, 0, 1]);
  const sa = len(axis);
  const ca = n0[2];
  const rot = (v: V3): V3 => {
    if (sa < 1e-9) return ca > 0 ? v : [v[0], -v[1], -v[2]];
    const u = scale(axis, 1 / sa);
    const ang = Math.atan2(sa, ca);
    const cs = Math.cos(ang);
    const sn = Math.sin(ang);
    const uv = cross(u, v);
    const ud = dot(u, v);
    return [v[0] * cs + uv[0] * sn + u[0] * ud * (1 - cs), v[1] * cs + uv[1] * sn + u[1] * ud * (1 - cs), v[2] * cs + uv[2] * sn + u[2] * ud * (1 - cs)];
  };
  const faces = P.map((q, f): StoneFace => {
    const n = rot(q.n);
    const pts0 = verts.filter((v) => v.on.includes(f)).map((v) => scale(rot(v.p), k));
    const centre = scale(pts0.reduce((m, p) => [m[0] + p[0], m[1] + p[1], m[2] + p[2]] as V3, [0, 0, 0] as V3), 1 / pts0.length);
    const ref: V3 = Math.abs(n[1]) < 0.95 ? [0, 1, 0] : [1, 0, 0];
    const up = norm(sub(ref, scale(n, dot(ref, n))));
    const right = cross(up, n);
    const pts = [...pts0].sort((a, b) => Math.atan2(dot(sub(a, centre), up), dot(sub(a, centre), right)) - Math.atan2(dot(sub(b, centre), up), dot(sub(b, centre), right)));
    let inR = Infinity;
    for (let i = 0; i < pts.length; i += 1) {
      const a = pts[i] as V3;
      const b = pts[(i + 1) % pts.length] as V3;
      const e = norm(sub(b, a));
      const w = sub(centre, a);
      inR = Math.min(inR, len(sub(w, scale(e, dot(w, e)))));
    }
    return { n, pts, centre, up, inR };
  });
  return { faces };
}

/** Rotation by yaw (about y), then pitch (about x), then roll (about z), applied to a rest-frame vector. */
export function poseRotate(v: V3, yaw: number, pitch: number, roll: number): V3 {
  const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch), cr = Math.cos(roll), sr = Math.sin(roll);
  const x1 = v[0] * cy + v[2] * sy;
  const z1 = -v[0] * sy + v[2] * cy;
  const y2 = v[1] * cp - z1 * sp;
  const z2 = v[1] * sp + z1 * cp;
  return [x1 * cr - y2 * sr, x1 * sr + y2 * cr, z2];
}

export { cross, dot, norm, sub };
