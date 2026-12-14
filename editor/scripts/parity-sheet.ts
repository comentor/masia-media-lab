/**
 * Side-by-side sheets of the published cut and the editor's stage at the same film times, one sheet a scene plus one of all
 * twelve: the film on the left, the editor on the right, the time under each row.
 *
 *   tsx scripts/parity-sheet.ts --url http://localhost:4330 --cut <cut-en...mp4, a file or its URL> --out <dir> [--scenes s01,s02]
 *
 * Needs the editor running on the lore film (`pnpm dev`), ffmpeg on PATH and a Chromium (see test/browser.ts). The stage is read
 * from its canvas (the HUD over it is not in the picture); the captions the stage draws are. The playhead is moved the way a
 * person moves it: a click on the scene in the scene list, then Shift+Right (1 s) and Right (one frame), so each time is a whole
 * number of frames after the scene's start. A frame counts as drawn when the canvas has not changed for three polls in a row.
 * A manual check, not part of `pnpm test`.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Page } from 'playwright-core';
import { launch } from '../test/browser';

/** Scene times (s from the scene's start) per scene: more where the film moves the most. */
const TIMES: Record<string, number[]> = {
  s01: [0.5, 2.0, 3.5, 4.3, 5.5, 7.0, 9.0, 10.6],
  s02: [0.9, 3.0, 5.5, 8.0, 10.5, 12.0, 14.0, 16.2],
  s03: [1.0, 8.0, 16.0, 23.0, 25.3],
  s04: [1.0, 4.0, 7.0, 9.5, 11.0, 12.5, 15.0, 18.7],
  s05: [1.0, 5.0, 9.0, 13.5, 17.5],
  s06: [1.0, 5.0, 12.0, 20.0, 24.8],
  s07: [1.0, 15.0, 30.9],
  s08: [1.0, 14.0, 27.6],
  s09: [1.0, 8.0, 13.0, 19.6],
  s10: [1.0, 12.0, 24.2],
  s11: [0.5, 3.0, 5.5, 14.0, 26.4],
  s12: [1.0, 10.0, 19.2],
};
const FPS = 30;
const W = 640;
const H = 360;

function arg(name: string): string | undefined {
  const at = process.argv.indexOf(`--${name}`);
  return at >= 0 ? process.argv[at + 1] : undefined;
}

const url = arg('url') ?? 'http://localhost:4330';
const cut = arg('cut');
const out = arg('out');
if (!cut || !out) throw new Error('usage: tsx scripts/parity-sheet.ts --url <editor> --cut <cut mp4> --out <dir> [--scenes s01,s02]');
const only = arg('scenes')?.split(',');
const frames = join(out, 'frames');
await mkdir(frames, { recursive: true });

const ffmpeg = (args: string[]): void => {
  execFileSync('ffmpeg', ['-v', 'error', '-y', ...args], { stdio: ['ignore', 'ignore', 'inherit'] });
};
const FONT = process.platform === 'win32' ? 'fontfile=C\\\\:/Windows/Fonts/arial.ttf:' : '';
const label = (text: string): string => `drawtext=${FONT}text='${text.replace(/[':]/g, ' ')}':x=8:y=h-28:fontsize=18:fontcolor=white:box=1:boxcolor=black@0.65`;

/** The canvas's pixels once they have held still: a PNG data URL. */
async function settledCanvas(page: Page): Promise<string> {
  const started = Date.now();
  let last = '';
  let same = 0;
  let data = '';
  await page.waitForTimeout(600);
  while (Date.now() - started < 20_000) {
    data = await page.evaluate(() => document.querySelector<HTMLCanvasElement>('[data-testid="stage"] canvas')!.toDataURL('image/png'));
    const busy = await page.evaluate(() => document.querySelector('[data-testid="stage"]')?.getAttribute('aria-busy') === 'true');
    const hash = createHash('sha1').update(data).digest('hex');
    same = hash === last && !busy ? same + 1 : 0;
    last = hash;
    if (same >= 2) break;
    await page.waitForTimeout(400);
  }
  return data;
}

