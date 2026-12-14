// Contact sheet: 8 moments of scene 8 and 4 of scene 9, drawn by the viewer bundle in headless Chromium, as one JPEG of
// 1024 px wide. Moments are gags (or strip landings) plus a few ms, so a new cut of the voice moves them too.
//
//   node src/sheet.mjs [--out <dir>] [--frames <width>]
//
// --out     where to write (default dist/sheet); the sheet is pickup-sheet.jpg
// --frames  also write every moment as frame-<n>.jpg of this width
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { chromium } from 'playwright';
import { serveViewer } from './viewer-build.mjs';

const MOMENTS = [
  ['x-101', 700], ['b2-07', 600], ['x-110', 500], ['b3-12', 900],
  ['b4-08', 400], ['x-121', 900], ['b5-07', 1200], ['x-126', 2500],
  ['b5-10', 250], ['strip-2', 300], ['b6-10', 350], ['b7-10', 2500],
];
const COLS = 4;
const CELL_W = 256;

const args = process.argv.slice(2);
const opt = (name, fallback) => { const i = args.indexOf(`--${name}`); return i >= 0 && args[i + 1] !== undefined ? args[i + 1] : fallback; };
const out = resolve(opt('out', 'dist/sheet'));
const frameW = Number(opt('frames', '0'));
mkdirSync(out, { recursive: true });

const server = await serveViewer({ port: 0, open: false, quiet: true });
const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  page.on('pageerror', (e) => console.error('page:', e.message));
  await page.goto(`${server.url}?headless`);
  await page.waitForFunction(() => window.pickup !== undefined);
  const r = await page.evaluate(async ({ MOMENTS, COLS, CELL_W, frameW }) => {
    await window.pickup.ready;
    const cellH = Math.round((CELL_W * 9) / 16);
    const labelH = 18;
    const rows = Math.ceil(MOMENTS.length / COLS);
    const sheet = document.createElement('canvas');
    sheet.width = COLS * CELL_W;
    sheet.height = rows * (cellH + labelH);
    const sx = sheet.getContext('2d');
    sx.fillStyle = '#101216';
    sx.fillRect(0, 0, sheet.width, sheet.height);
    const big = document.createElement('canvas');
    big.width = 1280;
    big.height = 720;
    const frames = [];
    const list = [];
    for (const [i, [id, plus]] of MOMENTS.entries()) {
      const m = window.pickup.at(id, plus);
      await window.pickup.drawTo(big, m.page, m.tMs);
      const x = (i % COLS) * CELL_W;
      const y = Math.floor(i / COLS) * (cellH + labelH);
      sx.imageSmoothingQuality = 'high';
      sx.drawImage(big, x, y, CELL_W, cellH);
      sx.fillStyle = '#d8dde8';
      sx.font = '11px system-ui, sans-serif';
      sx.fillText(`${m.page}: ${(m.tMs / 1000).toFixed(2)} s  ${m.label}`.slice(0, 44), x + 4, y + cellH + 13);
      list.push({ i: i + 1, id, page: m.page, tMs: Math.round(m.tMs), label: m.label });
      if (frameW > 0) {
        const f = document.createElement('canvas');
        f.width = frameW;
        f.height = Math.round((frameW * 9) / 16);
        await window.pickup.drawTo(f, m.page, m.tMs);
        frames.push(f.toDataURL('image/jpeg', 0.86));
      }
    }
    return { sheet: sheet.toDataURL('image/jpeg', 0.86), frames, list, size: [sheet.width, sheet.height] };
  }, { MOMENTS, COLS, CELL_W, frameW });
  const b64 = (u) => Buffer.from(u.slice(u.indexOf(',') + 1), 'base64');
  writeFileSync(resolve(out, 'pickup-sheet.jpg'), b64(r.sheet));
  r.frames.forEach((u, i) => writeFileSync(resolve(out, `frame-${String(i + 1).padStart(2, '0')}.jpg`), b64(u)));
  for (const m of r.list) console.log(`${String(m.i).padStart(2)}  scene ${m.page}  ${(m.tMs / 1000).toFixed(2).padStart(6)} s  ${m.id}  ${m.label}`);
  console.log(`wrote ${resolve(out, 'pickup-sheet.jpg')} (${r.size.join(' x ')})${r.frames.length ? ` and ${r.frames.length} frames` : ''}`);
} finally {
  await browser.close();
  await server.stop();
}
