import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { ID, decodeNormalComponent, type PackCameraFrame } from '../src/pack';
import { decodePng } from '../src/png';
import { SUN_DIR } from '../src/vacuum';
import { controlReady, whyNoControl } from './control-env';

/**
 * The pixels half of the looks. A real run of the shipped command, three times: the default look, the vacuum look, and the
 * vacuum look again. What is asserted is relative to a run on the same machine and never a pixel value pinned from another GPU:
 *
 *   - the look touches the beauty pass and nothing else: depth, normals, ids and the camera are the same bytes under both;
 *   - the default look's manifest is the one it always was (no `look` key), the vacuum's says what it is;
 *   - the vacuum look is reproducible, byte for byte, like the default one;
 *   - what it draws is lit by one fixed Sun: the sky is black (bar bodies thinner than a pixel), a surface turned away from it is black,
 *     and a surface turned toward it is black where another body stands in the way.
 *
 * Skips without Chromium, fails instead of skipping when MML_REQUIRE_RENDER is set: see control-env.ts.
 */
const ready = controlReady(await whyNoControl());
const root = resolve(import.meta.dirname, '..');
const FRAMES = [9, 48];
const WIDTH = 640;
const HEIGHT = 360;

const work = mkdtempSync(join(tmpdir(), 'mml-city-look-'));
afterAll(() => rmSync(work, { recursive: true, force: true }));

const frameFile = (dir: string, kind: string, i: number): Buffer => readFileSync(join(dir, kind, `f${String(i).padStart(4, '0')}.png`));

function control(out: string, look: string | null): void {
  execFileSync(process.execPath, [
    '--experimental-strip-types', 'src/control.ts', '--out', out,
    '--only', FRAMES.join(','), '--width', String(WIDTH), '--height', String(HEIGHT),
    ...(look ? ['--look', look] : []),
  ], { cwd: root, stdio: 'pipe' });
}

interface Pack {
  readonly dir: string;
  readonly manifest: { look?: string; contentHash: string; files: { path: string; sha256: string }[]; encodings: { beauty: string } };
  readonly camera: { frames: PackCameraFrame[] };
}
const read = (dir: string): Pack => ({
  dir,
  manifest: JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8')),
  camera: JSON.parse(readFileSync(join(dir, 'camera.json'), 'utf8')),
});

let day: Pack;
let vac: Pack;
let vac2: Pack;
if (ready) {
  control(join(work, 'day'), null);
  control(join(work, 'vac'), 'vacuum');
  control(join(work, 'vac2'), 'vacuum');
  day = read(join(work, 'day'));
  vac = read(join(work, 'vac'));
  vac2 = read(join(work, 'vac2'));
}

describe.skipIf(!ready)('the look changes the beauty pass and nothing else', () => {
  it('depth, normals, ids and the camera are the same bytes under both looks', () => {
    for (const i of FRAMES) {
      for (const kind of ['depth', 'normals', 'ids']) {
        expect(frameFile(vac.dir, kind, i).equals(frameFile(day.dir, kind, i)), `${kind} ${i}`).toBe(true);
      }
    }
    expect(readFileSync(join(vac.dir, 'camera.json')).equals(readFileSync(join(day.dir, 'camera.json')))).toBe(true);
    const control = (p: Pack) => p.manifest.files.filter((f) => !f.path.startsWith('beauty/'));
    expect(control(vac)).toEqual(control(day));
  });

  it('the beauty differs, the default manifest has no look and the vacuum one names it', () => {
    for (const i of FRAMES) expect(frameFile(vac.dir, 'beauty', i).equals(frameFile(day.dir, 'beauty', i)), `beauty ${i}`).toBe(false);
    expect(day.manifest.look).toBeUndefined();
    expect(day.manifest.encodings.beauty).not.toMatch(/vacuum/);
    expect(vac.manifest.look).toBe('vacuum');
    expect(vac.manifest.encodings.beauty).toMatch(/vacuum/);
  });

  it('the vacuum look is reproducible: two runs, the same files, the same hash', () => {
    expect(vac2.manifest.contentHash).toBe(vac.manifest.contentHash);
    expect(vac2.manifest.files).toEqual(vac.manifest.files);
    for (const i of FRAMES) expect(frameFile(vac2.dir, 'beauty', i).equals(frameFile(vac.dir, 'beauty', i)), `beauty ${i}`).toBe(true);
  });
});

/** The Sun as the camera sees it: the rotation part of the column-major world-to-camera matrix applied to SUN_DIR. */
function sunInView(cam: PackCameraFrame): [number, number, number] {
  const m = cam.worldToCamera;
  return [0, 1, 2].map((r) => (m[r] as number) * SUN_DIR[0] + (m[4 + r] as number) * SUN_DIR[1] + (m[8 + r] as number) * SUN_DIR[2]) as [number, number, number];
}

