/**
 * Free flight in the island and city viewers, saved into the film: the editor serves a viewer under /viewers/<package>/ for a
 * scene's engine layer, a person flies it by hand (here: keys held down, synthetic key presses), records two seconds, stops and
 * saves, and the film file then holds the path: the layer's `path` param names a data artifact whose keys move the way the camera
 * did. The viewers are built into a folder of the test's own; the save goes through the editor's own tool
 * (`studio_flight_keys_set`), so the ground check and the draft version apply. Needs Playwright's Chromium with WebGL (software
 * GL), as the viewers' own browser tests do, and no system browser stands in for it (`launch`); skips without it unless
 * MML_REQUIRE_RENDER is set.
 */
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Browser, Page } from 'playwright-core';
import { flightKeysFromSrc, type FilmSpec } from '@masia-media-lab/spec';
import { SOFTWARE_GL } from '@masia-media-lab/city/gl-flags';
import { createEditorServer, type EditorServer } from '../src/server';
import { registerFlightWorlds } from '../src/flight';
import { REQUIRE_RENDER, launch } from './browser';
import { bench, film, type Bench } from './helpers';

const exec = promisify(execFile);

/** The short film with an island layer on s01 and a city layer on s02. */
function seeded(): FilmSpec {
  const spec = film();
  spec.scenes[0]!.layers.push({ id: 'isle', kind: 'procedural', generator: 'island', params: {}, startMs: 0, endMs: 1_000, z: 0, opacity: 1, parked: true });
  spec.scenes[1]!.layers.push({ id: 'town', kind: 'procedural', generator: 'city', params: {}, startMs: 0, endMs: 1_000, z: 0, opacity: 1, parked: true });
  return spec;
}

let browser: Browser | undefined;
let why: string | null = null;
let b: Bench;
let srv: EditorServer;
let repo: string;

beforeAll(async () => {
  const got = await launch(SOFTWARE_GL, true);
  if (typeof got === 'string') {
    why = `no browser starts here (${got})`;
    if (process.env[REQUIRE_RENDER]) throw new Error(`${REQUIRE_RENDER} is set, so the page test may not skip, but ${why}.`);
    return;
  }
  browser = got;
  repo = await mkdtemp(join(tmpdir(), 'mml-fly-'));
  // a workspace of two packages that declare their viewers as the lab's own do (the declarations read from them, not copied)
  await writeFile(join(repo, 'pnpm-workspace.yaml'), 'packages:\n  - island\n  - city\n');
  for (const pkg of ['island', 'city']) {
    const real = JSON.parse(await readFile(resolve(import.meta.dirname, '../..', pkg, 'package.json'), 'utf8')) as { name: string; mediaLab: unknown };
    await mkdir(join(repo, pkg), { recursive: true });
    await writeFile(join(repo, pkg, 'package.json'), JSON.stringify({ name: real.name, mediaLab: real.mediaLab }));
  }
  await exec(process.execPath, [resolve(import.meta.dirname, '../../island/viewer/build.mjs'), '--out', join(repo, 'island', 'dist', 'viewer')]);
  const city = pathToFileURL(resolve(import.meta.dirname, '../../city/src/viewer-build.mjs')).href;
  await exec(process.execPath, ['--input-type=module', '-e', `await (await import(${JSON.stringify(city)})).buildViewer({ outdir: ${JSON.stringify(join(repo, 'city', 'dist', 'viewer'))} })`]);
  registerFlightWorlds();
  b = await bench(seeded());
  srv = await createEditorServer({ store: b.store, agent: null, sceneRenderer: null, viewersRepo: repo });
}, 120_000);

afterAll(async () => {
  await browser?.close();
  await srv?.close();
  await b?.cleanup();
  if (repo) await rm(repo, { recursive: true, force: true });
});

/** The keys of an engine layer's path, as the film file holds them. */
async function savedPath(sceneAt: number, layerId: string) {
  const scene = (await b.spec()).scenes[sceneAt]!;
  const layer = scene.layers.find((l) => l.id === layerId)!;
  expect(layer.kind === 'procedural' && layer.params?.['path']).toBe(`path-${layerId}`);
  const artifact = scene.artifacts?.find((a) => a.id === `path-${layerId}`);
  expect(artifact?.kind).toBe('data');
  return flightKeysFromSrc(artifact!.src)!;
}

/**
 * Hold (or let go of) these keys all in one step of the page, as the viewers read them (`code`, on the window): pressed one after
 * the other, a frame drawn in between on a slow runner flies with the first key alone.
 */
async function holdKeys(page: Page, codes: readonly string[], down: boolean): Promise<void> {
  await page.evaluate(
    ([codes, down]) => {
      for (const code of codes) window.dispatchEvent(new KeyboardEvent(down ? 'keydown' : 'keyup', { code, key: code.replace(/^Key/, '').toLowerCase() }));
    },
    [codes, down] as const,
  );
}

