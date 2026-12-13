import { execFile } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { chromium, type Browser, type Page } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildCity } from '../src/city';
import { flightPath, MINI_FLIGHT, type FlightPath } from '../src/flight';
import { SOFTWARE_GL } from '../src/gl-flags.mjs';
import { planRungs } from '../src/rungs';
import { buildViewer } from '../src/viewer-build.mjs';
import { renderReady, whyNoBrowser } from './render-env';

/**
 * The viewer's exact-frame mode against the bake: the same frame index gives the same PNG bytes. The bake runs the way people
 * run it (`node src/render.mjs --only ...`, software GL) and writes the sha256 of each frame to diag.json. The viewer is built
 * the way `build:viewer` builds it, served under a sub-path, and opened in a fresh browser on the same software GL. There the
 * camera is first moved by hand in free mode and by a marker in flight mode; then, in exact-frame mode, each beat marker is
 * clicked and one frame is typed in, and the hash the page shows is read. Needs a Chromium (no GPU, no network); it skips
 * without one, unless MML_REQUIRE_RENDER is set (CI sets it), in which case it fails: see render-env.ts.
 */
const ready = renderReady(await whyNoBrowser());

const SIZE = '640x360';
/** A frame that is no beat, typed into the frame field. */
const TYPED = 120;
const ORIGIN = 'https://viewer.test';
const BASE = '/masia-media-lab/city/';
const TYPES: Record<string, string> = { html: 'text/html', js: 'text/javascript', css: 'text/css' };
const exec = promisify(execFile);

describe.skipIf(!ready)('viewer: exact-frame mode draws the bake bytes', () => {
  let path: FlightPath;
  let work: string;
  let bake: Map<number, string>;
  let vacuumBake: Map<number, string>;
  let browser: Browser;
  let page: Page;
  const outside: string[] = [];
  const errors: string[] = [];

  beforeAll(async () => {
    path = flightPath(planRungs(buildCity(1), MINI_FLIGHT).rungs, MINI_FLIGHT);
    const frames = [...path.beats.map((b) => b.frameAt), TYPED];
    work = mkdtempSync(join(tmpdir(), 'mml-city-viewer-'));
    await exec(process.execPath, [resolve(import.meta.dirname, '../src/render.mjs'), '--only', frames.join(','), '--size', SIZE, '--out', work]);
    const diag = JSON.parse(readFileSync(join(work, 'diag.json'), 'utf8')) as { perFrame: { frame: number; sha256: string }[] };
    bake = new Map(diag.perFrame.map((f) => [f.frame, f.sha256]));
    // the same frame in the vacuum look, from the same command with --look
    const vacuumOut = join(work, 'vacuum');
    await exec(process.execPath, [resolve(import.meta.dirname, '../src/render.mjs'), '--only', String(TYPED), '--size', SIZE, '--look', 'vacuum', '--out', vacuumOut]);
    const vdiag = JSON.parse(readFileSync(join(vacuumOut, 'diag.json'), 'utf8')) as { perFrame: { frame: number; sha256: string }[] };
    vacuumBake = new Map(vdiag.perFrame.map((f) => [f.frame, f.sha256]));

    const files = await buildViewer({ write: false });
    browser = await chromium.launch({ args: SOFTWARE_GL });
    page = await browser.newPage({ viewport: { width: 900, height: 640 }, deviceScaleFactor: 1 });
    // A software-GL runner draws the flight at a few frames a second and the page is busy between them: a click can wait longer than
    // Playwright's 30 s, so the actions here get the same two minutes the tests do.
    page.setDefaultTimeout(120_000);
    page.on('pageerror', (e) => errors.push(e.message));
    // Everything the page asks for is answered here; a request outside the sub-path is recorded and refused.
    await page.route('**/*', async (route) => {
      const url = new URL(route.request().url());
      const name = url.pathname.startsWith(BASE) ? url.pathname.slice(BASE.length) || 'index.html' : null;
      const body = url.origin === ORIGIN && name !== null ? files.get(name) : undefined;
      if (!body) { outside.push(url.href); return route.fulfill({ status: 404, body: '' }); }
      return route.fulfill({ status: 200, contentType: TYPES[name!.split('.').pop()!] ?? 'application/octet-stream', body: Buffer.from(body) });
    });
  }, 300_000);

  afterAll(async () => {
    await browser?.close();
    if (work) rmSync(work, { recursive: true, force: true });
  });

  const hashShown = async (frame: number): Promise<string> => {
    const sha = page.locator(`#sha[data-frame="${frame}"][data-sha256]`);
    await sha.waitFor({ timeout: 120_000 });
    return (await sha.getAttribute('data-sha256')) as string;
  };

  it('loads from a sub-path, asking only for files under it', async () => {
    await page.goto(`${ORIGIN}${BASE}?size=${SIZE}`);
    await page.locator('#app[data-ready]').waitFor({ timeout: 120_000 });
    expect(outside).toEqual([]);
    expect(errors).toEqual([]);
  }, 300_000);

  it('after free and flight mode moved the camera, the hash of each frame equals the bake hash', async () => {
    // free mode: orbit and zoom by hand
    await page.click('[role="tab"][data-mode="free"]');
    const box = (await page.locator('#live').boundingBox())!;
    const [cx, cy] = [box.x + box.width / 2, box.y + box.height / 2];
    await page.mouse.move(cx, cy);
    await page.mouse.down();
    await page.mouse.move(cx + 140, cy + 50, { steps: 6 });
    await page.mouse.up();
    await page.mouse.wheel(0, -600);

    // flight mode: a marker puts the playhead on its beat
    await page.click('[role="tab"][data-mode="flight"]');
    const node = path.beats.find((b) => b.id === 'node')!;
    await page.click('.marker[data-id="node"]');
    expect(Number(await page.inputValue('#scrub'))).toBeCloseTo(node.at, 9);

    // exact-frame mode: every beat marker, then a frame typed in
    await page.click('[role="tab"][data-mode="exact"]');
    const seen = new Map<number, string>();
    for (const b of path.beats) {
      await page.click(`.marker[data-id="${b.id}"]`);
      seen.set(b.frameAt, await hashShown(b.frameAt));
    }
    await page.fill('#frame', String(TYPED));
    await page.press('#frame', 'Enter');
    seen.set(TYPED, await hashShown(TYPED));

    const byIndex = (a: number, b: number): number => a - b;
    expect([...seen.keys()].sort(byIndex)).toEqual([...bake.keys()].sort(byIndex));
    for (const [frame, sha] of seen) expect({ frame, sha }).toEqual({ frame, sha: bake.get(frame) });
    expect(new Set(seen.values()).size).toBe(seen.size); // five frames, five different pictures
    expect(errors).toEqual([]);
  }, 300_000);

  it('the look is a URL parameter and a menu: ?look=vacuum draws the bake of --look vacuum, and the menu goes back', async () => {
    await page.goto(`${ORIGIN}${BASE}?size=${SIZE}&look=vacuum&mode=exact&frame=${TYPED}`);
    await page.locator('#app[data-ready]').waitFor({ timeout: 120_000 });
    expect(await page.inputValue('#look')).toBe('vacuum');
    const vacuum = await hashShown(TYPED);
    expect(vacuum).toBe(vacuumBake.get(TYPED));
    expect(vacuum).not.toBe(bake.get(TYPED));
    await page.selectOption('#look', 'default');
    expect(await hashShown(TYPED)).toBe(bake.get(TYPED));
    expect(new URL(page.url()).searchParams.has('look')).toBe(false);
    expect(outside).toEqual([]);
    expect(errors).toEqual([]);
  }, 300_000);
});
