/**
 * The control pack out of a Blender render (`render --pack`): the same files, encodings and manifest as the three.js pack of the
 * city and the island (`@masia-media-lab/city`), so a reader of that pack (`neural`'s `readControlPack`, the gates' `readPack`)
 * takes this one unchanged. Nothing is re-implemented here: the quantiser, the PNG encoders and the two JSON files are the city's.
 *
 * What is Blender's: Cycles writes its Z, Normal and Object Index passes (`scene/island.py --pack`), raw, into `<out>/.raw/`.
 * This file turns them into the pack's floats (depth in metres, the normal in view space, the id with its coverage), hands them
 * to the city's quantiser, and builds `camera.json` from the flight path itself, checked against the camera Blender says it used.
 *
 *   <out>/beauty/fNNNN.png    Blender's frame (island.py writes it)
 *   <out>/depth/fNNNN.png     16-bit log depth between the frame's near and far
 *   <out>/normals/fNNNN.png   16-bit view-space normal
 *   <out>/ids/fNNNN.png       8-bit indexed, the palette index is the legend id (island.json pack.legend)
 *   <out>/camera.json, <out>/manifest.json
 */
import { readFile, rm, writeFile, mkdir } from 'node:fs/promises';
import { endianness } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';
import type { FlightFrame, FlightFrames } from '@masia-media-lab/spec';
import { quantiser } from '@masia-media-lab/city/control-quant';
import { intrinsicsOf, type PackCameraFrame, type PackIntrinsics } from '@masia-media-lab/city/pack';
import { packCameraFile, packManifest, sha256, type LegendEntry, type PackFile } from '@masia-media-lab/city/pack-manifest';
import type { PassBuffers } from '@masia-media-lab/city/passes';
import { encodeGray16, encodeIndexed8, encodeRgb16 } from '@masia-media-lab/city/png';
import { cameraBasis } from './project.ts';

/** The flight path and the world model are in km; the pack is in metres. */
export const M_PER_KM = 1000;
/** Cycles' Z pass where a sample hit nothing: 1e10. Anything this far is the sky. */
const NO_HIT = 1e9;

export const PACK_NAME = 'blender-island-control-pack';

