/**
 * The transport in a real browser, with the browser's own rule that a page plays sound only from a person's gesture: the film opens
 * paused at 00:00.00 with its first frame drawn and plays nothing, and Play (a click, or Space) starts every clip that sounds at the
 * playhead inside that gesture, at the clip's source time for the playhead: at the start, and mid-film after a seek.
 *
 * The preview's sound is one HTML audio element a clip (app/audio-mix.ts), so the test watches `play()` on media elements: where
 * the element stood, and whether the call came inside the gesture (`navigator.userActivation.isActive`). The 12-scene film with every
 * sound on a local file (one file a clip, a quiet tone as long as the clip needs) and no media fetched from elsewhere.
 *
 * Needs a Chromium; see ./browser for when the test skips.
 */
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Browser, Page } from 'playwright-core';
import { audioTimeline, sceneSpans, timelineClips, type AudioClip, type FilmSpec } from '@masia-media-lab/spec';
import lore12 from '@masia-media-lab/spec/examples/lore-12.json';
import { createEditorServer, type EditorServer } from '../src/server';
import { attachDevPage, lateMiddleware } from '../src/dev';
import { clipStateAt, DRIFT_S } from '../app/audio-mix';
import { REQUIRE_RENDER, launch } from './browser';
import { bench, type Bench } from './helpers';

/** `seconds` of a quiet 220 Hz tone, mono 8-bit PCM at 8 kHz. */
function toneWav(seconds: number): Buffer {
  const rate = 8000;
  const n = Math.ceil(rate * seconds);
  const buf = Buffer.alloc(44 + n);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + n, 4);
  buf.write('WAVEfmt ', 8);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(rate, 24);
  buf.writeUInt32LE(rate, 28);
  buf.writeUInt16LE(1, 32);
  buf.writeUInt16LE(8, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(n, 40);
  for (let i = 0; i < n; i += 1) buf[44 + i] = 128 + Math.round(Math.sin((2 * Math.PI * 220 * i) / rate) * 20);
  return buf;
}

/** The 12-scene film with each sound on a file of its own next to it, the pictures and clips on a missing file. */
function localFilm(): FilmSpec {
  const spec = structuredClone(lore12) as FilmSpec;
  let n = 0;
  for (const scene of spec.scenes) {
    for (const a of scene.artifacts ?? []) {
      if (!/^https?:/.test(a.src ?? '')) continue;
      a.src = a.kind === 'audio' ? `sound-${(n += 1)}.wav` : 'missing.mp4';
      delete a.peaks;
    }
    for (const l of scene.layers) if (l.src && /^https?:/.test(l.src)) l.src = 'missing.mp4';
  }
  spec.bed = { src: 'bed.wav', gainDb: -12, fadeInMs: 0, fadeOutMs: 0 };
  return spec;
}

const spec = localFilm();
/** What the page plays in English: the clips that are not muted. */
const clips = timelineClips(audioTimeline(spec, 'en')).filter((c) => !c.muted);
const clipOf = (url: string): AudioClip | undefined => clips.find((c) => url.endsWith(`/media/${c.src}`));
/** The clips that sound at a film time, by file. */
const soundingAt = (tMs: number): string[] => clips.filter((c) => clipStateAt(c, tMs) !== null).map((c) => c.src).sort();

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
  b = await bench(spec);
  // each file as long as its clips read into it, and a second more
  const need = new Map<string, number>();
  for (const c of clips) need.set(c.src, Math.max(need.get(c.src) ?? 0, (c.offsetMs + (c.endMs - c.startMs) * c.rate) / 1000 + 1));
  for (const [src, seconds] of need) await writeFile(join(b.dir, src), toneWav(seconds));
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

interface Played {
  src: string;
  /** Where the element stood when `play()` was called, seconds of its file, and how much of the file it had (`readyState`). */
  at: number;
  /** When it was called, `performance.now()` of the page. */
  now: number;
  ready: number;
  /** The call came inside a person's click or key press. */
  gesture: boolean;
  /** The event being handled when it came (`click`, `keydown`), null from the clock's own ticks. */
  event: string | null;
  result?: string;
}

/** An element moved while it played (seconds of its file). */
interface Moved {
  src: string;
  from: number;
  to: number;
}

