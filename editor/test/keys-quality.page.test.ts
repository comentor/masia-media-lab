/**
 * The Keys panel and the preview's picture quality in a real browser, with no network: the published cut's rungs and the scenes'
 * own clips are answered by the test from the repository's own trailer clip (a rung may be refused, to see the fallbacks), the
 * film is the lore film as the editor opens it (the scenes' published layers, the cut parked on top), and the keys are made up
 * at each run.
 *
 * Needs a Chromium; see ./browser for when the test skips.
 */
import { randomInt } from 'node:crypto';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Browser, Page, Route } from 'playwright-core';
import type { FilmSpec } from '@masia-media-lab/spec';
import lore12 from '@masia-media-lab/spec/examples/lore-12.json';
import { PACKAGE_DIR } from '../src/config';
import { attachDevPage, lateMiddleware } from '../src/dev';
import { CUT_LAYER_ID, RUNG_INFO, footageFilm, pictureRung, rungOfUrl, type FootageRung } from '../src/footage';
import type { PromptRunner } from '../src/llm/runner';
import { createEditorServer, type EditorServer } from '../src/server';
import { REQUIRE_RENDER, launch } from './browser';
import { bench, syntheticCue, type Bench } from './helpers';
import { keysTestRoot } from '../../keys/test/where.ts';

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
  dir = await mkdtemp(join(keysTestRoot(), 'mml-editor-keys-page-'));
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

/** A scene's own published clip (`.../scene/<sha256>.mp4`): one file, no rungs. */
const SCENE_CLIP = /\/landing-video\/story\/scene\/[0-9a-f]{64}\.mp4$/;

/**
 * A page on a 14-inch Retina laptop's default screen (1512 × 982 at DPR 2) and a fast network; every request to the media host is
 * recorded, the cut's rungs are answered by `answer`, the scenes' own clips from the trailer clip, and anything else (their
 * pictures, the sound) refused.
 */
async function open(answer: (rung: FootageRung | null) => 'serve' | 'refuse'): Promise<{ page: Page; seen: Seen[] }> {
  const page = await browser!.newPage({ viewport: { width: 1512, height: 982 }, deviceScaleFactor: 2 });
  await page.addInitScript(() => Object.defineProperty(navigator, 'connection', { value: { downlink: 10, effectiveType: '4g', saveData: false }, configurable: true }));
  const seen: Seen[] = [];
  await page.route(/^https:\/\/media\.masia\.to\//, (route) => {
    const url = route.request().url();
    const rung = rungOfUrl(url);
    seen.push({ rung, type: route.request().resourceType() });
    if (rung === null) return SCENE_CLIP.test(url) ? serveClip(route) : route.abort();
    return answer(rung) === 'serve' ? serveClip(route) : route.abort();
  });
  await page.goto(srv.url);
  return { page, seen };
}

const hud = (page: Page): Promise<string> => page.getByTestId('stage-size').innerText();
const pictures = (seen: Seen[]): Array<FootageRung | null> => seen.filter((s) => s.rung !== null && s.type !== 'media').map((s) => s.rung);
const canvasHeight = (page: Page): Promise<number> => page.locator('canvas.film').evaluate((c) => (c as HTMLCanvasElement).height);
/** The cut layer of the first scene as the film file has it now. */
const cutInFile = async (): Promise<{ src: string; parked?: boolean }> => JSON.parse(await readFile(b.store.path, 'utf8')).scenes[0].layers.find((l: { id: string }) => l.id === CUT_LAYER_ID);

/** Selects the first scene's cut in the stack and presses its Park / Turn on button; waits for the film file to say so. */
async function toggleCut(page: Page, to: 'Park' | 'Turn on'): Promise<void> {
  await page.getByTestId(`layer-${CUT_LAYER_ID}`).locator('button.lyr').click();
  const detail = page.getByTestId('layer-detail');
  await expect.poll(() => detail.getAttribute('data-layer'), { timeout: 15_000 }).toBe(CUT_LAYER_ID);
  await detail.getByRole('button', { name: to, exact: true }).click();
  await expect.poll(async () => (await cutInFile()).parked === true, { timeout: 15_000 }).toBe(to === 'Park');
}