const browser = await launch();
if (typeof browser === 'string') throw new Error(`no browser: ${browser}`);
const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
const problems: string[] = [];
page.on('pageerror', (e) => problems.push(`page error: ${e.message}`));
await page.goto(url);
await page.waitForSelector('[data-testid="stage"] canvas');
// a key press takes the controls over from autoplay (and stops it if it already started)
await page.keyboard.press('ArrowLeft');
const starts = await page.evaluate(async () => {
  const res = await fetch('/media/film.json');
  const film = (await res.json()) as { scenes: { id: string; durMs: number; pauseMs: number; parked: boolean }[] };
  let t = 0;
  return film.scenes.filter((s) => !s.parked).map((s) => {
    const at = { id: s.id, startMs: t, durMs: s.durMs };
    t += s.durMs + s.pauseMs;
    return at;
  });
});

const overview: string[] = [];
for (const scene of starts) {
  if (only && !only.includes(scene.id)) continue;
  const rows: string[] = [];
  for (const [k, local] of (TIMES[scene.id] ?? [1]).entries()) {
    const whole = Math.floor(local);
    const step = Math.round((local - whole) * FPS);
    const localMs = whole * 1000 + (step * 1000) / FPS;
    const filmS = (scene.startMs + localMs) / 1000;
    // the playhead: the scene's start, then whole seconds and frames
    await page.locator(`[data-testid="scene-list"] li[title^="${scene.id} ·"]`).click();
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    for (let i = 0; i < whole; i += 1) await page.keyboard.press('Shift+ArrowRight');
    for (let i = 0; i < step; i += 1) await page.keyboard.press('ArrowRight');
    const png = await settledCanvas(page);
    const clock = (await page.locator('.tc-film').innerText()).replace(/\s+/g, ' ');
    const base = join(frames, `${scene.id}-${k}`);
    await writeFile(`${base}-editor.png`, Buffer.from(png.split(',')[1]!, 'base64'));
    ffmpeg(['-ss', filmS.toFixed(4), '-i', cut, '-frames:v', '1', `${base}-film.png`]);
    const text = `${scene.id} +${(localMs / 1000).toFixed(2)} s   film ${filmS.toFixed(2)} s   (film | editor)`;
    ffmpeg(['-i', `${base}-film.png`, '-i', `${base}-editor.png`, '-filter_complex', `[0]scale=${W}:${H}[a];[1]scale=${W}:${H}[b];[a][b]hstack,${label(text)}`, `${base}-row.png`]);
    rows.push(`${base}-row.png`);
    console.log(`${scene.id} +${(localMs / 1000).toFixed(3)} s (film ${filmS.toFixed(3)} s; the page shows ${clock})`);
  }
  const sheet = join(out, `${scene.id}.jpg`);
  ffmpeg([...rows.flatMap((r) => ['-i', r]), '-filter_complex', rows.length > 1 ? `vstack=inputs=${rows.length}` : 'null', '-q:v', '3', sheet]);
  overview.push(rows[Math.floor((rows.length - 1) / 2)]!);
}
if (!only) {
  // all twelve: the middle row of each scene, two columns of six
  const half = Math.ceil(overview.length / 2);
  const col = (list: string[], name: string): string => {
    const file = join(frames, name);
    ffmpeg([...list.flatMap((r) => ['-i', r]), '-filter_complex', `vstack=inputs=${list.length}`, file]);
    return file;
  };
  const left = col(overview.slice(0, half), 'all-left.png');
  const right = col(overview.slice(half), 'all-right.png');
  ffmpeg(['-i', left, '-i', right, '-filter_complex', '[0][1]hstack,scale=iw/2:-1', '-q:v', '3', join(out, 'all.jpg')]);
}
await browser.close();
if (problems.length > 0) console.log(problems.join('\n'));