/** A page that keeps every audio element the page makes, and records every `play()` of a media element. */
async function open(): Promise<Page> {
  const page = await browser!.newPage({ viewport: { width: 1440, height: 900 } });
  await page.addInitScript(() => {
    const w = window as unknown as { __plays: Played[]; __made: HTMLMediaElement[]; __moved: Moved[]; Audio: typeof Audio };
    w.__plays = [];
    w.__made = [];
    w.__moved = [];
    const Made = w.Audio;
    const Kept = function (src?: string): HTMLAudioElement {
      const el = new Made(src);
      w.__made.push(el);
      return el;
    } as unknown as typeof Audio;
    Kept.prototype = Made.prototype;
    w.Audio = Kept;
    // an element moved while it plays: the mix pulling a clip back into step (app/audio-mix.ts, DRIFT_S)
    const time = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'currentTime')!;
    Object.defineProperty(HTMLMediaElement.prototype, 'currentTime', {
      configurable: true,
      get(this: HTMLMediaElement) {
        return time.get!.call(this) as number;
      },
      set(this: HTMLMediaElement, to: number) {
        if (!this.paused) w.__moved.push({ src: this.src, from: time.get!.call(this) as number, to });
        time.set!.call(this, to);
      },
    });
    const play = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function (this: HTMLMediaElement): Promise<void> {
      const rec: Played = { src: this.src, at: this.currentTime, now: performance.now(), ready: this.readyState, gesture: navigator.userActivation?.isActive ?? false, event: (window as unknown as { event?: Event }).event?.type ?? null };
      w.__plays.push(rec);
      const p = play.call(this);
      p.then(
        () => (rec.result = 'ok'),
        (e: unknown) => (rec.result = (e as { name?: string })?.name ?? 'error'),
      );
      return p;
    };
  });
  await page.goto(srv.url);
  return page;
}

const plays = (page: Page): Promise<Played[]> => page.evaluate(() => (window as unknown as { __plays: Played[] }).__plays);
/**
 * Each audio element of the page: its file, where it is now, how much it has loaded, whether it plays; read in one moment with
 * the page's `performance.now()`, the clock's text, and the elements moved while they played so far.
 */
const elements = (page: Page): Promise<{ now: number; clock: string; moved: Moved[]; els: Array<{ src: string; at: number; ready: number; paused: boolean }> }> =>
  page.evaluate(() => {
    const w = window as unknown as { __made: HTMLMediaElement[]; __moved: Moved[] };
    return {
      now: performance.now(),
      clock: document.querySelector('.transport .clock')?.textContent ?? '',
      moved: w.__moved,
      els: w.__made.map((e) => ({ src: e.src, at: e.currentTime, ready: e.readyState, paused: e.paused })),
    };
  });
/** Film time from the clock's text, `film mm:ss.cc / ...`, ms. */
const clockMs = (clock: string): number => {
  const m = /^film (\d+):(\d+)\.(\d+)/.exec(clock);
  return m ? (Number(m[1]) * 60 + Number(m[2])) * 1000 + Number(m[3]) * 10 : NaN;
};
const name = (url: string): string => url.slice(url.lastIndexOf('/') + 1);

/** Stopped at `tMs`: the clips that sound there whose element waits, loaded, at the clip's source time. */
async function waiting(page: Page, tMs: number): Promise<string[]> {
  const { els } = await elements(page);
  return els
    .filter((e) => e.paused && e.ready >= 2 && clipOf(e.src) && clipStateAt(clipOf(e.src)!, tMs) && Math.abs(e.at - clipStateAt(clipOf(e.src)!, tMs)!.sourceS) <= 0.03)
    .map((e) => name(e.src))
    .sort();
}

/**
 * Play was just pressed at `tMs` by `event`: the clips that sound there were started inside it, each at its source time.
 * Answers when the press was, the page's `performance.now()` of its first `play()`.
 */
async function startedAt(page: Page, from: number, tMs: number, event: 'click' | 'keydown'): Promise<number> {
  const inGesture = (await plays(page)).slice(from).filter((p) => p.event === event);
  expect(inGesture.length, 'play() calls on Play').toBeGreaterThan(0);
  expect(inGesture.every((p) => p.gesture)).toBe(true);
  // loaded before Play, so the first frame has its sound: no download, no seek between the press and the sound
  expect(inGesture.every((p) => p.ready >= 2)).toBe(true);
  expect(inGesture.map((p) => name(p.src)).sort()).toEqual(soundingAt(tMs));
  for (const p of inGesture) expect(Math.abs(p.at - clipStateAt(clipOf(p.src)!, tMs)!.sourceS), name(p.src)).toBeLessThanOrEqual(0.03);
  // and they play: none refused, none waiting
  await expect
    .poll(async () => (await plays(page)).slice(from).filter((p) => p.event === event).map((p) => p.result ?? 'pending'), { timeout: 10_000 })
    .toEqual(inGesture.map(() => 'ok'));
  return inGesture[0]!.now;
}

/**
 * A second after Play was pressed at film time `fromMs` (page time `pressedAt`): every clip that sounds now is playing, where
 * the clock says it should be. The clock is wall time since the press (App.tsx), so film time now is `fromMs` plus the time since
 * the press, read in the same moment as the elements. Not the clock's text: that is the time of the last frame drawn, and on a
 * slow runner a frame is drawn a good part of a second after its time, so a sound in step reads as that far ahead of it.
 */
