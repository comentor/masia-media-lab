/**
 * The container proof: Blender renders a synthetic world through the island scene script, and a marker lands on the pixel that
 * the flight-path pinhole (src/project.ts) says it should, with the lens shift; and with --pack, the control pack's depth, normals
 * and ids are those of the synthetic world, read by neural's own reader.
 *
 * It runs when asked for (MML_BLENDER_DOCKER set: then it must run, and the first run builds the image, downloading Blender) or
 * when the image is already built on this machine; otherwise it is skipped, and says why in its name. CI's default jobs skip it
 * (a public CI must not hang on a ~385 MB download a host can refuse); the manual workflow "Blender render" runs it.
 */
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { readControlPack } from '@masia-media-lab/neural/src/pack.ts';
import { decodeDepth, decodeNormalComponent } from '@masia-media-lab/city/pack';
import { decodePng } from '@masia-media-lab/city/png';
import type { FlightFrames } from '@masia-media-lab/spec';
import { dockerStatus, imageId, imageTag } from '../src/docker.ts';
import { M_PER_KM } from '../src/pack.ts';
import { checkPixelDepth, glbTriangles } from '../src/pack-check.ts';
import { cameraBasis, projectPoint } from '../src/project.ts';
import { render } from '../src/render.ts';
import { box, glb, pngTextKeys, readPng } from './helpers.ts';

const docker = dockerStatus();
const asked = !!process.env.MML_BLENDER_DOCKER;
const built = docker.ok && imageId(imageTag()) !== null;
/** Run when asked for (a missing Docker then fails the tests, with its reason) or when the image is here; else skip, saying why. */
const skipBecause = asked || built ? null
  : !docker.ok ? docker.reason
  : `the image ${imageTag()} is not built here and MML_BLENDER_DOCKER is not set (building it downloads Blender, ~385 MB)`;
const W = 320;
const H = 180;
const MARKER: [number, number, number] = [1.5, 1.2, -10];

const path: FlightFrames = {
  version: 1, scene: 'island', fps: 30,
  frames: [
    { t: 0, eye: [0, 2, 0], look: [0, 2, -1], fovDeg: 50, shiftY: -0.04 },
    { t: 1 / 30, eye: [0.5, 2.5, 0], look: [1.2, 1.4, -10], fovDeg: 35 },
  ],
};

function world(): Buffer {
  const g = 40;
  const ground = {
    name: 'terrain_t1', material: 0,
    pos: [-g, 0, g, g, 0, g, g, 0, -g, -g, 0, -g], nrm: [0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0], idx: [0, 1, 2, 0, 2, 3],
    col: [0.3, 0.3, 0.3, 1, 0.3, 0.3, 0.3, 1, 0.3, 0.3, 0.3, 1, 0.3, 0.3, 0.3, 1],
  };
  const marker = { name: 'marker', material: 1, translation: MARKER, ...box(0.12) };
  return glb([ground, marker], [
    { name: 'ground', pbrMetallicRoughness: { baseColorFactor: [1, 1, 1, 1], metallicFactor: 0, roughnessFactor: 0.9 } },
    { name: 'marker', pbrMetallicRoughness: { baseColorFactor: [0, 0, 0, 1], metallicFactor: 0, roughnessFactor: 1 }, emissiveFactor: [0, 1, 0], extensions: { KHR_materials_emissive_strength: { emissiveStrength: 40 } } },
  ], ['KHR_materials_emissive_strength']);
}

/** Centroid of the strongly green pixels. */
function greenCentroid(png: ReturnType<typeof readPng>): { x: number; y: number; n: number } {
  let sx = 0;
  let sy = 0;
  let n = 0;
  for (let y = 0; y < png.height; y++) {
    for (let x = 0; x < png.width; x++) {
      const o = (y * png.width + x) * png.channels;
      const [r, g, b] = [png.data[o]!, png.data[o + 1]!, png.data[o + 2]!];
      if (g > 150 && g > r + 60 && g > b + 60) {
        sx += x + 0.5;
        sy += y + 0.5;
        n++;
      }
    }
  }
  return { x: sx / n, y: sy / n, n };
}

/** A pack is one lens (camera.json holds one set of intrinsics): the second frame aimed elsewhere, through the first one's lens. */
const packPath: FlightFrames = { ...path, frames: [path.frames[0]!, { ...path.frames[1]!, fovDeg: 50, shiftY: -0.04 }] };

/** The pack's world: the same ground, and a box of lake standing on it, every mesh a name of island.json's legend. */
const LAKE_BOX: [number, number, number] = [1.5, 0.4, -10];
const LAKE_HALF = 0.4;
function packWorld(): Buffer {
  const g = 40;
  const ground = { name: 'terrain_t1', material: 0, pos: [-g, 0, g, g, 0, g, g, 0, -g, -g, 0, -g], nrm: [0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0], idx: [0, 1, 2, 0, 2, 3] };
  const lake = { name: 'lakes', material: 0, translation: LAKE_BOX, ...box(LAKE_HALF) };
  return glb([ground, lake], [{ name: 'ground', pbrMetallicRoughness: { baseColorFactor: [0.5, 0.5, 0.5, 1], metallicFactor: 0, roughnessFactor: 0.9 } }]);
}

const dirs: string[] = [];
afterAll(() => Promise.all(dirs.map((d) => rm(d, { recursive: true, force: true }))));

