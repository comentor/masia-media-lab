/**
 * The control pack without Blender: Cycles' raw passes made up from a scene whose depth and normals are known exactly (a ground of
 * land and lake and one wall), written the way island.py writes them, turned into a pack by `writePack`, and read back by the pack's
 * own consumers: `neural`'s `readControlPack` and the gates' `readPack` / `packTruth`, unchanged. The container test renders the
 * same kind of scene in Blender (test/render.test.ts).
 */
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { packTruth, readPack } from '@masia-media-lab/gates';
import { contentHashOf, readControlPack } from '@masia-media-lab/neural/src/pack.ts';
import { applyM4, decodeDepth, decodeNormalComponent, DEPTH_CODE_NONE, depthRelativeStep } from '@masia-media-lab/city/pack';
import { decodePng, encodeRgb8 } from '@masia-media-lab/city/png';
import { parseFlightFrames, type FlightFrame, type FlightFrames } from '@masia-media-lab/spec';
import { SCENE_DIR } from '../src/docker.ts';
import { M_PER_KM, PACK_NAME, packSceneSchema, SHIFTED_PROJECTION, writePack, type PackRun, type PackScene } from '../src/pack.ts';
import { checkPixelDepth, glbTriangles } from '../src/pack-check.ts';
import { cameraBasis, projectPoint } from '../src/project.ts';
import { defaultPathFor, render } from '../src/render.ts';
import { glb } from './helpers.ts';

type V3 = [number, number, number];
const W = 96;
const H = 54;
const FOV = 58.715507;
const SHIFT = -0.04;
const SKY_Z = 1e10;
const LAND = 3;
const LAKE = 2;

/** The scene, in km and glTF axes: ground at y = 0 (lake west of x = 0, land east of it), and a wall facing the camera. */
const GROUND = { x: [-10, 10], z: [-30, 10] } as const;
const WALL = { x: [0.05, 0.35], y: [0, 0.12], z: -0.8 } as const;

const path: FlightFrames = parseFlightFrames({
  version: 1,
  scene: 'island',
  fps: 30,
  frames: [0, 1, 2, 3].map((i) => ({ t: i / 30, eye: [0.02 * i, 0.05, 0.5], look: [0.02 * i + 0.1, 0, -1], fovDeg: FOV, shiftY: SHIFT })),
});
const WRITTEN = [1, 3];

/** What the scene puts under the centre of pixel (x, y): eye-space depth (km), the glTF normal and the legend id; null for the sky. */
function hitAt(f: FlightFrame, x: number, y: number): { z: number; n: V3; id: number; p: V3 } | null {
  const { right, up, forward } = cameraBasis(f);
  const focal = H / 2 / Math.tan((FOV * Math.PI) / 360);
  const vx = (x + 0.5 - W / 2) / focal;
  const vy = -(y + 0.5 - H * (0.5 + SHIFT)) / focal;
  const d = [0, 1, 2].map((k) => right[k]! * vx + up[k]! * vy + forward[k]!) as V3; // one unit along it is one unit of depth
  const e = f.eye;
  let best: { z: number; n: V3; id: number; p: V3 } | null = null;
  const at = (t: number): V3 => [e[0] + d[0] * t, e[1] + d[1] * t, e[2] + d[2] * t];
  if (d[1] < 0) {
    const t = -e[1] / d[1];
    const p = at(t);
    if (p[0] >= GROUND.x[0] && p[0] <= GROUND.x[1] && p[2] >= GROUND.z[0] && p[2] <= GROUND.z[1]) best = { z: t, n: [0, 1, 0], id: p[0] < 0 ? LAKE : LAND, p };
  }
  if (d[2] < 0) {
    const t = (WALL.z - e[2]) / d[2];
    const p = at(t);
    if (p[0] >= WALL.x[0] && p[0] <= WALL.x[1] && p[1] >= WALL.y[0] && p[1] <= WALL.y[1] && (!best || t < best.z)) best = { z: t, n: [0, 0, 1], id: LAND, p };
  }
  return best;
}

