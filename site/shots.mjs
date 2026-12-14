// Makes the two pictures on the index page from the viewers themselves: it serves the built site (run `pnpm site` first),
// opens each viewer in headless Chromium on software GL, the GL the city's bake uses, puts it in a fixed state and saves a
// screenshot of the whole page as JPEG into site/page/media/. Run `pnpm site` again afterwards to copy them into dist/.
//
//   node shots.mjs
//
//   city.jpg     the city viewer in exact-frame mode on the grono beat, 1280x720: the frame the bake writes for that index
//   island.jpg   the island viewer before the weld, with the seam heat on
import { writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { SOFTWARE_GL } from '../city/src/gl-flags.mjs';
import { serveSite } from './serve.mjs';

const media = resolve(fileURLToPath(import.meta.url), '../page/media');
/** The card pictures are shown about 540 px wide, so 1200 px covers a 2x screen; the quality keeps each under 200 KB. */
const VIEWPORT = { width: 1200, height: 750 };
const QUALITY = 82;
const MAX_BYTES = 200 * 1024;

const SHOTS = [
  {
    name: 'city.jpg',
    path: 'city/?mode=exact&size=1280x720',
    async prepare(page) {
      await page.locator('#app[data-ready]').waitFor({ timeout: 180_000 });
      await page.click('.marker[data-id="grono"]');
      const frame = await page.inputValue('#frame'); // the marker puts its beat's frame index in the frame field
      await page.locator(`#sha[data-frame="${frame}"][data-sha256]`).waitFor({ timeout: 180_000 });
      await page.click('#hud-toggle'); // the stats fold to one line, so they cover less of the frame
    },
  },
  {
    name: 'island.jpg',
    path: 'island/?heat=1',
    async prepare(page) {
      await page.locator('body[data-state="ready"]').waitFor({ timeout: 180_000 });
    },
  },
];

const site = await serveSite();
const browser = await chromium.launch({ args: SOFTWARE_GL });
try {
  for (const shot of SHOTS) {
    const page = await browser.newPage({ viewport: VIEWPORT, deviceScaleFactor: 1 });
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    const res = await page.goto(site.url + shot.path);
    if (res?.status() !== 200) throw new Error(`${shot.path}: HTTP ${res?.status()}; run \`pnpm site\` first`);
    await shot.prepare(page);
    await page.waitForTimeout(500); // two or three more frames, so the canvas holds the state just set
    const jpg = await page.screenshot({ type: 'jpeg', quality: QUALITY });
    await page.close();
    if (errors.length > 0) throw new Error(`${shot.path}: ${errors.join('; ')}`);
    if (jpg.length > MAX_BYTES) throw new Error(`${shot.name} is ${jpg.length} bytes, over ${MAX_BYTES}`);
    writeFileSync(join(media, shot.name), jpg);
    console.log(`${relative(process.cwd(), join(media, shot.name))}: ${VIEWPORT.width}x${VIEWPORT.height}, ${(jpg.length / 1024).toFixed(1)} KiB`);
  }
} finally {
  await browser.close();
  await site.close();
}
