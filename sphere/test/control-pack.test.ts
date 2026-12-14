import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { decodePng } from '@masia-media-lab/city/png';
import { applyM4, project, type PackIntrinsics } from '@masia-media-lab/city/pack';
import type { Vec3 } from '@masia-media-lab/city/vec3';
import { BODY_IDS, SPHERE_ID, SPHERE_ID_LEGEND } from '../src/control-ids';
import { dims } from '../src/model';
import { filmParams, SKIN_IDS } from '../src/params';
import { poseAt } from '../src/scene';
import { bundlePage, openSession } from '../src/session';
import { packContract } from './pack-contract';
import { renderReady, whyNoBrowser } from './render-env';
import { reproject, staticIds } from './reproject';

/**
 * The control pack, written by the command itself (`node --import tsx src/control.ts`, as `pnpm control` runs it) in headless
 * Chromium on software GL, and read back from disk. Skips without a Chromium, unless MML_REQUIRE_RENDER is set (render-env.ts).
 *
 *   sample    scene 4, 16 frames over the scene at 256x144: the command of sample-control/, run twice
 *   skin      the same with the contrast skin
 *   opening   scene 4, frames 0..117 every 3rd, the capsule held in its cradle (ejectAtS -1): the nest shut, then opening
 *   approach  scene 3, frames 690..693 at 512x288: the camera coming in, nothing in the scene moving
 *   second    scene 4, frame 75 with the second sphere on
 *   city      the city's own pack, one frame, from the city's own command
 */
const ready = renderReady(await whyNoBrowser());
const pkg = join(dirname(fileURLToPath(import.meta.url)), '..');
const CLI = join(pkg, 'src', 'control.ts');
const CITY_CLI = createRequire(import.meta.url).resolve('@masia-media-lab/city/control');
const SIZE = { width: 256, height: 144 };
const FPS = 30;
/** Scene 3 flies in at a steady speed: at second 23 the sphere is a ball, still coming closer frame by frame. */
const APPROACH = 690;

const sha = (b: Uint8Array): string => createHash('sha256').update(b).digest('hex');
const pad = (i: number): string => `f${String(i).padStart(4, '0')}.png`;

interface Manifest {
  frames: { written: number[] };
  encodings: Record<string, Record<string, unknown>> & { ids: { legend: { id: number; name: string; color: string }[] } };
  units: unknown;
  files: { path: string; sha256: string }[];
  contentHash: string;
}
interface CameraFile {
  convention: Record<string, string>;
  intrinsics: PackIntrinsics;
  frames: { frame: number; worldToCamera: number[] }[];
}

const manifestOf = (dir: string): Manifest => JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8')) as Manifest;
const cameraOf = (dir: string): CameraFile => JSON.parse(readFileSync(join(dir, 'camera.json'), 'utf8')) as CameraFile;
const fileSha = (dir: string, path: string): string => sha(readFileSync(join(dir, path)));

/** Pixels of frame `i` whose id is one of `ids`. */
function countIds(dir: string, i: number, ids: readonly number[]): number {
  const img = decodePng(readFileSync(join(dir, 'ids', pad(i))));
  let n = 0;
  for (const v of img.samples) if (ids.includes(v)) n += 1;
  return n;
}

