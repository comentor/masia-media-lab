import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { buildCity } from '../src/city';
import { geodesic } from '../src/geodesic';
import {
  DEPTH_CODE_NONE, ID, ID_LEGEND, NORMAL_CODE_ZERO, applyM4, decodeDepth, decodeNormalComponent, depthRelativeStep,
  project, unproject, type PackCameraFrame, type PackIntrinsics,
} from '../src/pack';
import { HEART_FREQ, K0_R } from '../src/params';
import { decodePng } from '../src/png';
import { norm, sub, type Vec3 } from '../src/vec3';
import { controlReady, whyNoControl } from './control-env';

/**
 * The pixels half of the control pack: a real run of the shipped command, in a real browser, judged against the geometry
 * it came from. Every claim the README makes about the pack is asserted here as a bound; the figures it quotes are one run's
 * measurements inside those bounds. When no Chromium starts the file skips,
 * unless MML_REQUIRE_RENDER is set (CI sets it), in which case it fails: see control-env.ts.
 *
 * Two beats are enough and 640x360 keeps it quick: frame 9 holds the Masia sphere across 300 pixels (the silhouette, the
 * grazing edges) and frame 48 holds it across 56 (a small mask, where a centroid is unforgiving). Those two frames are the
 * miniature's (6 s, 180 frames), which the pack and the bake are asked for by name: the default flight (the 40 s zoom-out) is held
 * on the sphere until frame 90 and has its small mask at frame 285, so the pack's maths is judged on the miniature's two frames
 * and the default flight gets a run of its own, one frame, at the end.
 */
const ready = controlReady(await whyNoControl());
const root = resolve(import.meta.dirname, '..');
const FRAMES = [9, 48];
/** The flight those two frames belong to. */
const FLIGHT = 'mini';
/** One frame of the default flight: the grono's beat. */
const DEFAULT_FRAME = 285;
const WIDTH = 640;
const HEIGHT = 360;

const work = mkdtempSync(join(tmpdir(), 'mml-city-control-'));
afterAll(() => rmSync(work, { recursive: true, force: true }));

const sha = (b: Uint8Array): string => createHash('sha256').update(b).digest('hex');
const frameFile = (dir: string, kind: string, i: number): Uint8Array =>
  readFileSync(join(dir, kind, `f${String(i).padStart(4, '0')}.png`));

function control(out: string, flight: readonly string[] = ['--flight', FLIGHT], only: readonly number[] = FRAMES): void {
  execFileSync(process.execPath, [
    '--experimental-strip-types', 'src/control.ts', '--out', out, ...flight,
    '--only', only.join(','), '--width', String(WIDTH), '--height', String(HEIGHT),
  ], { cwd: root, stdio: 'pipe' });
}

interface Pack {
  readonly dir: string;
  readonly manifest: {
    contentHash: string;
    geometryHash: string;
    hero: { center: Vec3; radius: number };
    flight: string;
    flightFrames: number;
    files: { path: string; bytes: number; sha256: string }[];
    size: { width: number; height: number };
    encodings: { ids: { legend: { id: number; name: string }[]; blendedPixels: number } };
  };
  readonly camera: { intrinsics: PackIntrinsics; frames: PackCameraFrame[] };
}

function read(dir: string): Pack {
  return {
    dir,
    manifest: JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8')),
    camera: JSON.parse(readFileSync(join(dir, 'camera.json'), 'utf8')),
  };
}

/** One frame's three signals, decoded out of the files the run wrote. */
function signals(pack: Pack, i: number) {
  const depth = decodePng(frameFile(pack.dir, 'depth', i));
  const normals = decodePng(frameFile(pack.dir, 'normals', i));
  const ids = decodePng(frameFile(pack.dir, 'ids', i));
  const cam = pack.camera.frames.find((f) => f.frame === i);
  if (!cam) throw new Error(`camera.json has no frame ${i}`);
  const intr = pack.camera.intrinsics;
  return {
    depth, normals, ids, cam, intr,
    width: ids.width, height: ids.height,
    idAt: (p: number): number => ids.samples[p] as number,
    zAt: (p: number): number => decodeDepth(depth.samples[p] as number, cam.near, cam.far),
    nAt: (p: number): Vec3 => [0, 1, 2].map((c) => decodeNormalComponent(normals.samples[p * 3 + c] as number)) as unknown as Vec3,
  };
}