describe('free flight in the viewers', () => {
  it('records two seconds flown by hand and saves them as the layer\'s camera path', async (ctx) => {
    if (!browser) ctx.skip(why ?? 'no browser');
    const page = await browser!.newPage({ viewport: { width: 1200, height: 800 } });
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(`${srv.url}/viewers/island/?scene=s01&layer=isle`);
    await page.waitForFunction(() => document.body.dataset.state === 'ready', null, { timeout: 90_000 });
    expect(await page.locator('#fly-save').textContent()).toBe('Save to scene');

    await page.locator('[data-view=fly]').click();
    await page.waitForFunction(() => document.body.dataset.flyEye !== undefined);
    const from = (await page.evaluate(() => document.body.dataset.flyEye))!.split(',').map(Number);
    await page.locator('#fly-record').click();
    await holdKeys(page, ['KeyE', 'KeyD'], true);
    await page.waitForFunction(() => Number(document.body.dataset.flyRecS) >= 2, null, { timeout: 60_000 });
    await holdKeys(page, ['KeyE', 'KeyD'], false);
    await page.locator('#fly-record').click();
    const keys = Number(await page.evaluate(() => document.body.dataset.flyKeys));
    expect(keys).toBeGreaterThanOrEqual(2);
    // the link keeps the scene and the layer, so a reload still saves there
    expect(new URL(page.url()).searchParams.get('scene')).toBe('s01');

    await page.locator('#fly-save').click();
    await page.waitForFunction(() => document.body.dataset.flySaved !== undefined, null, { timeout: 60_000 });
    expect(await page.locator('#fly-said').textContent()).toMatch(/^Saved to scene s01, layer isle\./);
    expect(await page.evaluate(() => document.body.dataset.flySaved)).toBe('1');

    const path = await savedPath(0, 'isle');
    expect(path.scene).toBe('island');
    expect(path.keys).toHaveLength(keys);
    const first = path.keys[0]!;
    const last = path.keys.at(-1)!;
    expect(first.at).toBe(0);
    expect(last.at).toBeGreaterThanOrEqual(2);
    // E held: up; D held: to the right; together no faster than one key (300 m/s), so as far up as sideways. How far depends on
    // how fast the page draws: a frame moves the camera by its own time but by 0.1 s at most (about 21 m each way), so two seconds
    // of slow software-GL frames move it less than two seconds of fast ones, and one frame at least
    expect(first.eye[1]).toBeCloseTo(from[1]!, -1);
    const rise = last.eye[1] - first.eye[1];
    expect(rise).toBeGreaterThan(15);
    expect(Math.hypot(last.eye[0] - first.eye[0], last.eye[2] - first.eye[2]) / rise).toBeCloseTo(1, 1);
    expect(errors).toEqual([]);
    await page.close();
  }, 240_000);

  it('records two seconds over the city, backing away and climbing, and saves them as the city layer\'s path', async (ctx) => {
    if (!browser) ctx.skip(why ?? 'no browser');
    const page = await browser!.newPage({ viewport: { width: 1200, height: 800 } });
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(`${srv.url}/viewers/city/?scene=s02&layer=town&mode=fly`);
    await page.waitForFunction(() => document.getElementById('app')?.dataset.ready === '1', null, { timeout: 90_000 });
    await page.waitForFunction(() => document.getElementById('app')?.dataset.flyEye !== undefined);
    const home = await page.evaluate(() => document.getElementById('app')?.dataset.flyEye);
    expect(await page.locator('#fly-save').textContent()).toBe('Save to scene');
    await page.locator('#fly-record').click();
    await holdKeys(page, ['KeyS', 'KeyE'], true);
    await page.waitForFunction(() => Number(document.getElementById('app')?.dataset.flyRecS) >= 2, null, { timeout: 60_000 });
    await holdKeys(page, ['KeyS', 'KeyE'], false);
    await page.keyboard.press('KeyR');
    const keys = Number(await page.evaluate(() => document.getElementById('app')?.dataset.flyKeys));
    expect(keys).toBeGreaterThanOrEqual(2);
    await page.locator('#fly-save').click();
    await page.waitForFunction(() => document.getElementById('app')?.dataset.flySaved !== undefined, null, { timeout: 60_000 });
    expect(await page.locator('#fly-said').textContent()).toMatch(/^Saved to scene s02, layer town\./);

    const path = await savedPath(1, 'town');
    expect(path.scene).toBe('city');
    expect(path.keys).toHaveLength(keys);
    expect(path.keys.at(-1)!.at).toBeGreaterThanOrEqual(2);
    // the pace is the distance to the nearest surface a second (about ten metres down among the homes), and a slow software-GL
    // frame moves the camera at most 0.1 s: back and up by metres, not tens of them
    const [first, last] = [path.keys[0]!, path.keys.at(-1)!];
    expect(last.eye[1]).toBeGreaterThan(first.eye[1]);
    expect(Math.hypot(last.eye[0] - first.eye[0], last.eye[1] - first.eye[1], last.eye[2] - first.eye[2])).toBeGreaterThan(2);

    // the arrows turn (the line under the buttons gives the speed and the heading), and H goes back to the flight's first camera
    const line = /· [\d.]+ km\/h · heading (\d+)° (N|NE|E|SE|S|SW|W|NW)$/;
    const bearing = async (): Promise<number> => Number(line.exec((await page.locator('#fly-clock').textContent()) ?? '')?.[1]);
    const before = await bearing();
    await holdKeys(page, ['ArrowLeft'], true);
    await page.waitForFunction((b) => { const m = /heading (\d+)°/.exec(document.getElementById('fly-clock')?.textContent ?? ''); return m !== null && Number(m[1]) !== b; }, before, { timeout: 30_000 });
    await holdKeys(page, ['ArrowLeft'], false);
    expect(await bearing()).not.toBe(before);
    await page.keyboard.press('KeyH');
    await page.waitForFunction((h) => document.getElementById('app')?.dataset.flyEye === h, home, { timeout: 30_000 });
    expect(errors).toEqual([]);
    await page.close();
  }, 240_000);
});