describe.skipIf(!ready)('control pack: written by the command, read back from disk', () => {
  const root = mkdtempSync(join(tmpdir(), 'sphere-control-'));
  const dir = (name: string): string => join(root, name);
  const S04 = filmParams('s04');
  /** Scene 4 with the capsule kept in its cradle, so the petals alone move. */
  const HELD = { ejectAtS: -1 } as const;
  const S04_HELD = filmParams('s04', HELD);

  function control(out: string, ...args: string[]): void {
    execFileSync(process.execPath, ['--import', 'tsx', CLI, ...args, '--out', dir(out)], { cwd: pkg, stdio: 'pipe' });
  }

  beforeAll(() => {
    const size = `${SIZE.width}x${SIZE.height}`;
    control('sample', '--scene', '4', '--frames', '16', '--size', size);
    control('again', '--scene', '4', '--frames', '16', '--size', size);
    control('skin', '--scene', '4', '--frames', '16', '--size', size, '--params', JSON.stringify({ skin: SKIN_IDS.contrast }));
    control('opening', '--scene', '4', '--frames', '40', '--from', '0', '--stride', '3', '--size', size, '--params', JSON.stringify(HELD));
    control('approach', '--scene', '3', '--frames', '4', '--from', String(APPROACH), '--size', '512x288');
    control('second', '--scene', '4', '--frames', '1', '--from', '75', '--size', size, '--params', JSON.stringify({ second: true }));
    execFileSync(process.execPath, ['--experimental-strip-types', CITY_CLI, '--only', '0', '--width', '96', '--height', '54', '--out', dir('city')], {
      cwd: dirname(dirname(CITY_CLI)), stdio: 'pipe',
    });
  }, 300_000);
  afterAll(() => { rmSync(root, { recursive: true, force: true }); });

  it('the same seed and params give the same bytes: every file, the manifest and the content hash', () => {
    const files = readdirSync(dir('sample'), { recursive: true }).map(String).sort();
    expect(readdirSync(dir('again'), { recursive: true }).map(String).sort()).toEqual(files);
    expect(files.filter((f) => f.endsWith('.png'))).toHaveLength(16 * 4);
    for (const f of files.filter((p) => p.includes('.'))) expect(fileSha(dir('again'), f), f).toBe(fileSha(dir('sample'), f));
    expect(manifestOf(dir('again')).contentHash).toBe(manifestOf(dir('sample')).contentHash);
  });

  it('a skin is paint: another skin changes every beauty frame and not one byte of depth, normals, ids or the camera', () => {
    const { written } = manifestOf(dir('sample')).frames;
    for (const i of written) {
      expect(fileSha(dir('skin'), `beauty/${pad(i)}`), `beauty ${i}`).not.toBe(fileSha(dir('sample'), `beauty/${pad(i)}`));
      for (const pass of ['depth', 'normals', 'ids']) expect(fileSha(dir('skin'), `${pass}/${pad(i)}`), `${pass} ${i}`).toBe(fileSha(dir('sample'), `${pass}/${pad(i)}`));
    }
    expect(fileSha(dir('skin'), 'camera.json')).toBe(fileSha(dir('sample'), 'camera.json'));
  });

  it("beauty is the render's frame: the same bytes as `pnpm render` draws at that second", async () => {
    const s = await openSession({ ...SIZE, params: S04, code: await bundlePage() });
    try {
      for (const i of [0, 192, 423]) expect((await s.frame(i / FPS)).sha, `frame ${i}`).toBe(fileSha(dir('sample'), `beauty/${pad(i)}`));
    } finally {
      await s.close();
    }
  });

  it("passes the control-pack contract the city's pack passes, and the city's pack passes it too", () => {
    for (const name of ['sample', 'opening', 'approach', 'city']) {
      const r = packContract(dir(name));
      expect(r.problems, name).toEqual([]);
      expect(r.solidPixels, name).toBeGreaterThan(0);
      expect(r.skyPixels, name).toBeGreaterThan(0);
    }
    const sphere = manifestOf(dir('sample'));
    const city = manifestOf(dir('city'));
    expect(sphere.units).toEqual(city.units);
    for (const pass of ['depth', 'normals', 'ids']) expect(Object.keys(sphere.encodings[pass] as object), pass).toEqual(Object.keys(city.encodings[pass] as object));
    expect(cameraOf(dir('sample')).convention).toEqual(cameraOf(dir('city')).convention);
    expect(sphere.encodings.ids.legend.map((e) => e.name)).toEqual(SPHERE_ID_LEGEND.map((e) => e.name));
    expect(sphere.encodings.ids.legend.map((e) => parseInt(e.color.slice(1), 16))).toEqual(SPHERE_ID_LEGEND.map((e) => e.color));
  });

  it('the capsule mask is empty while open = 0, and not from open 0.05 on: it grows as the petals part', () => {
    const { written } = manifestOf(dir('opening')).frames;
    const shut: number[] = [];
    const counts: { open: number; n: number }[] = [];
    for (const i of written) {
      const { open, eject } = poseAt(S04_HELD, i / FPS).mech;
      expect(eject).toBe(0);
      const n = countIds(dir('opening'), i, BODY_IDS.capsule);
      if (open === 0) { shut.push(i); expect(n, `frame ${i}, open 0`).toBe(0); }
      if (open >= 0.05) expect(n, `frame ${i}, open ${open.toFixed(3)}`).toBeGreaterThan(0);
      if (open > 0) counts.push({ open, n });
    }
    expect(shut.length).toBeGreaterThanOrEqual(10);
    expect(counts.length).toBeGreaterThanOrEqual(25);
    for (let k = 1; k < counts.length; k += 1) expect(counts[k]!.n, `open ${counts[k]!.open.toFixed(3)}`).toBeGreaterThanOrEqual(counts[k - 1]!.n);
    // The home sphere is there all along: the mask is not empty because nothing was drawn.
    for (const i of shut) expect(countIds(dir('opening'), i, BODY_IDS.home)).toBeGreaterThan(1000);
  });

  it('through the eject, the capsule is in the mask while it is in the picture, and out of it once it has flown out', () => {
    const cam = cameraOf(dir('sample'));
    const { cr } = dims();
    let inside = 0;
    let gone = 0;
    for (const f of cam.frames) {
      const pose = poseAt(S04, f.frame / FPS);
      const v = applyM4(f.worldToCamera, pose.ball?.centre as Vec3);
      const [u, w] = project(cam.intrinsics, v);
      const r = (cam.intrinsics.focalPx * cr) / -v[2];
      const n = countIds(dir('sample'), f.frame, BODY_IDS.capsule);
      const at = `frame ${f.frame}: open ${pose.mech.open.toFixed(3)}, eject ${pose.mech.eject.toFixed(3)}, centre (${u.toFixed(0)}, ${w.toFixed(0)}) px`;
      if (pose.mech.open >= 0.05 && u >= 0 && w >= 0 && u < SIZE.width && w < SIZE.height) { inside += 1; expect(n, at).toBeGreaterThan(0); }
      if (u - r > SIZE.width || u + r < 0 || w - r > SIZE.height || w + r < 0) { gone += 1; expect(n, at).toBe(0); }
    }
    expect(inside).toBeGreaterThanOrEqual(7);
    expect(gone).toBeGreaterThanOrEqual(3);
  });

  it('frame k carried into k+1 through its depth and both cameras lands on what k+1 shows: the camera moving in on scene 3', () => {
    for (const a of [APPROACH, APPROACH + 1, APPROACH + 2]) {
      const ids = staticIds('s03', a / FPS, (a + 1) / FPS);
      expect([...ids].sort((m, n) => m - n)).toEqual([...BODY_IDS.home, ...BODY_IDS.capsule]);
      const r = reproject(dir('approach'), a, a + 1, ids, 0.005);
      const at = `${a} -> ${a + 1}: ${JSON.stringify(r)}`;
      expect(r.candidates, at).toBeGreaterThan(2000);
      expect(r.inFrame / r.candidates, at).toBeGreaterThan(0.99);
      expect(r.sameId / r.inFrame, at).toBeGreaterThan(0.98);
      expect(r.medianRelError, at).toBeLessThan(2e-3);
      expect(r.inlierShare, at).toBeGreaterThan(0.9);
      // The negative control: carried with frame k's camera, as if it had not moved, frame k does not land on k+1.
      const still = reproject(dir('approach'), a, a + 1, ids, 0.005, a);
      expect(still.medianRelError, `still camera ${JSON.stringify(still)}`).toBeGreaterThan(3e-3);
      expect(still.inlierShare, `still camera ${JSON.stringify(still)}`).toBeLessThan(0.1);
    }
  });

  it('only the parts that stand still are carried: on scene 4 the shell reprojects half a second on, the opening petals do not', () => {
    for (const a of [60, 75, 90]) {
      const b = a + 15;
      const ids = staticIds('s04', a / FPS, b / FPS, HELD);
      expect(ids.has(SPHERE_ID['home-shell'])).toBe(true);
      expect(ids.has(SPHERE_ID['home-hatch'])).toBe(false);
      const still = reproject(dir('opening'), a, b, ids, 0.005);
      expect(still.medianRelError, JSON.stringify(still)).toBeLessThan(2e-3);
      expect(still.inlierShare, JSON.stringify(still)).toBeGreaterThan(0.9);
      const petals = reproject(dir('opening'), a, b, new Set([SPHERE_ID['home-hatch']]), 0.005);
      expect(petals.inlierShare, JSON.stringify(petals)).toBeLessThan(0.5);
      expect(petals.medianRelError, JSON.stringify(petals)).toBeGreaterThan(5e-3);
    }
  });

  it('the second sphere has ids of its own in the pack, apart from the home sphere and the capsule; without it there are none', () => {
    const m = manifestOf(dir('second'));
    expect(m.encodings.ids.legend.map((e) => e.name)).toEqual(SPHERE_ID_LEGEND.map((e) => e.name));
    const { bodies } = m as unknown as { bodies: Record<string, { ids: number[] }> };
    expect(bodies.second!.ids).toEqual([...BODY_IDS.second]);
    expect((manifestOf(dir('sample')) as unknown as { bodies: object }).bodies).not.toHaveProperty('second');
    const f = cameraOf(dir('second')).frames[0]!.frame;
    expect(f).toBe(75);
    const second = countIds(dir('second'), f, BODY_IDS.second);
    const home = countIds(dir('second'), f, BODY_IDS.home);
    expect(second, 'second-sphere pixels').toBeGreaterThan(200);
    expect(home, 'home pixels').toBeGreaterThan(2000);
    expect(countIds(dir('second'), f, [SPHERE_ID['second-shell']])).toBeGreaterThan(0);
    for (const i of cameraOf(dir('sample')).frames.map((x) => x.frame)) expect(countIds(dir('sample'), i, BODY_IDS.second), `frame ${i}`).toBe(0);
    expect(Object.keys(manifestOf(dir('sample')) as object)).toEqual(Object.keys(m as object));
  });
});