describe('the picture quality', () => {
  it('has nothing to pick while the scenes draw their own published clips, and picks the rung of the cut once it is turned on', async (ctx) => {
    if (!browser) ctx.skip(why ?? 'no browser');
    let refuse = new Set<FootageRung>();
    const { page, seen } = await open((rung) => (rung !== null && !refuse.has(rung) ? 'serve' : 'refuse'));
    const stage = page.getByTestId('stage');
    await stage.waitFor();
    const quality = page.getByTestId('quality');
    // the film plays by itself once its first picture is up, and the HUD names the cut's rung only while a scene that draws the
    // cut is under the playhead: stopped at the start, the playhead stays in the first scene (the one whose cut is turned on
    // below) however long a slow machine takes. Without this, a run that took more than the first scene's 11 s read the HUD in
    // the second scene, whose cut is parked.
    await page.getByRole('button', { name: 'Go to start' }).click();
    const stopped = async (): Promise<void> => {
      expect(await page.getByRole('button', { name: 'Play', exact: true }).count(), 'the film is not playing').toBe(1);
      expect(await page.locator('.transport .clock').innerText()).toMatch(/^film 00:00\.00 /);
    };

    // as the editor opens the lore film: each scene draws its own published layers, the cut parked on top of each. The scenes'
    // clips are one file each, so the control says so and offers no rung; the parked cut is not streamed at a bigger one
    expect((await cutInFile()).parked).toBe(true);
    await quality.waitFor();
    expect(await quality.isDisabled()).toBe(true);
    expect(await quality.locator('option').allInnerTexts()).toEqual(['As published']);
    const cssHeight = await stage.evaluate((el) => el.clientHeight);
    const screen = pictureRung({ pixelHeight: cssHeight * 2 });
    // the canvas is as tall as the picture on the screen; the player opens the parked cut at the rung the film names, and no other
    await expect.poll(() => canvasHeight(page), { timeout: 30_000 }).toBe(RUNG_INFO[screen].height);
    await expect.poll(() => pictures(seen).includes('540p'), { timeout: 30_000 }).toBe(true);
    await expect.poll(() => stage.getAttribute('aria-busy'), { timeout: 30_000 }).toBe('false');
    await stopped();
    expect(await hud(page)).not.toContain('footage');
    expect(pictures(seen).filter((r) => r !== '540p')).toEqual([]);

    // Turn on the cut of the first scene: the setting now picks its rung, auto first
    const auto = pictureRung({ pixelHeight: cssHeight * 2, downlinkMbps: 10, effectiveType: '4g' });
    // (720p: more than the smallest, and not the 1080p picked by hand below; the stage is laid out by the page, so this is checked)
    expect(auto, `a 1512 × 982 screen at DPR 2 takes the middle rung (the stage is ${cssHeight} px tall)`).toBe('720p');
    let mark = seen.length;
    await toggleCut(page, 'Turn on');
    await expect.poll(() => quality.isDisabled(), { timeout: 15_000 }).toBe(false);
    // auto: the picture asked for is that rung, the canvas is as tall, and nothing smaller is fetched for the picture
    await page.waitForFunction((want) => document.querySelector('[data-testid=stage-size]')?.textContent?.includes(`footage ${want}`), auto, { timeout: 30_000 });
    expect(pictures(seen.slice(mark))[0]).toBe(auto);
    expect(pictures(seen.slice(mark))).not.toContain('540p');
    expect(await canvasHeight(page)).toBe(RUNG_INFO[auto].height);
    expect(await quality.locator('option:checked').innerText()).toBe(`Auto · ${auto}`);

    // 1080p by hand, refused by the host: 540p is drawn and the stage says so
    refuse = new Set(['1080p']);
    mark = seen.length;
    await quality.selectOption('1080p');
    await page.locator('.stage-note', { hasText: 'The 1080p picture could not be opened: the 540p one is shown.' }).waitFor({ timeout: 30_000 });
    await stopped();
    expect(await hud(page)).toContain('footage 540p');
    expect(pictures(seen.slice(mark))).toContain('1080p');
    expect(pictures(seen.slice(mark))).toContain('540p');

    // 540p by hand: the canvas is 540 tall, and the setting is the page's own, kept for the next visit
    await quality.selectOption('540p');
    await page.waitForFunction(() => (document.querySelector('canvas.film') as HTMLCanvasElement | null)?.height === 540, undefined, { timeout: 30_000 });
    expect(await page.evaluate(() => localStorage.getItem('mml-editor-quality'))).toBe('540p');
    expect((await cutInFile()).src).toMatch(/\.540p\.mp4$/);

    // parked again: nothing to pick, and the canvas follows the screen, not the 540p held for the cut
    await toggleCut(page, 'Park');
    await expect.poll(() => quality.isDisabled(), { timeout: 15_000 }).toBe(true);
    await expect.poll(() => canvasHeight(page), { timeout: 30_000 }).toBe(RUNG_INFO[screen].height);
    expect(await hud(page)).not.toContain('footage');

    // the host refuses every rung of the cut, turned on again: the stills on the scenes' shelves are drawn
    refuse = new Set(['540p', '720p', '1080p']);
    await toggleCut(page, 'Turn on');
    await quality.selectOption('720p');
    await page.locator('.stage-note', { hasText: 'the stills are shown' }).waitFor({ timeout: 30_000 });

    await page.close();
  }, 180_000);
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
    // a refused save says why in the row: the test shows that sentence rather than only a wait that ran out
    const refusal = page.getByTestId('key-anthropic').locator('.pk-msg.bad');
    await Promise.race([page.getByTestId('key-anthropic-state').filter({ hasText: `saved ••••${KEY.slice(-4)}` }).waitFor(), refusal.waitFor()]);
    expect(await refusal.count(), (await refusal.allInnerTexts()).join(' ')).toBe(0);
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
