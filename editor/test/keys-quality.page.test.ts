/**
 * The Keys panel and the preview's picture quality in a real browser, with no network: the published cut's rungs are answered
 * by the test from the repository's own trailer clip (or refused, to see the fallbacks), and the keys are made up at each run.
 *
 * Needs a Chromium; see ./browser for when the test skips.
 */
import { randomInt } from 'node:crypto';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Browser, Page, Route } from 'playwright-core';
import type { FilmSpec } from '@masia-media-lab/spec';
import lore12 from '@masia-media-lab/spec/examples/lore-12.json';
import { PACKAGE_DIR } from '../src/config';
import { attachDevPage, lateMiddleware } from '../src/dev';
import { RUNG_INFO, footageFilm, pictureRung, rungOfUrl, type FootageRung } from '../src/footage';
import type { PromptRunner } from '../src/llm/runner';
import { createEditorServer, type EditorServer } from '../src/server';
import { REQUIRE_RENDER, launch } from './browser';
import { bench, syntheticCue, type Bench } from './helpers';

const KEY = `recorded-anthropic-key-${randomInt(1000, 10000)}`;

let browser: Browser | undefined;
let why: string | null = null;
let b: Bench;
let srv: EditorServer;
let dir: string;
let keysFile: string;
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
  dir = await mkdtemp(join(tmpdir(), 'mml-editor-keys-page-'));
  keysFile = join(dir, 'masia-media-lab', 'keys.json');
  const late = lateMiddleware();
  const runner: PromptRunner = { mode: 'api', label: 'model-x', run: async () => undefined };
  srv = await createEditorServer({
    store: b.store,
    agent: null,
    keys: { file: keysFile, env: {} },
    pickRunner: (key) => (key ? { runner } : { runner: null }),
    fallback: late.handle,
  });
  const page = await attachDevPage(srv.server, { logLevel: 'error' });
  closeVite = () => page.close();
  late.set(page.middlewares);
}, 60_000);