describe.skipIf(skipBecause !== null)(`Blender in the container (island scene script)${skipBecause ? `, skipped: ${skipBecause}` : ''}`, () => {
  it('puts a marker where the flight-path camera says, in both frames', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'mml-blender-'));
    dirs.push(dir);
    await writeFile(join(dir, 'world.glb'), world());
    await writeFile(join(dir, 'path.json'), JSON.stringify(path));
    const r = await render({
      scene: 'island', path: join(dir, 'path.json'), world: join(dir, 'world.glb'), out: join(dir, 'out'),
      size: { w: W, h: H }, samples: 4, gpu: false, cpus: 2, memory: '3g', log: () => {},
    });
    expect(r.blender).toMatch(/^5\.2\.3/);
    expect(r.frames.map((f) => f.i)).toEqual([0, 1]);
    for (const f of r.frames) {
      const want = projectPoint(path.frames[f.i]!, MARKER, W, H)!;
      const png = await readFile(f.file);
      expect(pngTextKeys(png), 'no metadata stamp: the same render, the same bytes').toEqual([]);
      const got = greenCentroid(readPng(png));
      expect(got.n).toBeGreaterThan(4);
      expect(Math.abs(got.x - want.x)).toBeLessThan(1.5);
      expect(Math.abs(got.y - want.y)).toBeLessThan(1.5);
    }
  });

  it('writes a control pack whose depth, normals and ids are the world\'s', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'mml-blender-pack-'));
    dirs.push(dir);
    const worldGlb = packWorld();
    await writeFile(join(dir, 'world.glb'), worldGlb);
    await writeFile(join(dir, 'path.json'), JSON.stringify(packPath));
    await writeFile(join(dir, 'two-lenses.json'), JSON.stringify(path));
    await expect(render({
      scene: 'island', path: join(dir, 'two-lenses.json'), world: join(dir, 'world.glb'), out: join(dir, 'never'),
      size: { w: W, h: H }, samples: 4, gpu: false, cpus: 2, memory: '3g', pack: true, log: () => {},
    })).rejects.toThrow(/another lens/);
    const r = await render({
      scene: 'island', path: join(dir, 'path.json'), world: join(dir, 'world.glb'), out: join(dir, 'pack'),
      size: { w: W, h: H }, samples: 4, gpu: false, cpus: 2, memory: '3g', pack: true, log: () => {},
    });
    const pack = await readControlPack(join(dir, 'pack'));
    expect(pack.contentHash).toBe(r.pack!.contentHash);
    expect([pack.reads, pack.skyId, pack.written]).toEqual(['depth+masks', 0, [0, 1]]);
    const manifest = JSON.parse(await readFile(join(dir, 'pack', 'manifest.json'), 'utf8'));
    expect(manifest.encodings.ids.classified).toEqual({ lakes: 2, terrain_t1: 3 });
    expect(manifest.encodings.ids.blendedPixels).toBe(0);
    const { tris } = glbTriangles(worldGlb);
    const cameras = JSON.parse(await readFile(join(dir, 'pack', 'camera.json'), 'utf8'));
    for (const i of [0, 1]) {
      const f = packPath.frames[i]!;
      const cam = cameras.frames.find((c: { frame: number }) => c.frame === i);
      const read = async (kind: string) => decodePng(await readFile(join(dir, 'pack', kind, `f000${i}.png`)));
      const [depth, normals, ids] = [await read('depth'), await read('normals'), await read('ids')];
      expect(pngTextKeys(await readFile(join(dir, 'pack', 'beauty', `f000${i}.png`))), 'no metadata stamp in the frame').toEqual([]);
      expect(Math.max(...depth.samples)).toBeLessThan(65535);
      expect([ids.samples[0], depth.samples[0], normals.samples[0], normals.samples[1], normals.samples[2]]).toEqual([0, 0, 32768, 32768, 32768]);
      const { right, up, forward } = cameraBasis(f);
      const view = (n: readonly number[]) => [right, up, forward].map((b, k) => (k === 2 ? -1 : 1) * (b[0] * n[0]! + b[1] * n[1]! + b[2] * n[2]!));
      const face: [number, number, number] = [LAKE_BOX[0], LAKE_BOX[1], LAKE_BOX[2] + LAKE_HALF];
      for (const [p, id, n] of [[face, 2, [0, 0, 1]], [[-1, 0, -6], 3, [0, 1, 0]], [[-2.5, 0, -14], 3, [0, 1, 0]]] as const) {
        const at = projectPoint(f, p, W, H)!;
        const [x, y] = [Math.floor(at.x), Math.floor(at.y)];
        const s = y * W + x;
        expect(ids.samples[s], `frame ${i} at ${p}`).toBe(id);
        const got = [0, 1, 2].map((c) => decodeNormalComponent(normals.samples[s * 3 + c]!));
        view(n).forEach((v, c) => expect(Math.abs(got[c]! - v), `frame ${i} normal at ${p}`).toBeLessThan(0.01));
        const check = await checkPixelDepth(join(dir, 'pack'), i, tris, [x, y], 0.75);
        expect(check.within, JSON.stringify(check)).toBe(true);
        expect(Math.abs(decodeDepth(depth.samples[s]!, cam.near, cam.far) / M_PER_KM - at.depth) / at.depth).toBeLessThan(0.01);
      }
    }
  });
});
