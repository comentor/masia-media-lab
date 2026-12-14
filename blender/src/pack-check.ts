/**
 * The pack's depth against the geometry it came from, without Blender: the world model's own triangles (read from the .glb here)
 * and the ray of a pixel built from `camera.json` alone. A depth code is right when the depth it decodes to lies within the depths
 * of the model under that pixel's filter footprint (Cycles' Z pass is the depth of the pixel's first sample, which lands anywhere in
 * the footprint), widened by one code; the "no geometry" code is right when a ray of the footprint misses the model.
 *
 *   node --experimental-strip-types src/pack-check.ts --pack <dir> --world <file.glb> [--pixel x,y ...]   (default: the centre pixel)
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { decodeDepth, DEPTH_CODE_NONE, depthRelativeStep, type PackCameraFrame, type PackIntrinsics } from '@masia-media-lab/city/pack';
import { decodePng } from '@masia-media-lab/city/png';
import { M_PER_KM } from './pack.ts';

type V3 = [number, number, number];

/** Every triangle of a .glb, in its scene's frame (node transforms applied), as 9 floats each: the units of the file. */
export function glbTriangles(buf: Uint8Array): { tris: Float64Array; meshes: string[] } {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  if (dv.getUint32(0, true) !== 0x46546c67) throw new Error('not a glb');
  const jsonLen = dv.getUint32(12, true);
  const gltf = JSON.parse(new TextDecoder().decode(buf.subarray(20, 20 + jsonLen))) as Gltf;
  const binStart = 20 + jsonLen + 8;
  const bin = buf.subarray(binStart, binStart + dv.getUint32(20 + jsonLen, true));
  const bdv = new DataView(bin.buffer, bin.byteOffset, bin.byteLength);
  const read = (ai: number): { n: number; get: (i: number, c: number) => number; size: number } => {
    const a = gltf.accessors[ai]!;
    const v = gltf.bufferViews[a.bufferView]!;
    const size = { SCALAR: 1, VEC3: 3, VEC4: 4, VEC2: 2 }[a.type] ?? 1;
    const bytes = { 5126: 4, 5125: 4, 5123: 2, 5121: 1 }[a.componentType];
    if (!bytes) throw new Error(`accessor ${ai}: component type ${a.componentType} is not read here`);
    const stride = v.byteStride ?? size * bytes;
    const base = (v.byteOffset ?? 0) + (a.byteOffset ?? 0);
    const one = { 5126: (o: number) => bdv.getFloat32(o, true), 5125: (o: number) => bdv.getUint32(o, true), 5123: (o: number) => bdv.getUint16(o, true), 5121: (o: number) => bdv.getUint8(o) }[a.componentType]!;
    return { n: a.count, size, get: (i, c) => one(base + i * stride + c * bytes) };
  };
  const chunks: Float64Array[] = [];
  const meshes: string[] = [];
  const visit = (ni: number, parent: number[]): void => {
    const node = gltf.nodes[ni]!;
    const m = mul(parent, local(node));
    if (node.mesh !== undefined) {
      const mesh = gltf.meshes[node.mesh]!;
      meshes.push(node.name ?? mesh.name ?? `mesh ${node.mesh}`);
      for (const p of mesh.primitives) {
        if ((p.mode ?? 4) !== 4) continue;
        const pos = read(p.attributes.POSITION);
        const world = new Float64Array(pos.n * 3);
        for (let i = 0; i < pos.n; i += 1) world.set(apply(m, [pos.get(i, 0), pos.get(i, 1), pos.get(i, 2)]), i * 3);
        const idx = p.indices !== undefined ? read(p.indices) : null;
        const count = Math.floor((idx ? idx.n : pos.n) / 3) * 3;
        const tri = new Float64Array(count * 3);
        for (let k = 0; k < count; k += 1) {
          const v = idx ? idx.get(k, 0) : k;
          tri[k * 3] = world[v * 3]!;
          tri[k * 3 + 1] = world[v * 3 + 1]!;
          tri[k * 3 + 2] = world[v * 3 + 2]!;
        }
        chunks.push(tri);
      }
    }
    for (const c of node.children ?? []) visit(c, m);
  };
  for (const ni of gltf.scenes[gltf.scene ?? 0]!.nodes) visit(ni, IDENTITY);
  const tris = new Float64Array(chunks.reduce((s, c) => s + c.length, 0));
  let at = 0;
  for (const c of chunks) {
    tris.set(c, at);
    at += c.length;
  }
  return { tris, meshes };
}

