/**
 * The container proof: Blender renders a synthetic world through the island scene script, and a marker lands on the pixel that
 * the flight-path pinhole (src/project.ts) says it should, with the lens shift. Needs Docker with Linux containers; skipped
 * without it. With MML_REQUIRE_RENDER set and Docker there, it must run (and the first run builds the image).
 */
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { FlightPath } from '@masia-media-lab/spec';
import { dockerStatus } from '../src/docker.ts';
import { projectPoint } from '../src/project.ts';
import { render } from '../src/render.ts';
import { box, glb, readPng } from './helpers.ts';

const docker = dockerStatus();
const W = 320;
const H = 180;
const MARKER: [number, number, number] = [1.5, 1.2, -10];

const path: FlightPath = {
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

let dir = '';
afterAll(() => (dir ? rm(dir, { recursive: true, force: true }) : undefined));

describe.skipIf(!docker.ok)('Blender in the container (island scene script)', () => {
  it('puts a marker where the flight-path camera says, in both frames', async () => {
    dir = await mkdtemp(join(tmpdir(), 'mml-blender-'));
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
      const got = greenCentroid(readPng(await readFile(f.file)));
      expect(got.n).toBeGreaterThan(4);
      expect(Math.abs(got.x - want.x)).toBeLessThan(1.5);
      expect(Math.abs(got.y - want.y)).toBeLessThan(1.5);
    }
  });
});

describe.runIf(!docker.ok && !!process.env.MML_REQUIRE_RENDER)('without Docker', () => {
  it('is skipped, and says why', () => {
    console.warn(`blender: the container proof did not run: ${(docker as { reason: string }).reason}`);
    expect(docker.ok).toBe(false);
  });
});
