/**
 * The inspector in a real browser: the page served the way `pnpm dev` serves it (Vite middleware), a film file in a temp folder,
 * and one edit made by hand. The edit goes the way every page edit goes (preview, then the write with the preview's planHash)
 * and has to reach the film file.
 *
 * Needs a Chromium (the one Playwright installs, else the system Edge). Without one the test skips, unless MML_REQUIRE_RENDER is
 * set (CI sets it), which turns a missing browser into a failure.
 */
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { chromium, type Browser } from 'playwright-core';
import { createEditorServer, type EditorServer } from '../src/server';
import { PACKAGE_DIR } from '../src/config';
import { bench, type Bench } from './helpers';

const REQUIRE_RENDER = 'MML_REQUIRE_RENDER';

async function launch(): Promise<Browser | string> {
  const tried: string[] = [];
  for (const channel of [undefined, 'msedge', 'chrome']) {
    try {
      return await chromium.launch(channel ? { channel } : {});
    } catch (err) {
      tried.push(`${channel ?? 'playwright chromium'}: ${(err instanceof Error ? err.message : String(err)).split('\n')[0]}`);
    }
  }
  return tried.join('; ');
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
  b = await bench();
  const { createServer: createVite } = await import('vite');
  const vite = await createVite({ root: join(PACKAGE_DIR, 'app'), configFile: join(PACKAGE_DIR, 'vite.config.ts'), server: { middlewareMode: true }, appType: 'spa', logLevel: 'error' });
  closeVite = () => vite.close();
  srv = await createEditorServer({ store: b.store, agent: null, fallback: vite.middlewares });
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
    // the dev server's own socket (/@vite/client) can lose a race for its port to another Vite on the machine: that is not the app
    page.on('pageerror', (e) => {
      if (!e.stack?.includes('/@vite/client')) errors.push(e.message);
    });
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
    // the page took the model's path: a preview first, then the write with its planHash
    const log = await b.store.readLog(10);
    expect(log.filter((e) => e.tool === 'studio_layer_set').map((e) => e.mode)).toEqual(['preview', 'write']);
    // and the page shows what the file says now
    await expect.poll(() => layer.getByRole('button', { name: /stars-near/ }).textContent(), { timeout: 10_000 }).toContain('0.35');
    expect(errors).toEqual([]);
    await page.close();
  }, 90_000);
});