interface Gltf {
  scene?: number;
  scenes: { nodes: number[] }[];
  nodes: { name?: string; mesh?: number; children?: number[]; matrix?: number[]; translation?: number[]; rotation?: number[]; scale?: number[] }[];
  meshes: { name?: string; primitives: { attributes: { POSITION: number }; indices?: number; mode?: number }[] }[];
  accessors: { bufferView: number; byteOffset?: number; componentType: number; count: number; type: string }[];
  bufferViews: { byteOffset?: number; byteStride?: number }[];
}

const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
/** Column-major 4x4 product a * b. */
function mul(a: readonly number[], b: readonly number[]): number[] {
  const r = new Array<number>(16).fill(0);
  for (let c = 0; c < 4; c += 1) for (let row = 0; row < 4; row += 1) for (let k = 0; k < 4; k += 1) r[c * 4 + row]! += a[k * 4 + row]! * b[c * 4 + k]!;
  return r;
}
function local(n: Gltf['nodes'][number]): number[] {
  if (n.matrix) return n.matrix;
  const [tx, ty, tz] = n.translation ?? [0, 0, 0];
  const [x, y, z, w] = n.rotation ?? [0, 0, 0, 1];
  const [sx, sy, sz] = n.scale ?? [1, 1, 1];
  return [
    (1 - 2 * (y! * y! + z! * z!)) * sx!, 2 * (x! * y! + z! * w!) * sx!, 2 * (x! * z! - y! * w!) * sx!, 0,
    2 * (x! * y! - z! * w!) * sy!, (1 - 2 * (x! * x! + z! * z!)) * sy!, 2 * (y! * z! + x! * w!) * sy!, 0,
    2 * (x! * z! + y! * w!) * sz!, 2 * (y! * z! - x! * w!) * sz!, (1 - 2 * (x! * x! + y! * y!)) * sz!, 0,
    tx!, ty!, tz!, 1,
  ];
}
const apply = (m: readonly number[], p: V3): V3 => [
  m[0]! * p[0] + m[4]! * p[1] + m[8]! * p[2] + m[12]!,
  m[1]! * p[0] + m[5]! * p[1] + m[9]! * p[2] + m[13]!,
  m[2]! * p[0] + m[6]! * p[1] + m[10]! * p[2] + m[14]!,
];

/** The nearest hit of a ray on the triangles (Moller-Trumbore, both faces), as the distance along `dir` (a unit vector), or null. */
export function rayHit(tris: Float64Array, o: V3, dir: V3): number | null {
  let best = Infinity;
  for (let t = 0; t < tris.length; t += 9) {
    const e1x = tris[t + 3]! - tris[t]!, e1y = tris[t + 4]! - tris[t + 1]!, e1z = tris[t + 5]! - tris[t + 2]!;
    const e2x = tris[t + 6]! - tris[t]!, e2y = tris[t + 7]! - tris[t + 1]!, e2z = tris[t + 8]! - tris[t + 2]!;
    const px = dir[1] * e2z - dir[2] * e2y, py = dir[2] * e2x - dir[0] * e2z, pz = dir[0] * e2y - dir[1] * e2x;
    const det = e1x * px + e1y * py + e1z * pz;
    if (Math.abs(det) < 1e-18) continue;
    const inv = 1 / det;
    const sx = o[0] - tris[t]!, sy = o[1] - tris[t + 1]!, sz = o[2] - tris[t + 2]!;
    const u = (sx * px + sy * py + sz * pz) * inv;
    if (u < 0 || u > 1) continue;
    const qx = sy * e1z - sz * e1y, qy = sz * e1x - sx * e1z, qz = sx * e1y - sy * e1x;
    const v = (dir[0] * qx + dir[1] * qy + dir[2] * qz) * inv;
    if (v < 0 || u + v > 1) continue;
    const d = (e2x * qx + e2y * qy + e2z * qz) * inv;
    if (d > 0 && d < best) best = d;
  }
  return best === Infinity ? null : best;
}

/**
 * The world ray through a point of the image (continuous pixel coordinates: x right, y down, pixel centres at .5), built from
 * `camera.json` alone: the principal point and focal length of the intrinsics, the rotation of worldToCamera, the eye. In the
 * pack's units (metres), with the eye-space depth one unit of the ray reaches (the dot of the direction with the view axis).
 */
export function pixelRay(cam: PackCameraFrame, intr: PackIntrinsics, px: number, py: number): { origin: V3; dir: V3; depthPerUnit: number } {
  const v: V3 = [(px - intr.principalPointPx[0]) / intr.focalPx, -(py - intr.principalPointPx[1]) / intr.focalPx, -1];
  const len = Math.hypot(v[0], v[1], v[2]);
  const m = cam.worldToCamera;
  // world = R^T view: R's rows are m[k], m[4 + k], m[8 + k] for k = 0..2
  const dir: V3 = [0, 1, 2].map((c) => (m[c * 4]! * v[0] + m[c * 4 + 1]! * v[1] + m[c * 4 + 2]! * v[2]) / len) as V3;
  return { origin: [cam.eye[0], cam.eye[1], cam.eye[2]], dir, depthPerUnit: 1 / len };
}