/** glTF to Blender's world (x east, y north, z up). */
const toBlender = (v: readonly number[]): V3 => [v[0]!, -v[2]!, v[1]!];

/** The camera island.py reports for a frame: Blender's matrix_world (rows), from the path's frame. */
function blenderCamera(i: number, f: FlightFrame, clip: readonly [number, number], eyeOffsetKm: V3 = [0, 0, 0]) {
  const { right, up, forward } = cameraBasis(f);
  const cols = [toBlender(right), toBlender(up), toBlender([-forward[0], -forward[1], -forward[2]]), toBlender(f.eye.map((v, k) => v + eyeOffsetKm[k]!))];
  const matrix_world = [0, 1, 2].map((r) => cols.map((c) => c[r]!)).concat([[0, 0, 0, 1]]);
  return { i, width: W, height: H, matrix_world, clip_km: clip, angle_y: (FOV * Math.PI) / 180, shift_y: SHIFT, sensor_fit: 'VERTICAL' };
}

interface Stage {
  /** Put an id on a sky pixel of every frame, so the id and the depth disagree there. */
  lie?: boolean;
  eyeOffsetKm?: V3;
}

/** Writes beauty/ and .raw/ for the written frames as island.py does: little-endian float32, top row first. */
async function stage(dir: string, scene: PackScene, o: Stage = {}): Promise<void> {
  await mkdir(join(dir, '.raw'), { recursive: true });
  await mkdir(join(dir, 'beauty'), { recursive: true });
  for (const i of WRITTEN) {
    const f = path.frames[i]!;
    const depth = new Float32Array(W * H);
    const normal = new Float32Array(W * H * 3);
    const index = new Float32Array(W * H);
    const rgb = new Uint8Array(W * H * 3);
    for (let y = 0; y < H; y += 1) {
      for (let x = 0; x < W; x += 1) {
        const s = y * W + x;
        const h = hitAt(f, x, y);
        depth[s] = h ? h.z : SKY_Z;
        index[s] = h ? h.id : 0;
        if (h) normal.set(toBlender(h.n), s * 3);
        rgb.fill(h ? 60 + h.id * 40 : 10, s * 3, s * 3 + 3);
      }
    }
    if (o.lie) index[0] = LAND;
    const base = join(dir, '.raw', `f${String(i).padStart(4, '0')}`);
    await writeFile(`${base}.depth.f32`, new Uint8Array(depth.buffer));
    await writeFile(`${base}.normal.f32`, new Uint8Array(normal.buffer));
    await writeFile(`${base}.index.f32`, new Uint8Array(index.buffer));
    await writeFile(`${base}.json`, JSON.stringify(blenderCamera(i, f, scene.camera.clip_km, o.eyeOffsetKm)));
    await writeFile(join(dir, 'beauty', `f${String(i).padStart(4, '0')}.png`), encodeRgb8(W, H, rgb));
  }
}

const runOf = (dir: string, scene: PackScene, p: FlightFrames = path): PackRun => ({
  outDir: dir, path: p, written: WRITTEN, width: W, height: H, scene,
  classified: { terrain_t1: LAND, terrain_t2: LAND, lakes: LAKE },
  blender: '5.2.3', samples: 4, device: 'CPU',
  sources: {
    world: { file: 'test.glb', sha256: 'a'.repeat(64) },
    flight: { file: 'test-flight.json', sha256: 'b'.repeat(64) },
    scene: { file: 'blender/scene/island.json', sha256: 'c'.repeat(64) },
  },
});

let root: string;
let scene: PackScene;
beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'mml-blender-pack-'));
  scene = packSceneSchema.parse(JSON.parse(await readFile(join(SCENE_DIR, 'island.json'), 'utf8')));
});
afterAll(async () => {
  await rm(root, { recursive: true, force: true });
});

