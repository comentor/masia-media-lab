/**
 * The Artifacts tab in a real browser: a click on an artifact opens it (the picture, the data) and selects the layer that uses
 * it, and an engine layer offers its package's viewer. The page is served the way `pnpm dev` serves it, on a film file in a temp
 * folder. Needs a Chromium; skips without one unless MML_REQUIRE_RENDER is set (see inspector.page.test.ts).
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Browser } from 'playwright-core';
import type { FilmSpec } from '@masia-media-lab/spec';
import { createEditorServer, type EditorServer } from '../src/server';
import { attachDevPage, lateMiddleware } from '../src/dev';
import { REQUIRE_RENDER, launch } from './browser';
import { bench, film, type Bench } from './helpers';

// a 1x1 png
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

/** The short film with, on s01, a picture drawn by a layer, a data file nobody uses, and the island engine parked. */
function seeded(): FilmSpec {
  const spec = film();
  const s = spec.scenes[0]!;
  s.artifacts = [
    { id: 'pic', kind: 'image', title: 'A picture', src: 'media/pic.png' },
    { id: 'cues', kind: 'data', title: 'Some cues', src: 'media/cues.json' },
  ];
  s.layers.push(
    { id: 'photo', kind: 'image', src: 'media/pic.png', startMs: 0, endMs: 1_000, z: 0, opacity: 1 },
    { id: 'isle', kind: 'procedural', generator: 'island', params: {}, startMs: 0, endMs: 1_000, z: 0, opacity: 1, parked: true },
  );
  return spec;
}

let browser: Browser | undefined;
let why: string | null = null;
let b: Bench;
let srv: EditorServer;
let closeVite: (() => Promise<void>) | undefined;

beforeAll(async () => {
  const got = await launch();
  if (typeof got === 'string') {
    why = `no browser starts here (${got})`;
    if (process.env[REQUIRE_RENDER]) throw new Error(`${REQUIRE_RENDER} is set, so the page test may not skip, but ${why}.`);
    return;
  }
  browser = got;
  b = await bench(seeded());
  await mkdir(join(b.dir, 'media'), { recursive: true });
  await writeFile(join(b.dir, 'media', 'pic.png'), PNG);
  await writeFile(join(b.dir, 'media', 'cues.json'), JSON.stringify({ v: 2, cues: [[0, 'A'], [120, 'B']] }));
  const late = lateMiddleware();
  srv = await createEditorServer({ store: b.store, agent: null, fallback: late.handle });
  const page = await attachDevPage(srv.server, { logLevel: 'error' });
  closeVite = () => page.close();
  late.set(page.middlewares);
}, 60_000);

afterAll(async () => {
  await browser?.close();
  await srv?.close();
  await closeVite?.();
  await b?.cleanup();
});

describe('the Artifacts tab in a browser', () => {
  it('opens an artifact on a click and selects the layer that draws it; data opens as its JSON', async (ctx) => {
    if (!browser) ctx.skip(why ?? 'no browser');
    const page = await browser!.newPage({ viewport: { width: 1440, height: 900 } });
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(srv.url);
    await page.locator('#itab-artifacts').click();
    const pic = page.locator('[data-artifact="pic"]');
    await pic.getByRole('button', { name: 'A picture', exact: true }).click();
    const preview = pic.getByTestId('artifact-preview');
    await expect.poll(() => preview.locator('img').getAttribute('src'), { timeout: 15_000 }).toBe('/media/media/pic.png');
    // the layer is selected on the timeline while the tab stays on the artifacts
    await expect.poll(() => page.locator('.lh.sel .nm').textContent(), { timeout: 10_000 }).toBe('photo');
    expect(await page.locator('#itab-artifacts').getAttribute('aria-selected')).toBe('true');
    // its layer button goes to the layer
    await preview.getByRole('button', { name: 'Layer photo' }).click();
    await expect.poll(() => page.getByTestId('layer-detail').getAttribute('data-layer'), { timeout: 10_000 }).toBe('photo');

    await page.locator('#itab-artifacts').click();
    const cues = page.locator('[data-artifact="cues"]');
    await cues.getByRole('button', { name: 'Some cues', exact: true }).click();
    await expect.poll(() => cues.locator('pre').textContent(), { timeout: 15_000 }).toContain('"cues"');
    // one artifact open at a time
    expect(await page.getByTestId('artifact-preview').count()).toBe(1);
    expect(errors).toEqual([]);
    await page.close();
  }, 90_000);

  it('offers the island viewer on the scene and on the engine layer, the local one and the published one', async (ctx) => {
    if (!browser) ctx.skip(why ?? 'no browser');
    const page = await browser!.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(srv.url);
    const local = page.getByTestId('scene-viewers').getByTestId('viewer-island');
    // the scene and its island layer ride along, so the viewer's "save to scene" knows where the path goes
    await expect.poll(() => local.getAttribute('href'), { timeout: 15_000 }).toBe('/viewers/island/?scene=s01&layer=isle');
    expect(await page.getByTestId('scene-viewers').getByRole('link', { name: 'published' }).getAttribute('href')).toBe('https://comentor.github.io/masia-media-lab/island/');
    await page.getByTestId('layer-isle').getByRole('button', { name: /isle/ }).click();
    await expect.poll(() => page.getByTestId('layer-detail').getByTestId('viewer-island').getAttribute('href'), { timeout: 10_000 }).toBe('/viewers/island/?scene=s01&layer=isle');
    await page.close();
  }, 90_000);
});