/** Eye depth where the ray through pixel (x, y) first meets the sphere (centre in view space), or null if it misses. */
function raySphere(intr: PackIntrinsics, x: number, y: number, centre: Vec3, radius: number): number | null {
  const u = norm(unproject(intr, x, y, 1));
  const b = u[0] * centre[0] + u[1] * centre[1] + u[2] * centre[2];
  const c = centre[0] ** 2 + centre[1] ** 2 + centre[2] ** 2 - radius * radius;
  const disc = b * b - c;
  if (disc <= 0) return null;
  return -(u[2] * (b - Math.sqrt(disc)));
}

/**
 * How far the drawn Masia sphere can sit inside the analytic one. It is a geodesic polyhedron with its vertices ON the
 * sphere, so a pixel in the middle of a facet reads up to that facet's sagitta too far; the largest facet decides.
 */
const HEART_SAGITTA_M = (() => {
  const g = geodesic(HEART_FREQ);
  let worst = 0;
  for (const f of g.faces) {
    const tri = f.map((v) => g.verts[v] as Vec3);
    const mid = norm([0, 1, 2].map((k) => tri.reduce((s, v) => s + (v[k] as number), 0)) as unknown as Vec3);
    for (const v of tri) worst = Math.max(worst, Math.acos(Math.min(1, mid[0] * v[0] + mid[1] * v[1] + mid[2] * v[2])));
  }
  return K0_R * (1 - Math.cos(worst));
})();

let packA: Pack;
let packB: Pack;
let packDefault: Pack;
if (ready) {
  control(join(work, 'a'));
  control(join(work, 'b'));
  control(join(work, 'default'), [], [DEFAULT_FRAME]);
  packA = read(join(work, 'a'));
  packB = read(join(work, 'b'));
  packDefault = read(join(work, 'default'));
}

describe.skipIf(!ready)('the control pack is the same pack twice', () => {
  it('two runs write byte-identical files, and the manifest says so', () => {
    expect(packA.manifest.contentHash).toBe(packB.manifest.contentHash);
    expect(packA.manifest.files).toEqual(packB.manifest.files);
    for (const f of packA.manifest.files) {
      const bytes = readFileSync(join(packA.dir, f.path));
      expect(bytes.length, f.path).toBe(f.bytes);
      expect(sha(bytes), f.path).toBe(f.sha256);
      expect(sha(readFileSync(join(packB.dir, f.path))), f.path).toBe(f.sha256);
    }
    // ... and the manifest covers the whole pack, not a sample of it
    expect(packA.manifest.files.map((f) => f.path).sort()).toEqual([
      'camera.json',
      ...FRAMES.flatMap((i) => ['beauty', 'depth', 'ids', 'normals'].map((k) => `${k}/f${String(i).padStart(4, '0')}.png`)),
    ].sort());
  });

  it('beauty is the bake, byte for byte', () => {
    const bake = join(work, 'bake');
    execFileSync(process.execPath, [
      'src/render.mjs', '--flight', FLIGHT, '--only', FRAMES.join(','), '--size', `${WIDTH}x${HEIGHT}`, '--out', bake,
    ], { cwd: root, stdio: 'pipe' });
    for (const i of FRAMES) {
      expect(sha(frameFile(packA.dir, 'beauty', i)), `frame ${i}`).toBe(sha(frameFile(join(bake, 'frames').replace(/frames$/, ''), 'frames', i)));
    }
  });

  it('without --flight the pack is the 40 s zoom-out, and a frame of it is the bake\'s frame of the same flight', () => {
    expect(packDefault.manifest.flight).toBe('zoomout');
    expect(packDefault.manifest.flightFrames).toBe(1200);
    expect(packA.manifest.flight).toBe('mini');
    expect(packA.manifest.flightFrames).toBe(180);
    const bake = join(work, 'bake-default');
    execFileSync(process.execPath, ['src/render.mjs', '--only', String(DEFAULT_FRAME), '--size', `${WIDTH}x${HEIGHT}`, '--out', bake], { cwd: root, stdio: 'pipe' });
    expect(sha(frameFile(packDefault.dir, 'beauty', DEFAULT_FRAME))).toBe(sha(frameFile(bake, 'frames', DEFAULT_FRAME)));
  });

  it('the pack is of the city the bake builds', () => {
    expect(packA.manifest.geometryHash).toBe(buildCity(1).hash);
    expect(packA.manifest.hero.center).toEqual([...buildCity(1).hero.center]);
    expect(packA.manifest.size).toEqual({ width: WIDTH, height: HEIGHT });
  });
});

