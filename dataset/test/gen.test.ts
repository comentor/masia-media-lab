import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { decodeDepth, encodeDepth } from '@masia-media-lab/city/pack';
import { decodePng, encodeGray16, toBigEndian } from '@masia-media-lab/city/png';
import type { Vec3 } from '@masia-media-lab/city/vec3';
import { invertRigid, lookAtWorldToCamera } from '../src/camera.ts';
import { frameFile } from '../src/format.ts';
import { generate, parseGenArgs, type GenOptions } from '../src/gen.ts';
import { listFiles, resealDataset } from '../src/seal.ts';
import { verifyDataset, type Check } from '../src/verify.ts';
import { renderReady } from './render-env.ts';

/**
 * The generator for real: Chromium on software GL, both worlds, at the sample's size. The same command twice writes the same
 * bytes; `verify` passes what it wrote, and fails it once its depth or one of its cameras is damaged, also after the damage is
 * signed again (`resealDataset`), so it is the geometry that catches it, not a hash.
 */
const ready = await renderReady();
const work = mkdtempSync(join(tmpdir(), 'mml-dataset-'));
afterAll(() => rmSync(work, { recursive: true, force: true }));

const base: Omit<GenOptions, 'out'> = { worlds: ['city', 'island'], clips: 1, seed: 3, frames: 4, width: 256, height: 144, log: () => {} };
const checksOf = (dir: string): Set<Check> => new Set(verifyDataset(dir).failures.map((f) => f.check));
const copy = (name: string): string => {
  const to = join(work, name);
  cpSync(join(work, 'a'), to, { recursive: true });
  return to;
};

describe('the command line', () => {
  it('reads every option and refuses what is out of bounds', () => {
    const o = parseGenArgs(['--world', 'city,island', '--clips', '3', '--seed', '9', '--frames', '24', '--size', '320x180', '--out', 'x']);
    expect(o).toMatchObject({ worlds: ['city', 'island'], clips: 3, seed: 9, frames: 24, width: 320, height: 180, out: 'x', gpu: false });
    expect(() => parseGenArgs(['--world', 'moon', '--out', 'x'])).toThrow(/--world/);
    expect(() => parseGenArgs(['--frames', '1', '--out', 'x'])).toThrow(/--frames/);
    expect(() => parseGenArgs(['--size', '320', '--out', 'x'])).toThrow(/--size/);
    expect(() => parseGenArgs(['--clips', '2.5', '--out', 'x'])).toThrow(/--clips/);
    expect(() => parseGenArgs(['--world', 'city'])).toThrow(/--out/);
  });
});

