/**
 * Masia in a real browser: the lore film as the editor opens it, on s05, where she is a layer of her own (`masia`, a window onto the
 * published cut through a disc around her seat) beside the cut parked on top. A click on her row in the stack opens her layer; a
 * click on her artifact opens the cut's clip and selects her, not the parked cut that draws the same file. No network: the cut is
 * answered by the test from the repository's own trailer clip, anything else from the media host refused.
 *
 * Needs a Chromium; see ./browser for when the test skips.
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Browser, Route } from 'playwright-core';
import type { FilmSpec } from '@masia-media-lab/spec';
import lore12 from '@masia-media-lab/spec/examples/lore-12.json';
import { PACKAGE_DIR } from '../src/config';
import { attachDevPage, lateMiddleware } from '../src/dev';
import { CUT_LAYER_ID, cutUrl, footageFilm, rungOfUrl } from '../src/footage';
import { createEditorServer, type EditorServer } from '../src/server';
import { REQUIRE_RENDER, launch } from './browser';
import { bench, syntheticCue, type Bench } from './helpers';

let browser: Browser | undefined;
let why: string | null = null;
let b: Bench;
let srv: EditorServer;
let closeVite: (() => Promise<void>) | undefined;
let clip: Buffer;

beforeAll(async () => {
  const got = await launch();
  if (typeof got === 'string') {
    why = `no browser starts here (${got})`;
    if (process.env[REQUIRE_RENDER]) throw new Error(`${REQUIRE_RENDER} is set, so the page test may not skip, but ${why}.`);
    return;
  }
  browser = got;
  clip = await readFile(join(PACKAGE_DIR, '..', 'examples', 'lore-film', 'media', 'trailer.mp4'));
  const stills = structuredClone(lore12) as FilmSpec;
  const made = footageFilm(stills, syntheticCue(stills));
  if (!made.ok) throw new Error(made.reason);
  b = await bench(made.spec);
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

/** Answers a request for the published cut from the trailer clip, byte ranges included, as the host does. */
function serveClip(route: Route): Promise<void> {
  const headers = { 'access-control-allow-origin': '*', 'accept-ranges': 'bytes', 'content-type': 'video/mp4' };
  const range = /^bytes=(\d+)-(\d*)$/.exec(route.request().headers()['range'] ?? '');
  if (!range) return route.fulfill({ status: 200, headers, body: clip });
  const start = Number(range[1]);
  const end = range[2] ? Math.min(Number(range[2]), clip.length - 1) : clip.length - 1;
  return route.fulfill({ status: 206, headers: { ...headers, 'content-range': `bytes ${start}-${end}/${clip.length}` }, body: clip.subarray(start, end + 1) });
}

describe('Masia in the editor', () => {
  it('opens her layer from the stack, and her artifact opens the cut and selects her rather than the parked cut', async (ctx) => {
    if (!browser) ctx.skip(why ?? 'no browser');
    // the film file's own facts the page is checked against
    const s05 = (JSON.parse(await readFile(b.store.path, 'utf8')) as FilmSpec).scenes.find((s) => s.id === 's05')!;
    const masia = s05.layers.find((l) => l.id === 'masia')!;
    expect(masia.src).toBe(cutUrl());
    expect(masia.mask?.circle).toBeDefined();
    expect(s05.artifacts?.find((a) => a.id === 'pub.cut')?.src).toBe(cutUrl());

    const page = await browser!.newPage({ viewport: { width: 1440, height: 900 } });
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.route(/^https:\/\/media\.masia\.to\//, (route) => (rungOfUrl(route.request().url()) !== null ? serveClip(route) : route.abort()));
    await page.goto(srv.url);
    // the first page of a run waits on the dev server's dependency build, longer on a busy runner
    await page.locator('[role=option][title^="s05 "]').click({ timeout: 90_000 });
    await page.locator('#itab-layers').click();
    const detail = page.getByTestId('layer-detail');

    // another layer first, so each click below is seen to move the selection
    await page.getByTestId('layer-world').locator('button.lyr').click();
    await expect.poll(() => detail.getAttribute('data-layer'), { timeout: 15_000 }).toBe('world');

    // her row in the stack: drawn (not parked), and a click opens her layer
    const row = page.getByTestId('layer-masia');
    expect((await row.getAttribute('class')) ?? '').not.toContain('parked');
    expect(await page.getByTestId(`layer-${CUT_LAYER_ID}`).getAttribute('class')).toContain('parked');
    await row.locator('button.lyr').click();
    await expect.poll(() => detail.getAttribute('data-layer'), { timeout: 10_000 }).toBe('masia');
    expect(await detail.locator('.sec-h .meta').innerText()).toBe(`Video · ${cutUrl().split('/').pop()}`);
    expect(await row.locator('button.lyr').getAttribute('aria-current')).toBe('true');

    // back to another layer, then her artifact: it opens the cut's clip, which loads, and selects her on the timeline
    await page.getByTestId('layer-world').locator('button.lyr').click();
    await expect.poll(() => detail.getAttribute('data-layer'), { timeout: 10_000 }).toBe('world');
    await page.locator('#itab-artifacts').click();
    const art = page.locator('[data-artifact="pub.cut"]');
    await art.getByRole('button', { name: 'Masia: the published cut', exact: true }).click();
    const preview = art.getByTestId('artifact-preview');
    const video = preview.locator('video');
    await expect.poll(() => video.getAttribute('src'), { timeout: 15_000 }).toBe(cutUrl());
    await expect.poll(() => video.evaluate((v) => (v as HTMLVideoElement).readyState), { timeout: 30_000 }).toBeGreaterThanOrEqual(1);
    await expect.poll(() => page.locator('.lh.sel .nm').textContent(), { timeout: 10_000 }).toBe('masia');
    expect(await page.locator('#itab-artifacts').getAttribute('aria-selected')).toBe('true');
    // both layers that draw the file are offered, hers first: the parked cut after her
    expect(await preview.locator('.acts button').allInnerTexts()).toEqual(['Layer masia', `Layer ${CUT_LAYER_ID}`]);
    expect(await page.getByTestId('artifact-preview').count()).toBe(1);

    // her layer button goes to her layer
    await preview.getByRole('button', { name: 'Layer masia' }).click();
    await expect.poll(() => detail.getAttribute('data-layer'), { timeout: 10_000 }).toBe('masia');
    expect(await page.locator('#itab-layers').getAttribute('aria-selected')).toBe('true');
    expect(errors).toEqual([]);
    await page.close();
  }, 180_000);
});