/** The blocks of `scene/island.json` the pack reads. */
export const packSceneSchema = z.object({
  render: z.object({ view_transform: z.string(), exposure: z.number(), filter_width: z.number() }).loose(),
  camera: z.object({ clip_km: z.tuple([z.number().positive(), z.number().positive()]) }).loose(),
  pack: z.object({
    legend: z.array(z.object({
      id: z.number().int().min(0).max(255),
      name: z.string().min(1),
      color: z.string().regex(/^#[0-9a-f]{6}$/),
      objects: z.array(z.string()),
      what: z.string(),
    })).min(1),
  }).loose(),
}).loose().superRefine((s, ctx) => {
  const ids = s.pack.legend.map((e) => e.id);
  if (ids.some((id, k) => id !== k)) ctx.addIssue({ code: 'custom', path: ['pack', 'legend'], message: 'the legend ids must be 0, 1, 2, ... in order: the id is the palette index' });
  if (s.pack.legend[0]?.name !== 'sky' || s.pack.legend[0].objects.length) ctx.addIssue({ code: 'custom', path: ['pack', 'legend', 0], message: 'id 0 is the sky, and no object carries it' });
  if (!(s.camera.clip_km[1] > s.camera.clip_km[0])) ctx.addIssue({ code: 'custom', path: ['camera', 'clip_km'], message: 'far must be beyond near' });
});
export type PackScene = z.infer<typeof packSceneSchema>;

/** The legend as the city's manifest takes it (the colour as a number). */
export const legendOf = (scene: PackScene): LegendEntry[] =>
  scene.pack.legend.map((e) => ({ id: e.id, name: e.name, color: Number.parseInt(e.color.slice(1), 16), what: e.what }));

/**
 * The pack's camera of one flight-path frame: the path's own eye and look in metres, +Y up, and the world-to-view matrix of that
 * camera (rows right, up, back; column-major, as `camera.json` says). `t` is frame / fps, as in the city's pack.
 */
export function packCamera(f: FlightFrame, frame: number, fps: number, clipKm: readonly [number, number]): PackCameraFrame {
  const { right, up, forward } = cameraBasis(f);
  const eye = f.eye.map((v) => v * M_PER_KM) as unknown as [number, number, number];
  const target = f.look.map((v) => v * M_PER_KM) as unknown as [number, number, number];
  const rows = [right, up, [-forward[0], -forward[1], -forward[2]] as const];
  const m = new Array<number>(16).fill(0);
  rows.forEach((r, row) => {
    for (let col = 0; col < 3; col += 1) m[col * 4 + row] = r[col]!;
    m[12 + row] = -(r[0] * eye[0] + r[1] * eye[1] + r[2] * eye[2]);
  });
  m[15] = 1;
  return {
    frame, t: frame / fps, near: clipKm[0] * M_PER_KM, far: clipKm[1] * M_PER_KM,
    distanceM: Math.hypot(target[0] - eye[0], target[1] - eye[1], target[2] - eye[2]),
    eye, target, up: [0, 1, 0], worldToCamera: m,
  };
}

/**
 * The city's intrinsics of a frame, with the principal point where the lens shift puts it: the view axis lands at row
 * H/2 + shiftY * H (`src/project.ts`), so the principal point is (W/2, H * (0.5 + shiftY)).
 */
export function packIntrinsics(f: Pick<FlightFrame, 'fovDeg' | 'shiftY'>, width: number, height: number): PackIntrinsics {
  return { ...intrinsicsOf(width, height, f.fovDeg), principalPointPx: [width / 2, height * (0.5 + (f.shiftY ?? 0))] };
}

/** What `camera.json` says about the projection, instead of the city's "principal point at the image centre". */
export const SHIFTED_PROJECTION =
  "pinhole with a vertical lens shift: the principal point is intrinsics.principalPointPx, (W / 2, H * (0.5 + shiftY)), which is the image centre only when the flight path's shiftY is 0 (the film's is -0.04: the view axis lands at 0.46 of the height from the top); square pixels, no skew, no lens distortion to undo";

/** Cycles' passes of one frame as island.py writes them: top row first; depth in km along the view axis; the normal in Blender's world (Z up). */
export interface RawPasses {
  readonly depth: Float32Array;
  readonly normal: Float32Array;
  readonly index: Float32Array;
}

/** The camera Blender used for a frame, as island.py writes it beside the passes. */
export const blenderCameraSchema = z.object({
  i: z.number().int(),
  width: z.number().int(),
  height: z.number().int(),
  matrix_world: z.array(z.array(z.number()).length(4)).length(4),
  clip_km: z.tuple([z.number(), z.number()]),
  angle_y: z.number(),
  shift_y: z.number(),
  sensor_fit: z.literal('VERTICAL'),
});
export type BlenderCamera = z.infer<typeof blenderCameraSchema>;

/** Blender's world (x east, y north, z up) to the path's (glTF: x east, y up, -z north). */
const toGl = (x: number, y: number, z: number): [number, number, number] => [x, z, -y];

/**
 * Throws unless Blender's camera is the path's: the eye within 5 cm, the axes within 1e-5, the vertical angle, the shift and the
 * clip planes as the path and the scene say. So `camera.json`, built from the path, describes the camera the passes came from.
 */
export function checkBlenderCamera(b: BlenderCamera, cam: PackCameraFrame, f: FlightFrame, clipKm: readonly [number, number]): void {
  const m = b.matrix_world;
  const eye = toGl(m[0]![3]!, m[1]![3]!, m[2]![3]!).map((v) => v * M_PER_KM);
  const gap = Math.hypot(eye[0]! - cam.eye[0], eye[1]! - cam.eye[1], eye[2]! - cam.eye[2]);
  if (gap > 0.05) throw new Error(`frame ${b.i}: Blender's camera is ${gap.toFixed(3)} m from the path's eye`);
  const w = cam.worldToCamera;
  for (let k = 0; k < 3; k += 1) {
    const axis = toGl(m[0]![k]!, m[1]![k]!, m[2]![k]!); // Blender's camera X (right), Y (up), Z (back), in the world
    const want = [w[k]!, w[4 + k]!, w[8 + k]!]; // row k of the view rotation
    const err = Math.hypot(axis[0] - want[0]!, axis[1] - want[1]!, axis[2] - want[2]!);
    if (err > 1e-5) throw new Error(`frame ${b.i}: Blender's camera axis ${'XYZ'[k]} is off the path's by ${err.toExponential(2)}`);
  }
  if (Math.abs(b.angle_y - (f.fovDeg * Math.PI) / 180) > 1e-6) throw new Error(`frame ${b.i}: Blender's vertical angle is not the path's ${f.fovDeg} deg`);
  if (Math.abs(b.shift_y - (f.shiftY ?? 0)) > 1e-6) throw new Error(`frame ${b.i}: Blender's shift_y ${b.shift_y} is not the path's ${f.shiftY ?? 0}`);
  if (Math.abs(b.clip_km[0] - clipKm[0]) > 1e-9 || Math.abs(b.clip_km[1] - clipKm[1]) > 1e-6) throw new Error(`frame ${b.i}: Blender's clip planes are not the scene's`);
}

/**
 * Cycles' passes as the city's quantiser reads them: RGBA floats, bottom row first, the value in R and the coverage in A. A pixel is
 * solid when its first sample hit an object (a pass index above 0, a depth short of 1e10); depth turns into metres, the normal into
 * view space by the frame's world-to-view rotation, normalised again (Cycles averages it over the samples).
 */
export function passBuffersOf(raw: RawPasses, width: number, height: number, worldToCamera: readonly number[]): { bufs: PassBuffers; disagree: number } {
  const n = width * height;
  if (raw.depth.length !== n || raw.index.length !== n || raw.normal.length !== n * 3) throw new Error(`the passes are not ${width}x${height}`);
  const m = worldToCamera;
  const depth = new Float32Array(n * 4);
  const normals = new Float32Array(n * 4);
  const ids = new Float32Array(n * 4);
  let disagree = 0;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const s = y * width + x;
      const d = ((height - 1 - y) * width + x) * 4;
      const id = raw.index[s]!;
      const z = raw.depth[s]!;
      const covered = id > 0;
      if (covered !== z < NO_HIT) disagree += 1;
      const a = covered ? 1 : 0;
      ids[d] = id;
      ids[d + 3] = a;
      depth[d] = z * M_PER_KM;
      depth[d + 3] = a;
      const [gx, gy, gz] = toGl(raw.normal[s * 3]!, raw.normal[s * 3 + 1]!, raw.normal[s * 3 + 2]!);
      let vx = m[0]! * gx + m[4]! * gy + m[8]! * gz;
      let vy = m[1]! * gx + m[5]! * gy + m[9]! * gz;
      let vz = m[2]! * gx + m[6]! * gy + m[10]! * gz;
      const len = Math.hypot(vx, vy, vz);
      if (len > 1e-6) { vx /= len; vy /= len; vz /= len; } else { vx = 0; vy = 0; vz = 0; }
      normals[d] = vx;
      normals[d + 1] = vy;
      normals[d + 2] = vz;
      normals[d + 3] = a;
    }
  }
  return { bufs: { depth, normals, ids }, disagree };
}

