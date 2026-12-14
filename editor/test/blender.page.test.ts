/**
 * A layer's own viewer in a real browser. A layer whose viewer is a Blender scene gets a panel that renders the frame at the
 * playhead (here by a renderer of the test's own, so no Docker) and shows the picture and the time it took, or what is missing and
 * the command to run. A layer whose viewer is a page of its own opens it in a new tab, with no hold on the editor's window, and the
 * page runs sandboxed, in an origin of its own. Needs a Chromium; skips without one unless MML_REQUIRE_RENDER is set.
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Browser } from 'playwright-core';
import { createEditorServer, type EditorServer } from '../src/server';
import { attachDevPage, lateMiddleware } from '../src/dev';
import { REQUIRE_RENDER, launch } from './browser';
import { bench, type Bench } from './helpers';
import { fakeRenderer, withViewers } from './viewer-film';

let browser: Browser | undefined;
let why: string | null = null;
let b: Bench;
let srv: EditorServer;
let closeVite: (() => Promise<void>) | undefined;
const fake = fakeRenderer();

beforeAll(async () => {
  const got = await launch();
  if (typeof got === 'string') {
    why = `no browser starts here (${got})`;
    if (process.env[REQUIRE_RENDER]) throw new Error(`${REQUIRE_RENDER} is set, so the page test may not skip, but ${why}.`);
    return;
  }
  browser = got;
  b = await bench(withViewers());
  await mkdir(join(b.dir, 'viewers', 'web'), { recursive: true });
  await writeFile(join(b.dir, 'viewers', 'web', 'index.html'), '<!doctype html><title>web</title><p id="here">the layer\'s own page</p>');
  const late = lateMiddleware();
  srv = await createEditorServer({ store: b.store, agent: null, sceneRenderer: null, blenderRenderer: fake, fallback: late.handle });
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

describe("a layer's own viewer in a browser", () => {
  it('renders the frame at the playhead in Blender and shows it with its time, or what is missing and what to run', async (ctx) => {
    if (!browser) ctx.skip(why ?? 'no browser');
    const page = await browser!.newPage({ viewport: { width: 1440, height: 900 } });
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(srv.url);
    // the first page of a run waits on the dev server's dependency build, longer on a busy runner
    await page.locator('#itab-layers').click({ timeout: 90_000 });
    await page.getByTestId('layer-isle').locator('button.lyr').click();
    const panel = page.getByTestId('layer-detail').getByTestId('blender-panel');
    await expect.poll(() => panel.locator('.meta').innerText(), { timeout: 15_000 }).toBe('island · view-isle · at 0 s of the layer');
    // the island viewer explores the Blender scene island: its World page, told which layer a saved path is for
    expect(await panel.getByTestId('explore-world').getAttribute('href')).toBe('/viewers/island/world.html?scene=s01&layer=isle');
    // the playhead three seconds into s01: two seconds into the layer, which starts at 1 s
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    for (let k = 0; k < 3; k += 1) await page.keyboard.press('Shift+ArrowRight');
    await expect.poll(() => panel.locator('.meta').innerText(), { timeout: 10_000 }).toBe('island · view-isle · at 2 s of the layer');

    await panel.getByRole('button', { name: 'Render frame in Blender' }).click();
    const said = panel.getByTestId('blender-said');
    await expect.poll(() => said.innerText(), { timeout: 15_000 }).toBe('frame 60 (2 s of the path), 960x540, 8 samples: 1.5 s');
    const img = panel.getByTestId('blender-image');
    expect(await img.getAttribute('src')).toMatch(/^data:image\/png;base64,/);
    await expect.poll(() => img.evaluate((el) => (el as HTMLImageElement).naturalWidth), { timeout: 10_000 }).toBe(1);
    expect(fake.calls.map((c) => ({ scene: c.scene, atS: c.atS, width: c.width, samples: c.samples, frames: c.path?.frames.length }))).toEqual([
      { scene: 'island', atS: 2, width: 960, samples: 8, frames: 121 },
    ]);

    // Docker stopped: the panel says so and what to run, and nothing is rendered
    fake.ready = { ok: false, reason: 'Docker is installed but not running.', run: 'start Docker, then build the image once: corepack pnpm --filter @masia-media-lab/blender render -- --only 0' };
    await panel.getByRole('button', { name: 'Render frame in Blender' }).click();
    await expect.poll(() => said.innerText(), { timeout: 15_000 }).toBe(`${fake.ready.reason} Run: ${fake.ready.run}`);
    expect(await said.getAttribute('role')).toBe('alert');
    expect(await img.count()).toBe(0);
    expect(fake.calls).toHaveLength(1);
    expect(errors).toEqual([]);
    await page.close();
  }, 150_000);

  it("opens a layer's own page in a new tab, with no hold on the editor and in an origin of its own", async (ctx) => {
    if (!browser) ctx.skip(why ?? 'no browser');
    const page = await browser!.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(srv.url);
    await page.locator('#itab-layers').click({ timeout: 90_000 });
    await page.getByTestId('layer-web').locator('button.lyr').click();
    const link = page.getByTestId('layer-detail').getByTestId('layer-viewer');
    await expect.poll(() => link.getAttribute('href'), { timeout: 15_000 }).toBe('/layer-viewers/s01/web/');
    expect(await link.getAttribute('target')).toBe('_blank');
    expect(await link.getAttribute('rel')).toBe('noopener noreferrer');
    // no frame of the editor shows a layer's page
    expect(await page.locator('iframe').count()).toBe(0);
    const [tab] = await Promise.all([page.context().waitForEvent('page'), link.click()]);
    await tab.waitForLoadState();
    expect(await tab.locator('#here').innerText()).toBe("the layer's own page");
    expect(await tab.evaluate(() => window.opener)).toBeNull();
    // sandboxed: an opaque origin, so it can call none of the editor's endpoints as the editor's page
    expect(await tab.evaluate(() => self.origin)).toBe('null');
    const status = await tab.evaluate(async () => (await fetch('/api/state').catch(() => null))?.status ?? 'refused');
    expect(status === 'refused' || status === 403).toBe(true);
    await tab.close();
    await page.close();
  }, 120_000);

  it('links an island layer with no viewer of its own to the World explorer, beside its engine viewer', async (ctx) => {
    if (!browser) ctx.skip(why ?? 'no browser');
    const cleared = (await (await fetch(`${srv.url}/api/tool`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'studio_viewer_clear', args: { scene: 's01', layer: 'isle' } }) })).json()) as { result: { success: boolean; message: string } };
    expect(cleared.result.success, cleared.result.message).toBe(true);
    const page = await browser!.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(srv.url);
    await page.locator('#itab-layers').click({ timeout: 90_000 });
    await page.getByTestId('layer-isle').locator('button.lyr').click();
    const detail = page.getByTestId('layer-detail');
    const link = detail.locator('.viewer-row').getByTestId('explore-world');
    await expect.poll(() => link.getAttribute('href'), { timeout: 15_000 }).toBe('/viewers/island/world.html?scene=s01&layer=isle');
    expect(await link.getAttribute('target')).toBe('_blank');
    expect(await detail.getByTestId('blender-panel').count()).toBe(0);
    await page.close();
  }, 120_000);
});