describe.skipIf(!ready)('depth is right, not just plausible', () => {
  it.each(FRAMES)('frame %i: decoded depth matches the analytic ray-sphere over the Masia sphere', (i) => {
    const s = signals(packA, i);
    const centre = applyM4(s.cam.worldToCamera, packA.manifest.hero.center);
    const step = depthRelativeStep(s.cam.near, s.cam.far);
    let facing = 0;
    let worstFacing = 0;
    let worstAll = 0;
    for (let y = 0; y < s.height; y += 1) {
      for (let x = 0; x < s.width; x += 1) {
        const p = y * s.width + x;
        if (s.idAt(p) !== ID.heart) continue;
        const analytic = raySphere(s.intr, x, y, centre, packA.manifest.hero.radius);
        if (analytic === null) continue;
        const rel = Math.abs(s.zAt(p) - analytic) / analytic;
        worstAll = Math.max(worstAll, rel);
        // Where the facet faces the camera the chord is nearly the sphere; at grazing incidence it is not, and the test
        // says which case it is judging instead of averaging the two together.
        if (s.nAt(p)[2] > Math.SQRT1_2) { facing += 1; worstFacing = Math.max(worstFacing, rel); }
      }
    }
    expect(facing).toBeGreaterThan(200);
    // The flat facet of the drawn polyhedron, spread over the oblique ray, plus one depth code.
    const allowed = (HEART_SAGITTA_M / K0_R) * Math.SQRT2 + step;
    expect(worstFacing).toBeLessThan(allowed);
    expect(worstAll).toBeLessThan(0.03); // the silhouette, where a chord says nothing about a sphere
  });

  it.each(FRAMES)('frame %i: unprojecting a pixel with its depth lands on the sphere surface', (i) => {
    const s = signals(packA, i);
    const centre = applyM4(s.cam.worldToCamera, packA.manifest.hero.center);
    const step = depthRelativeStep(s.cam.near, s.cam.far);
    let worst = 0;
    let n = 0;
    for (let y = 0; y < s.height; y += 1) {
      for (let x = 0; x < s.width; x += 1) {
        const p = y * s.width + x;
        if (s.idAt(p) !== ID.heart) continue;
        const z = s.zAt(p);
        const q = unproject(s.intr, x, y, z);
        worst = Math.max(worst, Math.abs(Math.hypot(...sub(q, centre)) - packA.manifest.hero.radius) - 2 * step * z);
        n += 1;
      }
    }
    expect(n).toBeGreaterThan(400);
    expect(worst).toBeLessThan(HEART_SAGITTA_M);
  });

  it.each(FRAMES)('frame %i: every id has depth and the sky has none', (i) => {
    const s = signals(packA, i);
    let solid = 0;
    let sky = 0;
    for (let p = 0; p < s.width * s.height; p += 1) {
      if (s.idAt(p) === ID.sky) {
        sky += 1;
        expect(s.depth.samples[p]).toBe(DEPTH_CODE_NONE);
      } else {
        solid += 1;
        expect(s.depth.samples[p]).not.toBe(DEPTH_CODE_NONE);
        expect(s.zAt(p)).toBeGreaterThanOrEqual(s.cam.near);
        expect(s.zAt(p)).toBeLessThanOrEqual(s.cam.far);
      }
    }
    expect(sky).toBeGreaterThan(0);
    expect(solid).toBeGreaterThan(0);
  });
});