const floats = (buf: Buffer): Float32Array => {
  if (endianness() !== 'LE') throw new Error('the raw passes are little-endian float32; this machine is not');
  return new Float32Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
};

export async function readRawPasses(outDir: string, frame: number): Promise<{ raw: RawPasses; camera: BlenderCamera }> {
  const base = join(outDir, '.raw', `f${String(frame).padStart(4, '0')}`);
  const [depth, normal, index, cam] = await Promise.all([
    readFile(`${base}.depth.f32`), readFile(`${base}.normal.f32`), readFile(`${base}.index.f32`), readFile(`${base}.json`, 'utf8'),
  ]);
  return { raw: { depth: floats(depth), normal: floats(normal), index: floats(index) }, camera: blenderCameraSchema.parse(JSON.parse(cam)) };
}

export interface PackRun {
  readonly outDir: string;
  readonly path: FlightFrames;
  /** The frames rendered, in order. */
  readonly written: readonly number[];
  readonly width: number;
  readonly height: number;
  readonly scene: PackScene;
  /** Which id every mesh was given, as island.py reports it. */
  readonly classified: Readonly<Record<string, number>>;
  readonly blender: string;
  readonly samples: number;
  readonly device: string;
  /** Where the world model, the path and the scene's numbers came from, with their sha256. */
  readonly sources: { readonly world: { file: string; sha256: string }; readonly flight: { file: string; sha256: string }; readonly scene: { file: string; sha256: string } };
}

export interface PackWritten {
  readonly dir: string;
  readonly contentHash: string;
  readonly files: readonly PackFile[];
}

const frameFile = (kind: string, i: number): string => `${kind}/f${String(i).padStart(4, '0')}.png`;

/** The one lens of a pack's frames (`camera.json` holds one set of intrinsics); throws when the frames have more than one. */
export function packLens(path: FlightFrames, written: readonly number[]): FlightFrame {
  const first = path.frames[written[0]!]!;
  for (const i of written) {
    const f = path.frames[i]!;
    if (f.fovDeg !== first.fovDeg || (f.shiftY ?? 0) !== (first.shiftY ?? 0)) {
      throw new Error(`frame ${i} has another lens than frame ${written[0]}: camera.json holds one set of intrinsics, so a pack is one lens`);
    }
  }
  return first;
}