describe('the scene file', () => {
  it('names the pack legend: id 0 the sky, then sea, lake and land, every tile of the relief on land', () => {
    expect(scene.pack.legend.map((e) => [e.id, e.name])).toEqual([[0, 'sky'], [1, 'sea'], [2, 'lake'], [3, 'land']]);
    expect(scene.pack.legend[3]!.objects).toEqual(expect.arrayContaining(['terrain_t1', 'terrain_t2']));
    expect(scene.camera.clip_km[1] / scene.camera.clip_km[0]).toBeGreaterThan(1000);
  });

  it('refuses a legend whose ids are not the palette order, or whose id 0 is not the sky', () => {
    const raw = JSON.parse(JSON.stringify(scene)) as { pack: { legend: { id: number; name: string }[] } };
    raw.pack.legend[1]!.id = 5;
    expect(() => packSceneSchema.parse(raw)).toThrow(/palette index/);
    const sky = JSON.parse(JSON.stringify(scene)) as { pack: { legend: { name: string }[] } };
    sky.pack.legend[0]!.name = 'void';
    expect(() => packSceneSchema.parse(sky)).toThrow(/sky/);
  });
});

describe('writePack', () => {
  let dir: string;
  let written: Awaited<ReturnType<typeof writePack>>;
  beforeAll(async () => {
    dir = join(root, 'good');
    await stage(dir, scene);
    written = await writePack(runOf(dir, scene));
  });

  it("is read by neural's readControlPack as it is: every file against its sha256, depth with its near and far", async () => {
    const pack = await readControlPack(dir);
    expect(pack.engine).toBe(PACK_NAME);
    expect(pack.layers).toEqual({ frames: 'beauty', masks: 'ids', depth: 'depth', normals: 'normals' });
    expect(pack.reads).toBe('depth+masks');
    expect(pack.written).toEqual(WRITTEN);
    expect([pack.width, pack.height, pack.fps, pack.skyId]).toEqual([W, H, 30, 0]);
    expect(pack.contentHash).toBe(written.contentHash);
    expect(contentHashOf(written.files)).toBe(written.contentHash);
    expect(existsSync(join(dir, '.raw'))).toBe(false);
  });

  it("is read by the gates' readPack, and its geometry edges come out of packTruth", async () => {
    const pack = await readPack(dir);
    expect(pack.range.get(1)).toEqual({ near: 20, far: 700_000 });
    const truth = await packTruth(pack, 1);
    let solid = 0;
    for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) if (hitAt(path.frames[1]!, x, y)) solid += 1;
    expect(truth.solid.reduce((s, v) => s + v, 0)).toBe(solid);
    expect(truth.edges.reduce((s, v) => s + v, 0)).toBeGreaterThan(0);
  });

  it('keeps the manifest of the city: version, encodings, the legend of island.json, the sources', async () => {
    const m = JSON.parse(await readFile(join(dir, 'manifest.json'), 'utf8'));
    expect(Object.keys(m)).toEqual(['pack', 'version', 'blender', 'samples', 'device', 'world', 'fps', 'flightFrames', 'frames', 'size', 'units', 'encodings', 'flight', 'scene', 'files', 'contentHash']);
    expect(m.version).toBe(1);
    expect(m.frames).toEqual({ first: 1, last: 3, count: 2, written: WRITTEN });
    expect(m.encodings.ids.legend.map((e: { name: string }) => e.name)).toEqual(['sky', 'sea', 'lake', 'land']);
    expect(m.encodings.ids.blendedPixels).toBe(0);
    expect(m.encodings.depth.relativeStep.max).toBeCloseTo(depthRelativeStep(20, 700_000), 12);
    expect(m.flight).toEqual({ file: 'test-flight.json', sha256: 'b'.repeat(64), frames: 4 });
    expect(m.files.map((f: { path: string }) => f.path)).toEqual([
      'beauty/f0001.png', 'beauty/f0003.png', 'camera.json', 'depth/f0001.png', 'depth/f0003.png',
      'ids/f0001.png', 'ids/f0003.png', 'normals/f0001.png', 'normals/f0003.png',
    ]);
  });

  it('decodes to the scene: depth in metres within one code, the view-space normal, the id', async () => {
    for (const i of WRITTEN) {
      const f = path.frames[i]!;
      const cam = JSON.parse(await readFile(join(dir, 'camera.json'), 'utf8')).frames.find((c: { frame: number }) => c.frame === i);
      const depth = decodePng(await readFile(join(dir, 'depth', `f000${i}.png`)));
      const normals = decodePng(await readFile(join(dir, 'normals', `f000${i}.png`)));
      const ids = decodePng(await readFile(join(dir, 'ids', `f000${i}.png`)));
      expect(ids.palette!.slice(0, 4)).toEqual(scene.pack.legend.map((e) => Number.parseInt(e.color.slice(1), 16)));
      const { right, up, forward } = cameraBasis(f);
      const step = depthRelativeStep(cam.near, cam.far);
      let worst = 0;
      let worstN = 0;
      for (let y = 0; y < H; y += 1) {
        for (let x = 0; x < W; x += 1) {
          const s = y * W + x;
          const h = hitAt(f, x, y);
          expect(ids.samples[s]).toBe(h ? h.id : 0);
          if (!h) {
            expect(depth.samples[s]).toBe(DEPTH_CODE_NONE);
            expect([0, 1, 2].map((c) => normals.samples[s * 3 + c])).toEqual([32768, 32768, 32768]);
            continue;
          }
          const zM = h.z * M_PER_KM;
          worst = Math.max(worst, Math.abs(decodeDepth(depth.samples[s]!, cam.near, cam.far) - zM) / zM);
          const want = [right, up, forward].map((b, k) => (k === 2 ? -1 : 1) * (b[0] * h.n[0] + b[1] * h.n[1] + b[2] * h.n[2]));
          for (let c = 0; c < 3; c += 1) worstN = Math.max(worstN, Math.abs(decodeNormalComponent(normals.samples[s * 3 + c]!) - want[c]!));
        }
      }
      expect(worst).toBeLessThanOrEqual(step / 2 + 1e-7);
      expect(worstN).toBeLessThan(1e-4);
    }
  });

  it("puts a point where the path does: camera.json's worldToCamera and the shifted principal point against projectPoint", async () => {
    const cameras = JSON.parse(await readFile(join(dir, 'camera.json'), 'utf8'));
    expect(cameras.convention.projection).toBe(SHIFTED_PROJECTION);
    expect(cameras.intrinsics.principalPointPx).toEqual([W / 2, H * (0.5 + SHIFT)]);
    const intr = cameras.intrinsics;
    for (const cam of cameras.frames) {
      const f = path.frames[cam.frame]!;
      expect(cam.t).toBe(cam.frame / 30);
      expect(cam.eye).toEqual(f.eye.map((v) => v * M_PER_KM));
      for (const pKm of [[0.15, 0.02, -0.8], [-1, 0, -3], [2, 0, -10], [0.1, 0, -1]] as V3[]) {
        const v = applyM4(cam.worldToCamera, pKm.map((c) => c * M_PER_KM) as V3);
        const px = intr.principalPointPx[0] + (intr.focalPx * v[0]) / -v[2];
        const py = intr.principalPointPx[1] - (intr.focalPx * v[1]) / -v[2];
        const want = projectPoint(f, pKm, W, H)!;
        expect(Math.abs(px - want.x)).toBeLessThan(1e-6);
        expect(Math.abs(py - want.y)).toBeLessThan(1e-6);
        expect(-v[2]).toBeCloseTo(want.depth * M_PER_KM, 6);
      }
    }
  });

  it("checks a pixel's depth against the model's own triangles (pack-check)", async () => {
    const quad = (x0: number, x1: number, z0: number, z1: number) => ({ pos: [x0, 0, z0, x1, 0, z0, x1, 0, z1, x0, 0, z1], nrm: [0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0], idx: [0, 2, 1, 0, 3, 2] });
    const world = glb([
      { name: 'lakes', ...quad(GROUND.x[0], 0, GROUND.z[0], GROUND.z[1]), material: 0 },
      { name: 'terrain_t1', ...quad(0, GROUND.x[1], GROUND.z[0], GROUND.z[1]), material: 0 },
      { name: 'terrain_t2', pos: [WALL.x[0], WALL.y[0], WALL.z, WALL.x[1], WALL.y[0], WALL.z, WALL.x[1], WALL.y[1], WALL.z, WALL.x[0], WALL.y[1], WALL.z], nrm: Array(4).fill([0, 0, 1]).flat(), idx: [0, 1, 2, 0, 2, 3], material: 0 },
    ], [{ name: 'm' }]);
    const { tris, meshes } = glbTriangles(world);
    expect(meshes).toEqual(['lakes', 'terrain_t1', 'terrain_t2']);
    const f = path.frames[1]!;
    const picks: [number, number][] = [];
    for (const want of [LAKE, LAND]) {
      for (let y = H - 1; y >= 0 && picks.length < (want === LAKE ? 1 : 2); y -= 1) for (let x = 0; x < W; x += 1) if (hitAt(f, x, y)?.id === want) { picks.push([x, y]); break; }
    }
    const wall = [...Array(W * H).keys()].find((s) => hitAt(f, s % W, Math.floor(s / W))?.n[2] === 1)!;
    picks.push([wall % W, Math.floor(wall / W)]);
    for (const pixel of picks) {
      const c = await checkPixelDepth(dir, 1, tris, pixel, 0.75);
      expect(c.within, JSON.stringify(c)).toBe(true);
      expect(Math.abs(c.relativeToCentre!)).toBeLessThanOrEqual(c.codeStep);
      expect(c.centreM! / M_PER_KM).toBeCloseTo(hitAt(f, pixel[0], pixel[1])!.z, 6);
    }
    expect(hitAt(f, 0, 0)).toBeNull();
    expect(await checkPixelDepth(dir, 1, tris, [0, 0], 0.75)).toMatchObject({ packM: 0, hits: 0, within: true });
  });
});

