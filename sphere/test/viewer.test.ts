import { chromium, type Browser, type Page } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SOFTWARE_GL } from '@masia-media-lab/city/gl-flags';
import { filmParams } from '../src/params';
import { openSession } from '../src/session';
import { buildViewer } from '../src/viewer-build.mjs';
import { renderReady, whyNoBrowser } from './render-env';

/**
 * The viewer's exact-frame mode against the render: the same scene and second give the same PNG bytes. The viewer is built as
 * `build:viewer` builds it, served under a sub-path from memory, and opened on the same software GL as the render; the sliders
 * are moved first (so the rig has been posed by hand), then the scene is reset, exact-frame mode is chosen and a frame is typed.
 */
const ready = renderReady(await whyNoBrowser());
const ORIGIN = 'https://viewer.test';
const BASE = '/lab/sphere/';
const TYPES: Record<string, string> = { html: 'text/html', js: 'text/javascript', css: 'text/css', jpg: 'image/jpeg' };
const FRAME = 285;

describe.skipIf(!ready)('viewer: exact-frame mode draws the render bytes', () => {
  let browser: Browser;
  let page: Page;
  const errors: string[] = [];

  beforeAll(async () => {
    const files = await buildViewer({ write: false });
    browser = await chromium.launch({ args: SOFTWARE_GL });
    page = await browser.newPage({ viewport: { width: 1100, height: 760 }, deviceScaleFactor: 1 });
    page.on('pageerror', (e) => errors.push(e.message));
    await page.route('**/*', async (route) => {
      const url = new URL(route.request().url());
      const name = url.pathname.startsWith(BASE) ? url.pathname.slice(BASE.length) || 'index.html' : null;
      const body = name === null ? undefined : files.get(name);
      if (!body) return route.fulfill({ status: 404, body: 'not found' });
      return route.fulfill({ status: 200, body: Buffer.from(body), contentType: TYPES[name!.split('.').pop() ?? ''] ?? 'application/octet-stream' });
    });
    await page.goto(`${ORIGIN}${BASE}`);
    await page.locator('#boot').waitFor({ state: 'hidden' });
  });
  afterAll(async () => { await browser?.close(); });

  it('a typed frame of scene 4 in exact mode has the sha256 the render writes', async () => {
    await page.locator('#k-open').fill('0.7');
    await page.locator('#k-eject').fill('0.3');
    await page.locator('#skin').selectOption('skin-contrast');
    await page.locator('#reset').click();
    await page.locator('[data-mode="exact"]').click();
    await page.locator('#size').selectOption('640x360');
    await page.locator('#frame').fill(String(FRAME));
    await page.locator('#frame').press('Enter');
    await page.locator('#sha[data-ready="true"]').waitFor();
    const shown = await page.locator('#sha').textContent();

    const s = await openSession({ width: 640, height: 360, params: filmParams('s04') });
    const bake = await s.frame(FRAME / 30);
    await s.close();
    expect(shown).toBe(bake.sha);
    expect(errors).toEqual([]);
  });

  it('a slider moves the nest: the geometry hash changes', async () => {
    await page.locator('[data-mode="scene"]').click();
    const before = await page.locator('#h-hash').textContent();
    await page.locator('#k-open').fill('0.2');
    await page.waitForFunction((b) => document.getElementById('h-hash')?.textContent !== b, before);
    expect(await page.locator('#o-open').textContent()).toBe('0.20');
  });
});