describe.skipIf(!ready)('the generator', () => {
  beforeAll(async () => {
    await generate({ ...base, out: join(work, 'a') });
    await generate({ ...base, out: join(work, 'b') });
  });

  it('writes the same bytes from the same seed', () => {
    const a = listFiles(join(work, 'a'));
    expect(listFiles(join(work, 'b'))).toEqual(a);
    expect(a).toHaveLength(2 + 2 * (2 + 4 * base.frames));
    for (const f of a) expect(readFileSync(join(work, 'b', f)).equals(readFileSync(join(work, 'a', f))), f).toBe(true);
  });

  it('writes only into an empty folder', async () => {
    await expect(generate({ ...base, out: join(work, 'a') })).rejects.toThrow(/not empty/);
  });

  it('passes verify', () => {
    const r = verifyDataset(join(work, 'a'));
    expect(r.failures).toEqual([]);
    expect(r.clips).toHaveLength(2);
    for (const c of r.clips) {
      expect(c.pairs).toHaveLength(base.frames - 1);
      expect(c.coverageMismatches).toBe(0);
    }
  });

  /** Frame 1's depth of a clip, every surface 1 % farther than it is, written back as a valid 16-bit PNG. */
  function stretchDepth(root: string, clip: string): void {
    const cam = JSON.parse(readFileSync(join(root, clip, 'camera.json'), 'utf8')) as { frames: { near: number; far: number }[] };
    const { near, far } = cam.frames[1] as { near: number; far: number };
    const path = join(root, clip, 'depth', frameFile(1));
    const img = decodePng(new Uint8Array(readFileSync(path)));
    const codes = img.samples.map((c) => (c === 0 ? 0 : encodeDepth(decodeDepth(c, near, far) * 1.01, near, far)));
    writeFileSync(path, encodeGray16(img.width, img.height, toBigEndian(codes)));
  }

  it('fails a damaged depth file: by its hash, and once the damage is signed again, by reprojection', () => {
    const dir = copy('depth');
    stretchDepth(dir, 'island-0000');
    expect(checksOf(dir).has('hashes')).toBe(true);
    resealDataset(dir);
    const r = verifyDataset(dir);
    expect(new Set(r.failures.map((f) => f.check))).toEqual(new Set(['reprojection']));
    expect(r.failures.every((f) => f.clip === 'island-0000')).toBe(true);
    // the pair before the damaged frame and the pair after it both fail
    expect(r.failures.map((f) => f.message).join('\n')).toMatch(/frames 0 -> 1[\s\S]*frames 1 -> 2/);
  });

  it('fails a camera that was moved, also once the move is signed again', () => {
    const dir = copy('camera');
    const path = join(dir, 'city-0000', 'camera.json');
    const cam = JSON.parse(readFileSync(path, 'utf8')) as { frames: { eye: Vec3; target: Vec3; up: Vec3; near: number; far: number; worldToCamera: number[]; cameraToWorld: number[] }[] };
    const f = cam.frames[2] as (typeof cam.frames)[number];
    // forward along the line of sight by 1 % of the frame's median depth; eye, target and both matrices agree with each other
    const codes = Array.from(decodePng(new Uint8Array(readFileSync(join(dir, 'city-0000', 'depth', frameFile(2))))).samples).filter((c) => c > 0).sort((x, y) => x - y);
    const d = 0.01 * decodeDepth(codes[Math.floor(codes.length / 2)] as number, f.near, f.far);
    const fwd: Vec3 = [-(f.cameraToWorld[8] as number), -(f.cameraToWorld[9] as number), -(f.cameraToWorld[10] as number)];
    f.eye = [f.eye[0] + d * fwd[0], f.eye[1] + d * fwd[1], f.eye[2] + d * fwd[2]];
    f.target = [f.target[0] + d * fwd[0], f.target[1] + d * fwd[1], f.target[2] + d * fwd[2]];
    f.worldToCamera = lookAtWorldToCamera(f.eye, f.target, f.up);
    f.cameraToWorld = invertRigid(f.worldToCamera);
    writeFileSync(path, `${JSON.stringify(cam, null, 2)}\n`);
    expect(checksOf(dir).has('hashes')).toBe(true);
    resealDataset(dir);
    const r = verifyDataset(dir);
    const checks = new Set(r.failures.map((x) => x.check));
    expect(checks.has('hashes')).toBe(false);
    // the geometry sees it; the path check sees it too, since the eye is no longer the seeded path's
    expect(checks.has('reprojection')).toBe(true);
    expect(r.failures.filter((x) => x.check === 'camera').map((x) => x.message)).toEqual(["frame 2: the eye or target is not the seeded path's (meta.json path)"]);
  });

  it('fails a file that is not in the manifest, and a missing one', () => {
    const extra = copy('extra');
    writeFileSync(join(extra, 'city-0000', 'frames', 'notes.txt'), 'x');
    expect(verifyDataset(extra).failures.map((f) => f.message)).toContain('frames/notes.txt is in the clip but not in meta.json');
    const missing = copy('missing');
    rmSync(join(missing, 'island-0000', 'masks', frameFile(3)));
    expect(checksOf(missing).has('hashes')).toBe(true);
  });
});