describe('render --pack refuses, before it starts Docker', () => {
  const base = { scene: 'island', size: { w: W, h: H }, samples: 4, gpu: false, cpus: 2, memory: '3g', pack: true, log: () => {} } as const;
  it('an mp4', async () => {
    await expect(render({ ...base, path: defaultPathFor('island'), out: join(root, 'x.mp4'), only: [0] })).rejects.toThrow(/--pack writes a folder/);
  });
  it('frames of two lenses', async () => {
    const file = join(root, 'two-lenses.json');
    await writeFile(file, JSON.stringify(parseFlightFrames({ ...path, frames: path.frames.map((f, i) => (i === 3 ? { ...f, fovDeg: 40 } : f)) })));
    await expect(render({ ...base, path: file, out: join(root, 'never') })).rejects.toThrow(/another lens/);
    expect(existsSync(join(root, 'never'))).toBe(false);
  });
});

describe('writePack refuses', () => {
  it("a Blender camera that is not the path's", async () => {
    const dir = join(root, 'moved');
    await stage(dir, scene, { eyeOffsetKm: [0.001, 0, 0] });
    await expect(writePack(runOf(dir, scene))).rejects.toThrow(/1\.000 m from the path's eye/);
  });

  it('a pixel whose id says solid and whose depth says sky', async () => {
    const dir = join(root, 'lie');
    await stage(dir, scene, { lie: true });
    await expect(writePack(runOf(dir, scene))).rejects.toThrow(/on 1 pixels the object index and the depth disagree/);
  });

  it('two lenses in one pack', async () => {
    const dir = join(root, 'lens');
    await stage(dir, scene);
    const zoomed = parseFlightFrames({ ...path, frames: path.frames.map((f, i) => (i === 3 ? { ...f, fovDeg: 40 } : f)) });
    await expect(writePack(runOf(dir, scene, zoomed))).rejects.toThrow(/another lens/);
  });
});