async function inStep(page: Page, pressedAt: number, fromMs: number): Promise<void> {
  await page.waitForTimeout(1000);
  const { now, clock, moved, els } = await elements(page);
  const t = fromMs + (now - pressedAt);
  const shown = clockMs(clock);
  const said = `at film ${(t / 1000).toFixed(3)} s (text ${clock}), moved while playing: ${JSON.stringify(moved.map((m) => `${name(m.src)} ${m.from.toFixed(3)}>${m.to.toFixed(3)}`))}`;
  // the text is the last frame's time: never ahead of the clock (it shows centiseconds, rounded)
  expect(shown, said).toBeLessThanOrEqual(t + 5);
  // every clip that sounds both at the last frame and now plays, and nothing plays that sounds at neither
  const playing = els.filter((e) => !e.paused);
  const names = playing.map((e) => name(e.src));
  for (const c of soundingAt(t).filter((c) => soundingAt(shown).includes(c))) expect(names, `${c} ${said}`).toContain(c);
  for (const n of names) expect([...soundingAt(t), ...soundingAt(shown)], `${n} ${said}`).toContain(n);
  for (const e of playing) {
    const state = clipStateAt(clipOf(e.src)!, t);
    if (!state) continue;
    const off = e.at - state.sourceS;
    expect(Math.abs(off), `${name(e.src)} ${off > 0 ? 'ahead' : 'behind'} by ${Math.abs(off).toFixed(3)} s ${said}`).toBeLessThanOrEqual(DRIFT_S + 0.05);
  }
}

describe('the transport', () => {
  it('opens paused at 00:00.00 with the first frame drawn, and plays nothing until asked', async (ctx) => {
    if (!browser) ctx.skip(why ?? 'no browser');
    const page = await open();
    const stage = page.getByTestId('stage');
    // the first page of a run waits on the dev server's dependency build, longer on a busy runner
    await expect.poll(() => stage.getAttribute('data-shown-ms'), { timeout: 90_000 }).toBe('0');
    await expect.poll(() => stage.getAttribute('aria-busy'), { timeout: 30_000 }).toBe('false');
    // a while after the first frame: still standing there
    await page.waitForTimeout(1500);
    expect(await page.getByRole('button', { name: 'Play', exact: true }).count()).toBe(1);
    expect(await page.getByRole('button', { name: 'Pause', exact: true }).count()).toBe(0);
    expect(await page.locator('.transport .clock').innerText()).toMatch(/^film 00:00\.00 /);
    expect(await stage.getAttribute('data-shown-ms')).toBe('0');
    expect(await plays(page)).toEqual([]);
    await page.close();
  }, 150_000);

  it('starts the sound inside the Play click at the playhead, and inside Space mid-film after a seek', async (ctx) => {
    if (!browser) ctx.skip(why ?? 'no browser');
    const page = await open();
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    const stage = page.getByTestId('stage');
    await expect.poll(() => stage.getAttribute('data-shown-ms'), { timeout: 90_000 }).toBe('0');
    expect(soundingAt(0).length).toBeGreaterThan(0);
    expect(await plays(page)).toEqual([]);
    await expect.poll(() => waiting(page, 0), { timeout: 15_000 }).toEqual(soundingAt(0));

    // Play at the start
    await page.getByRole('button', { name: 'Play', exact: true }).click();
    await inStep(page, await startedAt(page, 0, 0, 'click'), 0);
    expect(await page.getByTestId('sound-pill').count()).toBe(0);
    await page.getByRole('button', { name: 'Pause', exact: true }).click();

    // a seek mid-film: s05, then two seconds into it, into its voice and under the bed; Space plays from there
    await page.locator('[role=option][title^="s05 "]').click();
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.keyboard.press('Shift+ArrowRight');
    await page.keyboard.press('Shift+ArrowRight');
    const tMs = sceneSpans(spec).find((s) => s.sceneId === 's05')!.startMs + 2000;
    await expect.poll(async () => clockMs(await page.locator('.transport .clock').innerText()), { timeout: 10_000 }).toBe(Math.round(tMs / 10) * 10);
    await expect.poll(() => stage.getAttribute('data-shown-ms'), { timeout: 30_000 }).toBe(String(tMs));
    expect(soundingAt(tMs).length).toBeGreaterThan(1);
    await expect.poll(() => waiting(page, tMs), { timeout: 15_000 }).toEqual(soundingAt(tMs));
    const from = (await plays(page)).length;
    await page.keyboard.press('Space');
    await inStep(page, await startedAt(page, from, tMs, 'keydown'), tMs);
    expect(await page.getByTestId('sound-pill').count()).toBe(0);
    expect(errors).toEqual([]);
    await page.close();
  }, 180_000);
});