export interface DepthCheck {
  readonly frame: number;
  readonly pixel: readonly [number, number];
  /** What the pack's code at the pixel decodes to, metres. */
  readonly packM: number;
  /** The model's eye-space depth through the pixel's centre, metres (null: the ray hits nothing). */
  readonly centreM: number | null;
  /** The model's depths through the centre and the corners of the filter footprint, metres (null: every ray misses). */
  readonly footprintM: readonly [number, number] | null;
  /** How many of the five rays (the centre, the four corners) hit the model. */
  readonly hits: number;
  /** (pack - centre) / centre. */
  readonly relativeToCentre: number | null;
  /** One code at this frame's near and far, as a fraction of z. */
  readonly codeStep: number;
  readonly within: boolean;
}

/**
 * Checks the depth code of one pixel against the model. `trisKm` are the model's triangles in km (the world model's unit); `spreadPx`
 * is half the pixel filter's width (Cycles' 1.5 px filter: 0.75).
 */
export async function checkPixelDepth(packDir: string, frame: number, trisKm: Float64Array, pixel: readonly [number, number], spreadPx: number): Promise<DepthCheck> {
  const cameraFile = JSON.parse(await readFile(join(packDir, 'camera.json'), 'utf8')) as { intrinsics: PackIntrinsics; frames: PackCameraFrame[] };
  const cam = cameraFile.frames.find((f) => f.frame === frame);
  if (!cam) throw new Error(`${packDir}: camera.json has no frame ${frame}`);
  const img = decodePng(await readFile(join(packDir, 'depth', `f${String(frame).padStart(4, '0')}.png`)));
  const [x, y] = pixel;
  const code = img.samples[y * img.width + x]!;
  const packM = decodeDepth(code, cam.near, cam.far);
  const depthAt = (px: number, py: number): number | null => {
    const r = pixelRay(cam, cameraFile.intrinsics, px, py);
    const hit = rayHit(trisKm, r.origin.map((v) => v / M_PER_KM) as V3, r.dir);
    return hit === null ? null : hit * M_PER_KM * r.depthPerUnit;
  };
  const cx = x + 0.5;
  const cy = y + 0.5;
  const centreM = depthAt(cx, cy);
  const around = [[cx, cy], [cx - spreadPx, cy - spreadPx], [cx + spreadPx, cy - spreadPx], [cx - spreadPx, cy + spreadPx], [cx + spreadPx, cy + spreadPx]]
    .map(([a, b]) => depthAt(a!, b!));
  const hits = around.filter((d): d is number => d !== null);
  const footprintM = hits.length ? ([Math.min(...hits), Math.max(...hits)] as const) : null;
  const codeStep = depthRelativeStep(cam.near, cam.far);
  const within = code === DEPTH_CODE_NONE
    ? hits.length < around.length
    : footprintM !== null && packM >= footprintM[0] * (1 - codeStep) && packM <= footprintM[1] * (1 + codeStep);
  return {
    frame, pixel: [x, y], packM, centreM, footprintM, hits: hits.length,
    relativeToCentre: centreM === null || code === DEPTH_CODE_NONE ? null : (packM - centreM) / centreM,
    codeStep, within,
  };
}

const isMain = process.argv[1] && /pack-check\.ts$/.test(process.argv[1]);
if (isMain) {
  const { values } = parseArgs({ args: process.argv.slice(2).filter((a) => a !== '--'), options: { pack: { type: 'string' }, world: { type: 'string' }, pixel: { type: 'string', multiple: true }, spread: { type: 'string', default: '0.75' } } });
  if (!values.pack || !values.world) {
    console.error('pack-check: --pack <dir> --world <file.glb> [--pixel x,y] [--spread 0.75]');
    process.exit(2);
  }
  const manifest = JSON.parse(await readFile(join(values.pack, 'manifest.json'), 'utf8')) as { frames: { written: number[] }; size: { width: number; height: number } };
  const { tris, meshes } = glbTriangles(await readFile(values.world));
  const pixels = (values.pixel ?? [`${manifest.size.width / 2},${manifest.size.height / 2}`]).map((p) => p.split(',').map(Number) as [number, number]);
  const checks: DepthCheck[] = [];
  for (const f of manifest.frames.written) for (const pixel of pixels) checks.push(await checkPixelDepth(values.pack, f, tris, pixel, Number(values.spread)));
  console.log(JSON.stringify({ world: { meshes, triangles: tris.length / 9 }, checks }, null, 1));
}
