/**
 * The inspector in a real browser: the page served the way `pnpm dev` serves it (Vite middleware), a film file in a temp folder,
 * and one edit made by hand. The edit goes the way every page edit goes (preview, then the write with the preview's planHash)
 * and has to reach the film file.
 *
 * Needs a Chromium (the one Playwright installs, else the system Edge). Without one the test skips, unless MML_REQUIRE_RENDER is
 * set (CI sets it), which turns a missing browser into a failure.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Browser } from 'playwright-core';
import { createEditorServer, type EditorServer } from '../src/server';
import { attachDevPage, lateMiddleware } from '../src/dev';
import { REQUIRE_RENDER, launch } from './browser';
import { bench, type Bench } from './helpers';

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
  b = await bench();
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

describe('the inspector in a browser', () => {
  it('changed a layer\'s opacity in the inspector -> film.json changed', async (ctx) => {
    if (!browser) ctx.skip(why ?? 'no browser');
    const page = await browser!.newPage({ viewport: { width: 1440, height: 900 } });
    const errors: string[] = [];
    // the dev server's own socket is on the editor's port (src/dev.ts), so the page has no error of its own to forgive
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(srv.url);
    const layer = page.getByTestId('layer-stars-near');
    await layer.getByRole('button', { name: /stars-near/ }).click();
    // the stack row selects the layer; its fields are in the detail section under the stack
    const detail = page.getByTestId('layer-detail');
    await expect.poll(() => detail.getAttribute('data-layer'), { timeout: 15_000 }).toBe('stars-near');
    const opacity = detail.getByLabel('opacity', { exact: true });
    await expect.poll(() => opacity.inputValue(), { timeout: 15_000 }).toBe('1');
    await opacity.fill('0.35');
    await opacity.press('Enter');

    const layerOf = async () => (await b.spec()).scenes[0]!.layers.find((l) => l.id === 'stars-near')!;
    await expect.poll(async () => (await layerOf()).opacity, { timeout: 15_000 }).toBe(0.35);
    expect(await b.version()).toBe(1);
    // the page took the model's path: a preview first, then the write with its planHash (its log line is appended after the film
    // file is written, so it is waited for as the file was)
    await expect
      .poll(async () => (await b.store.readLog(10)).filter((e) => e.tool === 'studio_layer_set').map((e) => e.mode), { timeout: 15_000 })
      .toEqual(['preview', 'write']);
    // and the page shows what the file says now
    await expect.poll(() => layer.getByRole('button', { name: /stars-near/ }).textContent(), { timeout: 10_000 }).toContain('0.35');
    expect(errors).toEqual([]);
    await page.close();
  }, 90_000);

  it('parks a layer from its detail and turns it back on: the stack and the timeline say it is parked', async (ctx) => {
    if (!browser) ctx.skip(why ?? 'no browser');
    const page = await browser!.newPage({ viewport: { width: 1440, height: 900 } });
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(srv.url);
    const row = page.getByTestId('layer-stars-far');
    await row.getByRole('button', { name: /stars-far/ }).click();
    const detail = page.getByTestId('layer-detail');
    await expect.poll(() => detail.getAttribute('data-layer'), { timeout: 15_000 }).toBe('stars-far');
    const layerOf = async () => (await b.spec()).scenes[0]!.layers.find((l) => l.id === 'stars-far')!;
    await detail.getByRole('button', { name: 'Park', exact: true }).click();
    await expect.poll(async () => (await layerOf()).parked, { timeout: 15_000 }).toBe(true);
    await expect.poll(() => row.getAttribute('class'), { timeout: 10_000 }).toContain('parked');
    await expect.poll(() => page.locator('.barx.parked').count(), { timeout: 10_000 }).toBe(1);
    await detail.getByRole('button', { name: 'Turn on', exact: true }).click();
    await expect.poll(async () => 'parked' in (await layerOf()), { timeout: 15_000 }).toBe(false);
    await expect.poll(() => page.locator('.barx.parked').count(), { timeout: 10_000 }).toBe(0);
    expect(errors).toEqual([]);
    await page.close();
  }, 90_000);
});