describe.skipIf(!ready)('normals', () => {
  it.each(FRAMES)('frame %i: every normal with geometry behind it is a unit vector', (i) => {
    const s = signals(packA, i);
    let worst = 0;
    let n = 0;
    for (let p = 0; p < s.width * s.height; p += 1) {
      if (s.idAt(p) === ID.sky) {
        for (let c = 0; c < 3; c += 1) expect(s.normals.samples[p * 3 + c]).toBe(NORMAL_CODE_ZERO);
        continue;
      }
      worst = Math.max(worst, Math.abs(Math.hypot(...s.nAt(p)) - 1));
      n += 1;
    }
    expect(n).toBeGreaterThan(1000);
    // A component steps by 1 / 32767, so a length cannot be truer than that.
    expect(worst).toBeLessThan(3 / (NORMAL_CODE_ZERO - 1));
  });

  it.each(FRAMES)('frame %i: over the Masia sphere the normal is the analytic one, within a facet', (i) => {
    const s = signals(packA, i);
    const centre = applyM4(s.cam.worldToCamera, packA.manifest.hero.center);
    const radius = packA.manifest.hero.radius;
    // The facet angle: a flat facet's normal is this far from the sphere's at the worst point of the worst facet.
    const facetDeg = (Math.acos(1 - HEART_SAGITTA_M / K0_R) * 180) / Math.PI;
    let worst = 0;
    let facing = 0;
    for (let y = 0; y < s.height; y += 1) {
      for (let x = 0; x < s.width; x += 1) {
        const p = y * s.width + x;
        if (s.idAt(p) !== ID.heart) continue;
        const n = s.nAt(p);
        // Near the silhouette the ray grazes, and the point where it meets the facet and the point where it meets the
        // analytic sphere drift apart along the surface; the same 45 deg cone the depth test uses keeps that out.
        if (n[2] <= Math.SQRT1_2) continue;
        const z = raySphere(s.intr, x + 0.5, y + 0.5, centre, radius);
        if (z === null) continue;
        const hit = unproject(s.intr, x + 0.5, y + 0.5, z);
        const g = norm([0, 1, 2].map((k) => (hit[k] as number) - (centre[k] as number)) as unknown as Vec3);
        const dot = g[0] * n[0] + g[1] * n[1] + g[2] * n[2];
        worst = Math.max(worst, (Math.acos(Math.min(1, dot)) * 180) / Math.PI);
        facing += 1;
      }
    }
    expect(facing).toBeGreaterThan(200);
    // One and a half facets, because two effects sit on top of the facet's own angle and both are small: the ray meets
    // the facet and the analytic sphere at points up to a sagitta apart along the surface, and three shades flat from a
    // 2x2 quad, which straddles two facets wherever a facet is only a few pixels wide (at frame 48 it is about five).
    // Smooth normals sit well inside this bound; a normal basis that is flipped or permuted blows straight past it.
    expect(worst).toBeLessThan(facetDeg * 1.5);
  });

  it.each(FRAMES)('frame %i: at the centre of the Masia sphere the normal points at the camera', (i) => {
    const s = signals(packA, i);
    const centre = applyM4(s.cam.worldToCamera, packA.manifest.hero.center);
    const [px, py] = project(s.intr, centre);
    const p = Math.round(py) * s.width + Math.round(px);
    expect(s.idAt(p)).toBe(ID.heart);
    const n = s.nAt(p);
    // The sphere is drawn flat-shaded, so the normal is the facet's, not the radius': off by at most a facet's half-angle.
    const facetDeg = (Math.acos(1 - HEART_SAGITTA_M / K0_R) * 180) / Math.PI;
    expect((Math.acos(Math.min(1, n[2])) * 180) / Math.PI).toBeLessThan(facetDeg);
    expect(n[2]).toBeGreaterThan(0.99);
  });
});

describe.skipIf(!ready)('ids', () => {
  it.each(FRAMES)('frame %i: every pixel is exactly one legend value, and nothing between two', (i) => {
    const s = signals(packA, i);
    expect(s.ids.depth).toBe(8);
    expect(s.ids.palette).toHaveLength(ID_LEGEND.length);
    const seen = new Set<number>();
    for (let p = 0; p < s.width * s.height; p += 1) seen.add(s.idAt(p));
    for (const id of seen) expect(ID_LEGEND[id], `id ${id}`).toBeDefined();
    // The legend check alone is weak here: ten ids packed into 0..9 means a blend of home (7) and sky (0) rounds to a
    // perfectly ordinary hoop (4). The pack therefore counts, in the page and before any rounding, every covered pixel
    // whose id came back between two ids, and the claim is that the count is zero.
    expect(packA.manifest.encodings.ids.blendedPixels).toBe(0);
    expect(packB.manifest.encodings.ids.blendedPixels).toBe(0);
    expect(seen.size).toBeGreaterThan(4);
    expect(seen.has(ID.sky)).toBe(true);
    expect(seen.has(ID.heart)).toBe(true);
  });

  it.each(FRAMES)("frame %i: the Masia sphere's mask centroid is where the camera says its centre is", (i) => {
    const s = signals(packA, i);
    const [px, py] = project(s.intr, applyM4(s.cam.worldToCamera, packA.manifest.hero.center));
    let sx = 0;
    let sy = 0;
    let n = 0;
    for (let y = 0; y < s.height; y += 1) {
      for (let x = 0; x < s.width; x += 1) {
        // The whole body: the ember is a cap ON the Masia sphere, so leaving it out would bite a piece off the mask.
        const id = s.idAt(y * s.width + x);
        if (id === ID.heart || id === ID.ember) { sx += x; sy += y; n += 1; }
      }
    }
    expect(n).toBeGreaterThan(400);
    // Not tighter than a pixel: the ember cap is drawn at 1.01 of the radius, so it stands a little proud of the silhouette.
    expect(Math.hypot(sx / n - px, sy / n - py)).toBeLessThan(1.5);
  });
});