/** Writes depth/, normals/, ids/, camera.json and manifest.json beside Blender's beauty/, then removes .raw/. */
export async function writePack(run: PackRun): Promise<PackWritten> {
  const { outDir, path, width, height, scene } = run;
  const clip = scene.camera.clip_km;
  const first = packLens(path, run.written);
  const legend = legendOf(scene);
  const palette = legend.map((e) => e.color);
  const quantise = quantiser(width, height);
  const files: PackFile[] = [];
  const cameras: PackCameraFrame[] = [];
  let blended = 0;
  for (const kind of ['depth', 'normals', 'ids']) await mkdir(join(outDir, kind), { recursive: true });
  for (const i of run.written) {
    const f = path.frames[i]!;
    const cam = packCamera(f, i, path.fps, clip);
    const { raw, camera } = await readRawPasses(outDir, i);
    if (camera.width !== width || camera.height !== height) throw new Error(`frame ${i}: the passes are ${camera.width}x${camera.height}, not ${width}x${height}`);
    checkBlenderCamera(camera, cam, f, clip);
    const { bufs, disagree } = passBuffersOf(raw, width, height, cam.worldToCamera);
    if (disagree) throw new Error(`frame ${i}: on ${disagree} pixels the object index and the depth disagree about whether anything was hit`);
    const q = quantise(bufs, cam.near, cam.far);
    blended += q.idBlend;
    const beauty = await readFile(join(outDir, frameFile('beauty', i)));
    const out: [string, Uint8Array][] = [
      [frameFile('beauty', i), beauty],
      [frameFile('depth', i), encodeGray16(width, height, q.depth)],
      [frameFile('normals', i), encodeRgb16(width, height, q.normals)],
      [frameFile('ids', i), encodeIndexed8(width, height, q.ids, palette)],
    ];
    for (const [rel, bytes] of out) {
      if (!rel.startsWith('beauty/')) await writeFile(join(outDir, rel), bytes);
      files.push({ path: rel, bytes: bytes.length, sha256: sha256(bytes) });
    }
    cameras.push(cam);
  }
  const cameraBytes = Buffer.from(`${JSON.stringify(packCameraFile({ fps: path.fps, intrinsics: packIntrinsics(first, width, height), frames: cameras, projection: SHIFTED_PROJECTION }), null, 2)}\n`);
  await writeFile(join(outDir, 'camera.json'), cameraBytes);
  files.push({ path: 'camera.json', bytes: cameraBytes.length, sha256: sha256(cameraBytes) });

  const [nearM, farM] = [clip[0] * M_PER_KM, clip[1] * M_PER_KM];
  const manifest = packManifest({
    pack: PACK_NAME,
    identity: { blender: run.blender, samples: run.samples, device: run.device, world: run.sources.world },
    fps: path.fps,
    flightFrames: path.frames.length,
    written: run.written,
    width,
    height,
    beauty: `Blender Cycles' own frame, its pixels unchanged (its PNG text, Cycles' render times, left out so the same render is the same bytes): 8-bit sRGB PNG, view transform ${scene.render.view_transform} at exposure ${scene.render.exposure}, ${run.samples} samples denoised with OpenImageDenoise; the land, water, air, sky and light of scene/island.json`,
    depth: `linear eye-space depth in metres, log-encoded between that frame's own near and far (camera.json), which are the camera's clip planes (${nearM} m and ${farM} m); Cycles' Z pass, so the depth of each pixel's FIRST sample, not an average over its samples, and that sample lies anywhere in the pixel filter's ${scene.render.filter_width} px footprint`,
    normals: "view-space unit normal Cycles shaded with: its Normal pass, in world space, turned into view space by the frame's worldToCamera; the model's own vertex normals interpolated across each triangle, averaged over the pixel's samples and normalised again, so a pixel on the border of two surfaces points between them",
    legend,
    classified: run.classified,
    blendedPixels: blended,
    cameras,
    extra: { flight: { ...run.sources.flight, frames: path.frames.length }, scene: run.sources.scene },
    files,
  });
  await writeFile(join(outDir, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  await rm(join(outDir, '.raw'), { recursive: true, force: true });
  return { dir: outDir, contentHash: manifest.contentHash, files: manifest.files };
}