interface Survey {
  /** Pixels whose whole 3x3 neighbourhood the ids call sky, and how many of them are not black. */
  readonly sky: number; readonly skyLit: number;
  /** Pixels whose whole neighbourhood is a surface turned well away from the Sun (n.s <= -0.6), and how many are not black. */
  readonly night: number; readonly nightLit: number;
  /** Pixels of a surface turned toward the Sun (n.s > 0.6) and the brightest channel among them. */
  readonly lit: number; readonly brightest: number;
  /** Pixels whose whole neighbourhood is a surface turned toward the Sun (n.s > 0.3) and that are exactly black: in another body's shadow. */
  readonly shadowed: number;
}

const surveyed = new Map<number, Survey>();
function survey(i: number): Survey {
  const known = surveyed.get(i);
  if (known) return known;
  const beauty = decodePng(frameFile(vac.dir, 'beauty', i));
  const ids = decodePng(frameFile(vac.dir, 'ids', i));
  const normals = decodePng(frameFile(vac.dir, 'normals', i));
  const cam = vac.camera.frames.find((f) => f.frame === i) as PackCameraFrame;
  const sun = sunInView(cam);
  const { width, height, channels } = beauty;
  expect([beauty.width, beauty.height]).toEqual([WIDTH, HEIGHT]);
  const black = (p: number): boolean => [0, 1, 2].every((c) => beauty.samples[p * channels + c] === 0);
  const facing = (p: number): number =>
    [0, 1, 2].reduce((s, c) => s + decodeNormalComponent(normals.samples[p * 3 + c] as number) * (sun[c] as number), 0);

  let sky = 0, skyLit = 0, night = 0, nightLit = 0, lit = 0, brightest = 0, shadowed = 0;
  for (let y = 1; y < height - 1; y += 1) {
    for (let x = 1; x < width - 1; x += 1) {
      const p = y * width + x;
      // The ids are not anti-aliased and the beauty is, so an edge pixel can hold the colour of a body its id does not name.
      // Judge only pixels whose whole 3x3 neighbourhood is of one kind.
      let allSky = true;
      let allAway = true;
      let allToward = true;
      for (let dy = -1; dy <= 1; dy += 1) {
        for (let dx = -1; dx <= 1; dx += 1) {
          const q = p + dy * width + dx;
          if (ids.samples[q] === ID.sky) { allToward = false; continue; }
          allSky = false;
          const f = facing(q);
          if (f > -0.6) allAway = false;
          if (f <= 0.3) allToward = false;
        }
      }
      const dark = black(p);
      // What is left over in the sky is bodies thinner than a pixel (a strut a few metres wide at 3 km): the ids sample the pixel's
      // centre and miss them, the anti-aliased beauty does not. A sky gradient or a field of stars would show in nearly every pixel.
      if (allSky) { sky += 1; if (!dark) skyLit += 1; }
      else if (allAway && ids.samples[p] !== ID.sky) { night += 1; if (!dark) nightLit += 1; }
      else if (allToward && dark) shadowed += 1;
      if (ids.samples[p] !== ID.sky && facing(p) > 0.6) {
        lit += 1;
        for (let c = 0; c < 3; c += 1) brightest = Math.max(brightest, beauty.samples[p * channels + c] as number);
      }
    }
  }
  const found = { sky, skyLit, night, nightLit, lit, brightest, shadowed };
  surveyed.set(i, found);
  return found;
}

describe.skipIf(!ready)('the vacuum frame is lit by one Sun and by nothing else', () => {
  it.each(FRAMES)('frame %i: the sky is black, and so is a surface turned away from the Sun', (i) => {
    const { sky, skyLit, night, nightLit, lit, brightest } = survey(i);
    expect(sky).toBeGreaterThan(1000);
    expect(night).toBeGreaterThan(50);
    expect(lit).toBeGreaterThan(50);
    // a sky gradient, stars or an ambient fill would put nearly every one of these pixels above 0
    expect(skyLit / sky).toBeLessThan(0.1);
    expect(nightLit / night).toBeLessThan(0.25);
    // ... and the side facing the Sun is lit: it is a light, not a black frame
    expect(brightest).toBeGreaterThan(120);
  });

  it('a surface turned toward the Sun can be black all the same: in the shadow of another body', () => {
    // Nothing else makes a lit-facing surface exactly 0: there is no ambient light, no emissive material and no environment.
    const counts = FRAMES.map((i) => survey(i).shadowed);
    expect(counts.reduce((a, b) => a + b, 0), `black pixels facing the Sun, per frame: ${counts.join(', ')}`).toBeGreaterThan(50);
  });
});
