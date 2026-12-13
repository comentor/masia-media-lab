import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, type Browser, type Page } from 'playwright';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { SOFTWARE_GL } from '../../city/src/gl-flags.mjs';
import { renderReady, whyNoBrowser } from '../../city/test/render-env';
import { buildSite } from '../build.mjs';
import { BASE, serveSite, type SiteServer } from '../serve.mjs';

/**
 * The site as GitHub Pages will serve it: built the way `pnpm site` builds it, served under /masia-media-lab/ by a server
 * that answers like Pages, and opened in a fresh Chromium on software GL. The test opens the index, then each viewer from
 * its card. It fails on any request outside the prefix, any 404, and any console error or uncaught exception, on every
 * page. The one other host a page may use is the island viewer's film model (island/README.md), and only after a click
 * on "Film island", which this test never makes: a request to that host fails the test too. Needs a Chromium (no GPU,
 * no network); it skips without one, unless MML_REQUIRE_RENDER is set (CI sets it), as the city's viewer test does.
 */
const ready = renderReady(await whyNoBrowser());

const REPO = 'https://github.com/comentor/masia-media-lab';
const MEDIA_HOST = 'media.masia.to';

describe.skipIf(!ready)('site: the index and both viewers under one prefix', () => {
  let out: string;
  let site: SiteServer;
  let browser: Browser;
  let page: Page;
  const outside: string[] = [];
  const media: string[] = [];
  const failed: string[] = [];
  const errors: string[] = [];

  beforeAll(async () => {
    out = mkdtempSync(join(tmpdir(), 'mml-site-'));
    buildSite(out, { quiet: true });
    site = await serveSite({ dir: out });
    browser = await chromium.launch({ args: SOFTWARE_GL });
    const context = await browser.newContext({ viewport: { width: 1200, height: 800 }, deviceScaleFactor: 1 });
    // Every request the pages make passes here: inside the prefix it goes on to the server, anything else is recorded and
    // refused, so nothing is fetched from the network.
    await context.route('**/*', (route) => {
      const url = new URL(route.request().url());
      if (url.origin === site.origin && url.pathname.startsWith(BASE)) return route.continue();
      (url.hostname === MEDIA_HOST ? media : outside).push(url.href);
      return route.abort('blockedbyclient');
    });
    context.on('response', (r) => { if (r.status() >= 400) failed.push(`${r.status()} ${r.url()}`); });
    page = await context.newPage();
    page.on('console', (m) => { if (m.type() === 'error') errors.push(`${page.url()}: ${m.text()}`); });
    page.on('pageerror', (e) => errors.push(`${page.url()}: ${e.message}`));
  }, 300_000);

  // each test answers for the pages it opens
  beforeEach(() => {
    for (const list of [outside, media, failed, errors, site.log]) list.length = 0;
  });

  afterAll(async () => {
    await browser?.close();
    await site?.close();
    if (out) rmSync(out, { recursive: true, force: true });
  });

  /** Nothing outside the prefix, nothing from the media host, no 404 (as the browser and as the server saw it), no errors. */
  const expectClean = (): void => {
    expect(outside).toEqual([]);
    expect(media).toEqual([]);
    expect(failed).toEqual([]);
    expect(site.log.filter((r) => r.status >= 400 || !r.path.startsWith(BASE))).toEqual([]);
    expect(errors).toEqual([]);
  };

  /** Every link on the page stays on the site or goes to the repository on GitHub. */
  const expectLinksHome = async (): Promise<void> => {
    const hrefs = await page.locator('a[href]').evaluateAll((as) => as.map((a) => (a as HTMLAnchorElement).href));
    expect(hrefs.length).toBeGreaterThan(0);
    for (const href of hrefs) expect(href.startsWith(site.url) || href === REPO || href.startsWith(`${REPO}/`), href).toBe(true);
  };

  /** The text of the index card whose viewer link is `href`. */
  const cardText = (href: string): Promise<string> =>
    page.locator('.card', { has: page.locator(`a.open[href="${href}"]`) }).innerText();

  it('the index loads with both pictures and a link to each viewer', async () => {
    await page.goto(site.url);
    const pictures = await page.locator('.card img').evaluateAll((imgs) =>
      imgs.map((i) => ({ src: (i as HTMLImageElement).currentSrc, width: (i as HTMLImageElement).naturalWidth })));
    expect(pictures).toEqual([{ src: `${site.url}media/city.jpg`, width: 1200 }, { src: `${site.url}media/island.jpg`, width: 1200 }]);
    const opens = await page.locator('a.open').evaluateAll((as) => as.map((a) => (a as HTMLAnchorElement).href));
    expect(opens).toEqual([`${site.url}city/`, `${site.url}island/`]);
    expect(await page.locator(`a[href="${REPO}"]`).count()).toBe(1);
    await expectLinksHome();
    expectClean();
  }, 60_000);

  it('the city viewer opens from its card and draws the city the card describes', async () => {
    const card = await cardText('./city/');
    await page.click('a.open[href="./city/"]');
    await page.locator('#app[data-ready]').waitFor({ timeout: 240_000 });
    expect(page.url()).toBe(`${site.url}city/`);
    const triangles = await page.locator('#h-tris').innerText();
    expect(card).toContain(`${triangles} triangles`);
    await expectLinksHome();
    expectClean();
  }, 300_000);

  it('the island viewer opens from its card, builds in a web worker and shows the p99 the card quotes', async () => {
    await page.goBack();
    const card = await cardText('./island/');
    await page.click('a.open[href="./island/"]');
    await page.locator('body[data-state="ready"]').waitFor({ timeout: 240_000 });
    expect(page.url()).toBe(`${site.url}island/`);
    expect(site.log).toContainEqual({ path: `${BASE}island/worker.js`, status: 200 });

    const p99 = async (): Promise<string> => /p99 ([\d.]+)/.exec(await page.locator('#readout').innerText())?.[1] ?? '';
    const before = await p99();
    await page.click('[data-variant="weld"]');
    await expect.poll(p99).not.toBe(before);
    const weld = await p99();
    await page.click('[data-variant="crossfade"]');
    await expect.poll(p99).not.toBe(weld);
    expect(card).toContain(`p99 ${before} degrees per 100 m for a hard paste, ${await p99()} for a crossfade and ${weld} for the weld`);
    const triangles = /([\d,]+) triangles/.exec(await page.locator('#hud-foot').innerText())?.[1];
    expect(triangles).toBeDefined();
    expect(card).toContain(`${triangles} triangles`);

    // the flight the card describes: a click on Flight and on the seam beat puts the camera at the route's seam frame
    await page.click('[data-view="flight"]');
    await page.click('[data-beat="seam"]');
    const frames = /of (\d+)/.exec(await page.locator('#flight-clock').innerText())?.[1];
    expect(card).toContain(`${frames} frames of flight`);
    expect(await page.evaluate(() => document.body.dataset.flightFrame)).toBe('346');
    await expectLinksHome();
    expectClean();
  }, 300_000);
});
