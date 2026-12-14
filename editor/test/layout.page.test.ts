/**
 * The page's layout on a laptop screen (1440 × 900), in a real browser: the 12-scene film, its sound read from a small local file,
 * so the lanes draw their waveforms without the network.
 *
 * Needs a Chromium; see ./browser for when the test skips.
 */
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Browser } from 'playwright-core';
import type { FilmSpec } from '@masia-media-lab/spec';
import lore12 from '@masia-media-lab/spec/examples/lore-12.json';
import { createEditorServer, type EditorServer } from '../src/server';
import { attachDevPage, lateMiddleware } from '../src/dev';
import { REQUIRE_RENDER, launch } from './browser';
import { bench, type Bench } from './helpers';

/** One second of a 220 Hz tone, mono 16-bit PCM at 8 kHz. */
function toneWav(): Buffer {
  const rate = 8000;
  const n = rate;
  const buf = Buffer.alloc(44 + n * 2);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + n * 2, 4);
  buf.write('WAVEfmt ', 8);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(rate, 24);
  buf.writeUInt32LE(rate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i += 1) buf.writeInt16LE(Math.round(Math.sin((2 * Math.PI * 220 * i) / rate) * 12000), 44 + i * 2);
  return buf;
}

/** The 12-scene film with its sound on a local file and no media fetched from elsewhere; a bed under it. */
function localFilm(): FilmSpec {
  const spec = structuredClone(lore12) as FilmSpec;
  for (const scene of spec.scenes) {
    for (const a of scene.artifacts ?? []) {
      if (!/^https?:/.test(a.src ?? '')) continue;
      a.src = a.kind === 'audio' ? 'tone.wav' : 'missing.mp4';
      // the published peaks are the published file's; the waveform is read from the tone instead
      delete a.peaks;
    }
    for (const l of scene.layers) if (l.src && /^https?:/.test(l.src)) l.src = 'missing.mp4';
  }
  spec.bed = { src: 'tone.wav', gainDb: -12, fadeInMs: 0, fadeOutMs: 0 };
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
  b = await bench(localFilm());
  await writeFile(join(b.dir, 'tone.wav'), toneWav());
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

describe('the page at 1440 × 900', () => {
  it('shows every sound lane of a four-layer scene above the prompt, and a clip\'s name above its waveform', async (ctx) => {
    if (!browser) ctx.skip(why ?? 'no browser');
    const page = await browser!.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(srv.url);
    await page.locator('[role=option][title^="s04 "]').click();
    await page.locator('[data-track="bed"] .aclip').waitFor({ state: 'attached', timeout: 15_000 });
    await page.locator('.aclip.voice .wave').waitFor({ state: 'attached', timeout: 15_000 });

    const g = await page.evaluate(() => {
      const box = (el: Element | null) => {
        if (!el) return null;
        const { top, bottom } = el.getBoundingClientRect();
        return { top, bottom };
      };
      return {
        tl: box(document.querySelector('.tl')),
        dock: box(document.querySelector('.dock')),
        lanes: [...document.querySelectorAll('[data-track]')].map((el) => ({ track: el.getAttribute('data-track'), ...box(el)! })),
        voiceName: box(document.querySelector('.aclip.voice .cl')),
        voiceWave: box(document.querySelector('.aclip.voice .wave')),
        bedName: box(document.querySelector('.aclip.bed .cl')),
        bedLine: box(document.querySelector('.aclip.bed .env')),
      };
    });
    expect(g.lanes.map((l) => l.track)).toEqual(['voice', 'sfx', 'footage', 'bed']);
    // every lane inside the timeline's view, none of it under the prompt dock: no scrolling to find the bed
    for (const lane of g.lanes) {
      expect(lane.bottom, lane.track!).toBeLessThanOrEqual(g.tl!.bottom + 0.5);
      expect(lane.bottom, lane.track!).toBeLessThanOrEqual(g.dock!.top + 0.5);
    }
    // the clip's name has its own strip: the waveform and the bed's line start under it
    expect(g.voiceName!.bottom).toBeLessThanOrEqual(g.voiceWave!.top + 0.5);
    expect(g.bedName!.bottom).toBeLessThanOrEqual(g.bedLine!.top + 0.5);
    await page.close();
  }, 90_000);
});