afterAll(async () => {
  await browser?.close();
  await srv?.close();
  await closeVite?.();
  await b?.cleanup();
  if (dir) await rm(dir, { recursive: true, force: true });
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

interface Seen {
  rung: FootageRung | null;
  type: string;
}

/** A page on a Retina-class laptop screen and a fast network; every request to the media host is recorded and answered by `answer`. */
async function open(answer: (rung: FootageRung | null) => 'serve' | 'refuse'): Promise<{ page: Page; seen: Seen[] }> {
  const page = await browser!.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
  await page.addInitScript(() => Object.defineProperty(navigator, 'connection', { value: { downlink: 10, effectiveType: '4g', saveData: false }, configurable: true }));
  const seen: Seen[] = [];
  await page.route(/^https:\/\/media\.masia\.to\//, (route) => {
    const rung = rungOfUrl(route.request().url());
    seen.push({ rung, type: route.request().resourceType() });
    return rung !== null && answer(rung) === 'serve' ? serveClip(route) : route.abort();
  });
  await page.goto(srv.url);
  return { page, seen };
}

const hud = (page: Page): Promise<string> => page.getByTestId('stage-size').innerText();
const pictures = (seen: Seen[]): Array<FootageRung | null> => seen.filter((s) => s.rung !== null && s.type !== 'media').map((s) => s.rung);

describe('the picture quality', () => {
  it('draws the rung the screen takes, and falls back to 540p, then to the stills, when a rung cannot be opened', async (ctx) => {
    if (!browser) ctx.skip(why ?? 'no browser');
    let refuse = new Set<FootageRung>();
    const { page, seen } = await open((rung) => (rung !== null && !refuse.has(rung) ? 'serve' : 'refuse'));
    const stage = page.getByTestId('stage');
    await stage.waitFor();
    const cssHeight = await stage.evaluate((el) => el.clientHeight);
    const auto = pictureRung({ pixelHeight: cssHeight * 2, downlinkMbps: 10, effectiveType: '4g' });
    expect(auto, 'a 1440 × 900 screen at DPR 2 needs more than 540 pixels').not.toBe('540p');

    // auto: the first picture asked for is that rung, the canvas is as tall, and nothing smaller is fetched for the picture
    await page.waitForFunction((want) => document.querySelector('[data-testid=stage-size]')?.textContent?.includes(`footage ${want}`), auto, { timeout: 30_000 });
    expect(pictures(seen)[0]).toBe(auto);
    expect(pictures(seen)).not.toContain('540p');
    expect(await page.locator('canvas.film').evaluate((c) => (c as HTMLCanvasElement).height)).toBe(RUNG_INFO[auto].height);
    expect(await page.getByTestId('quality').locator('option:checked').innerText()).toBe(`Auto · ${auto}`);

    // 1080p by hand, refused by the host: 540p is drawn and the stage says so
    refuse = new Set(['1080p']);
    const mark = seen.length;
    await page.getByTestId('quality').selectOption('1080p');
    await page.locator('.stage-note', { hasText: 'The 1080p picture could not be opened: the 540p one is shown.' }).waitFor({ timeout: 30_000 });
    expect(await hud(page)).toContain('footage 540p');
    expect(pictures(seen.slice(mark))).toContain('1080p');
    expect(pictures(seen.slice(mark))).toContain('540p');

    // 540p by hand: the canvas is 540 tall, and the setting is the page's own, kept for the next visit
    await page.getByTestId('quality').selectOption('540p');
    await page.waitForFunction(() => (document.querySelector('canvas.film') as HTMLCanvasElement | null)?.height === 540, undefined, { timeout: 30_000 });
    expect(await page.evaluate(() => localStorage.getItem('mml-editor-quality'))).toBe('540p');
    expect(JSON.parse(await readFile(b.store.path, 'utf8')).scenes[0].layers[0].src).toMatch(/\.540p\.mp4$/);

    // the host refuses every rung: the stills on the scenes' shelves are drawn
    refuse = new Set(['540p', '720p', '1080p']);
    await page.getByTestId('quality').selectOption('720p');
    await page.locator('.stage-note', { hasText: 'the stills are shown' }).waitFor({ timeout: 30_000 });

    await page.close();
  }, 120_000);
});

describe('the Keys panel', () => {
  it('saves a key that only comes back masked, turns the prompt box on without a restart, and deletes it', async (ctx) => {
    if (!browser) ctx.skip(why ?? 'no browser');
    const { page } = await open(() => 'refuse');
    const mode = page.getByTestId('prompt-mode');
    await page.waitForFunction(() => document.querySelector('[data-testid=prompt-mode]')?.textContent === 'No model connected', undefined, { timeout: 30_000 });

    // the dock's own way in when the box is off
    await page.getByTestId('prompt-keys').click();
    const dialog = page.locator('dialog.provider-keys');
    await dialog.waitFor();
    await page.getByTestId('key-anthropic-state').filter({ hasText: 'not set' }).waitFor();
    expect(await dialog.locator('.pk-row').count()).toBe(4);
    expect(await dialog.locator('.pk-about code').innerText()).toContain('keys.json');

    await page.getByLabel('Anthropic key').fill(KEY);
    await page.getByTestId('key-anthropic').getByRole('button', { name: 'Save' }).click();
    await page.getByTestId('key-anthropic-state').filter({ hasText: `saved ••••${KEY.slice(-4)}` }).waitFor();
    expect(await page.getByLabel('Anthropic key').inputValue()).toBe('');
    expect(await page.content()).not.toContain(KEY);
    expect(JSON.parse(await readFile(keysFile, 'utf8')).keys).toEqual({ ANTHROPIC_API_KEY: KEY });
    await page.waitForFunction(() => /^Answers: model-x/.test(document.querySelector('[data-testid=prompt-mode]')?.textContent ?? ''), undefined, { timeout: 10_000 });

    // Escape closes the dialog only; the ⋯ menu opens it again
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
    await page.getByRole('button', { name: 'More' }).click();
    await page.getByRole('menuitem', { name: 'Keys…' }).click();
    await dialog.waitFor();
    await page.getByTestId('key-anthropic').getByRole('button', { name: 'Delete' }).click();
    await page.getByTestId('key-anthropic-state').filter({ hasText: 'not set' }).waitFor();
    await expect(stat(keysFile)).rejects.toThrow();
    await page.waitForFunction(() => document.querySelector('[data-testid=prompt-mode]')?.textContent === 'No model connected', undefined, { timeout: 10_000 });
    expect(await mode.innerText()).toBe('No model connected');
    await page.close();
  }, 90_000);
});
