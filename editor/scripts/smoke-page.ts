/**
 * Open the running page in a real browser (the system Edge or Chrome, through playwright-core), check that the film is drawn
 * and nothing threw, and save screenshots.
 *
 *   tsx scripts/smoke-page.ts [url] [out-dir] [film-file]
 *
 * With the film file the server is editing, it also checks the live loop: a click on the page is an edit, and an edit made
 * from this separate process (as an MCP client would make it) shows up on the page without a reload.
 *
 * Needs a browser installed and the editor server running; it is a manual check, not part of `pnpm test`.
 */
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { REGISTRY, callTool } from '@masia-media-lab/studio-tools';
import { JsonFileStore } from '@masia-media-lab/studio-tools/json-file-store';

const url = process.argv[2] ?? 'http://localhost:4310';
const out = process.argv[3] ?? '.work/shots';
const filmFile = process.argv[4];
await mkdir(out, { recursive: true });

const browser = await chromium.launch({ channel: process.env['MML_BROWSER'] ?? 'msedge' });
const page = await browser.newPage({ viewport: { width: 1500, height: 900 } });
const problems: string[] = [];
page.on('console', (m) => m.type() === 'error' && problems.push(`console: ${m.text()}`));
page.on('pageerror', (e) => problems.push(`page error: ${e.message}`));
page.on('requestfailed', (r) => problems.push(`request failed: ${r.url()}`));

await page.goto(url);
await page.waitForSelector('[data-testid="stage"] canvas');
await page.waitForTimeout(800);

const painted = await page.evaluate(() => {
  const canvas = document.querySelector<HTMLCanvasElement>('[data-testid="stage"] canvas')!;
  const data = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data;
  let lit = 0;
  for (let i = 0; i < data.length; i += 4) if ((data[i] ?? 0) + (data[i + 1] ?? 0) + (data[i + 2] ?? 0) > 60) lit++;
  return { w: canvas.width, h: canvas.height, litShare: lit / (data.length / 4) };
});
console.log(`canvas ${painted.w}x${painted.h}, lit pixels ${(painted.litShare * 100).toFixed(1)} %`);
await page.screenshot({ path: join(out, 'page.png') });

let live = true;
if (filmFile) {
  // 1. an edit made on the page: park scene s02 from its row menu
  const row = page.locator('[data-testid="scene-list"] li', { hasText: 's02' });
  await row.hover();
  await row.getByRole('button', { name: 'Scene actions' }).click();
  await page.getByRole('menuitem', { name: 'Park', exact: true }).click();
  const parked = await page.getByText(/draft v1\b/i).waitFor({ timeout: 5000 }).then(() => true, () => false);
  console.log(`page edit (park s02) reached the file and the header: ${parked}`);
  // 2. an edit made by another process on the same file
  const store = new JsonFileStore(filmFile);
  const answer = await callTool(REGISTRY, 'studio_scene_set', { scene: 's01', title: 'Edited from outside' }, { store, actor: 'mcp', client: 'smoke-script' });
  const seen = await page.getByText('Edited from outside').first().waitFor({ timeout: 5000 }).then(() => true, () => false);
  console.log(`outside edit (${answer.result.message}) appeared on the page without a reload: ${seen}`);
  live = parked && seen;
  await page.screenshot({ path: join(out, 'page-after-edits.png') });
}

console.log(problems.length === 0 ? 'no console errors, no failed requests' : problems.join('\n'));
await browser.close();
process.exit(problems.length === 0 && painted.litShare > 0.001 && live ? 0 : 1);
