/**
 * Record the demo video's raw material: the editor's own page in a real browser at 1440x900, started the way a reviewer
 * starts it (`src/main.ts`, the built page), while its prompt box sends three prompts one after another to ONE Claude Code
 * session over MCP. The film is the published cut of the lore film, streamed from its host, so the preview shows real footage.
 *
 *   node node_modules/tsx/dist/cli.mjs scripts/record-demo.ts            record (needs the built page, `pnpm build`)
 *   node node_modules/tsx/dist/cli.mjs scripts/record-demo.ts --check    open the page, play it for a moment, save a screenshot, stop
 *
 * The prompts are typed into the real prompt box and sent with its Run button, so what the video shows is the product, not an
 * overlay. The page is recorded the way Playwright's own video recorder does it, through the browser's screencast, but as
 * numbered JPEG frames with their own timestamps, so the encoder can speed up and hold moments exactly and the text stays sharp.
 * The recording has no sound: the browser is started muted, the page still plays the footage's audio, the screencast does not carry it.
 *
 * Output goes to `.work/demo-run/`: `frames/` (the recording), `timeline.json` (when things happened, what it cost).
 * `encode-demo.ts` turns them into docs/demo.mp4 and docs/demo.webp.
 *
 * This spends real tokens (about fifteen cents), needs the `claude` CLI signed in, a Chromium-family browser (system Edge by
 * default, MML_BROWSER=chrome to change) and the network for the footage (the page falls back to stills when it is offline).
 * It is a manual script, not part of `pnpm test`.
 */
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { sceneSpans, totalDurationMs, type FilmSpec } from '@masia-media-lab/spec';
import { PACKAGE_DIR } from '../src/config';
import type { LogEntry } from '@masia-media-lab/studio-tools';
import { FRAMES_DIR, RUN_DIR, SIZE, TIMELINE_FILE, type DemoTimeline, type Mark, type PromptRun } from './demo-shared';

/** The model the session runs on, so the README can name it. */
const MODEL = process.env['MML_EDITOR_MODEL'] ?? 'claude-sonnet-5-5';
const PORT = 4388;

/**
 * The three prompts, in this order, to one session, and where the playhead waits before each: inside the scene the prompt
 * is about, so the preview and the clock show the edit land. The first is the page's own first suggestion.
 */
const PROMPTS = [
  { text: 'Split the button scene before the sentence "I just needed to hit it".', playhead: { scene: 's04', afterMs: 6000 } },
  { text: 'Move the Masia City scene to right after the two button scenes.', playhead: { scene: 's05', afterMs: 1000 } },
  { text: 'Give scene 3 one more second and keep the film under 4:30.', playhead: null },
] as const;

const PROMPT_TIMEOUT_MS = 240_000;
const check = process.argv.includes('--check');

/** Stop a process and what it started (the server starts Claude Code, which starts the MCP server). */
function killTree(child: ChildProcess): void {
  if (child.pid === undefined) return;
  if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
  else child.kill();
}

async function main(): Promise<void> {
  if (!existsSync(join(PACKAGE_DIR, 'dist', 'index.html'))) throw new Error('The built page is missing: run `pnpm --filter @masia-media-lab/editor build` first.');
  await rm(RUN_DIR, { recursive: true, force: true });
  await mkdir(FRAMES_DIR, { recursive: true });

  // the product itself: the same entry `pnpm start` runs, prompt box in Claude Code mode, on a fresh working copy
  let output = '';
  const server = spawn(process.execPath, [join(PACKAGE_DIR, 'node_modules/tsx/dist/cli.mjs'), join(PACKAGE_DIR, 'src/main.ts'), '--demo', 'lore-12', '--spec', join(RUN_DIR, 'film.json')], {
    cwd: PACKAGE_DIR,
    env: { ...process.env, PORT: String(PORT), MML_NO_OPEN: '1', MML_PROMPT_MODE: 'cli', MML_EDITOR_MODEL: MODEL },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  server.stdout.on('data', (d: Buffer) => (output += d));
  server.stderr.on('data', (d: Buffer) => (output += d));
  const url = `http://localhost:${PORT}`;
  const api = async (path: string): Promise<{ spec: FilmSpec; log: LogEntry[] }> => (await fetch(`${url}${path}`)).json() as Promise<{ spec: FilmSpec; log: LogEntry[] }>;

  const browser = await chromium.launch({ channel: process.env['MML_BROWSER'] ?? 'msedge', args: ['--autoplay-policy=no-user-gesture-required', '--mute-audio'] });
  const context = await browser.newContext({ viewport: { width: SIZE.w, height: SIZE.h }, deviceScaleFactor: 1 });
  const marks: Mark[] = [];
  const frameTimes: number[] = [];
  const problems: string[] = [];
  try {
    for (const from = Date.now(); !output.includes('Prompt box'); ) {
      if (Date.now() - from > 90_000) throw new Error(`The editor did not start:\n${output}`);
      if (server.exitCode !== null) throw new Error(`The editor stopped:\n${output}`);
      await new Promise((r) => setTimeout(r, 250));
    }
    if (!output.includes('through your Claude Code sign-in')) throw new Error(`The prompt box is not in Claude Code mode:\n${output}`);

    const started = Date.now();
    const now = (): number => (Date.now() - started) / 1000;
    const mark = (m: Omit<Mark, 't'>): void => void marks.push({ ...m, t: now() });

    const page = await context.newPage();
    const cdp = await context.newCDPSession(page);
    const writes: Array<Promise<void>> = [];
    cdp.on('Page.screencastFrame', (frame: { data: string; metadata: { timestamp?: number }; sessionId: number }) => {
      const t = ((frame.metadata.timestamp ?? Date.now() / 1000) * 1000 - started) / 1000;
      writes.push(writeFile(join(FRAMES_DIR, `${String(frameTimes.length).padStart(6, '0')}.jpg`), Buffer.from(frame.data, 'base64')));
      frameTimes.push(t);
      void cdp.send('Page.screencastFrameAck', { sessionId: frame.sessionId });
    });
    await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 90, maxWidth: SIZE.w, maxHeight: SIZE.h, everyNthFrame: 1 });
    page.on('pageerror', (e) => problems.push(`page error: ${e.message}`));
    page.on('console', (m) => m.type() === 'error' && problems.push(`console: ${m.text()}`));
    let promptNumber = 0;
    await page.exposeFunction('__entry', (chars: number, tool: string) => mark({ kind: 'entry', chars, tool, prompt: promptNumber }));

    await page.goto(url);
    await page.locator('[data-testid="scene-list"] li').nth(11).waitFor();
    await page.waitForSelector('[data-testid="stage"] canvas');
    if (await page.locator('.stage-note').count()) throw new Error(`The page reports missing media: ${await page.locator('.stage-note').innerText()}`);
    // the first screen: the film opens paused at its start; Play starts it
    await page.getByRole('button', { name: 'Play', exact: true }).click();
    await page.getByRole('button', { name: 'Pause', exact: true }).waitFor({ timeout: 60_000 });
    await page.evaluate(`new MutationObserver((records) => {
      for (const r of records) for (const n of r.addedNodes) {
        if (n.nodeType === 1 && n.matches('[data-testid="log-entry"]')) window.__entry(n.innerText.length, n.querySelector('.tool')?.textContent ?? '');
      }
    }).observe(document.querySelector('[data-testid="changelog"] ul'), { childList: true })`);
    const filmBeforeMs = totalDurationMs((await api('/api/state')).spec);
    mark({ kind: 'ready' });
    await page.waitForTimeout(3600);

    if (check) {
      await page.screenshot({ path: join(RUN_DIR, 'check.png') });
      console.log(`check ok, screenshot at ${join(RUN_DIR, 'check.png')}, clock ${await page.locator('.transport .clock').innerText()}`);
      return;
    }

    /** Click the timeline at a film time: the same click a person makes to put the playhead there. */
    const seek = async (sceneId: string, afterMs: number): Promise<void> => {
      const film = (await api('/api/state')).spec;
      const span = sceneSpans(film).find((x) => x.sceneId === sceneId);
      if (!span) throw new Error(`No scene ${sceneId} to put the playhead in`);
      const box = await page.locator('[data-testid="timeline"] .track').boundingBox();
      if (!box) throw new Error('The timeline is not on the page');
      await page.mouse.click(box.x + ((span.startMs + afterMs) / totalDurationMs(film)) * box.width, box.y + box.height / 2);
      await page.waitForTimeout(500);
    };
    await page.getByRole('button', { name: 'Pause', exact: true }).click();
    await page.waitForTimeout(300);

    const prompts: PromptRun[] = [];
    const box = page.locator('[data-testid="prompt-box"] textarea');
    for (const [i, { text, playhead }] of PROMPTS.entries()) {
      promptNumber = i + 1;
      if (playhead) await seek(playhead.scene, playhead.afterMs);
      mark({ kind: 'type', prompt: promptNumber });
      await box.click();
      await box.pressSequentially(text, { delay: 32 });
      await page.waitForTimeout(500);
      const sentAt = now();
      mark({ kind: 'sent', prompt: promptNumber });
      await page.getByRole('button', { name: 'Run', exact: true }).click();
      await page.locator('.run-note', { hasText: 'working' }).waitFor({ timeout: 15_000 });
      await page.locator('.run-note', { hasText: 'done in' }).waitFor({ timeout: PROMPT_TIMEOUT_MS });
      const wallSeconds = now() - sentAt;
      mark({ kind: 'done', prompt: promptNumber });
      const note = await page.locator('.run-note').innerText();
      const parsed = /done in (\d+) turns, \$([\d.]+)/i.exec(note);
      if (!parsed) throw new Error(`The run note has no turns and cost: "${note}"`);
      await page.waitForTimeout(800);
      // the activity list is newest first: the first answer is this prompt's
      const answers = await page.locator('.answer-entry .msg').allTextContents();
      prompts.push({ text, turns: Number(parsed[1]), wallSeconds, costUsd: Number(parsed[2]), answer: (answers[0] ?? '').replace(/\s+/g, ' ').trim() });
      await page.waitForTimeout(3000); // the viewer looks at the result
    }

    // the film plays across the new cut: the preview is the real player, on the real footage
    const film = (await api('/api/state')).spec;
    const s04 = film.scenes.find((s) => s.id === 's04');
    if (s04) await seek('s04', Math.max(0, s04.durMs - 1500));
    mark({ kind: 'play' });
    await page.getByRole('button', { name: 'Play', exact: true }).click();
    await page.waitForTimeout(4200);
    await page.getByRole('button', { name: 'Pause', exact: true }).click();
    await page.waitForTimeout(500);
    mark({ kind: 'end' });

    const state = await api('/api/state');
    const log = state.log.filter((e) => !e.tool.startsWith('('));
    const count = (mode: string): number => log.filter((e) => e.mode === mode).length;
    const timeline: DemoTimeline = {
      frames: frameTimes,
      size: { ...SIZE },
      marks,
      prompts,
      calls: { total: log.length, reads: count('read'), previews: count('preview'), writes: count('write'), refused: count('refused') },
      model: MODEL,
      totalCostUsd: prompts.reduce((sum, p) => sum + p.costUsd, 0),
      wallSeconds: prompts.reduce((sum, p) => sum + p.wallSeconds, 0),
      film: { fromMs: filmBeforeMs, toMs: totalDurationMs(state.spec) },
    };
    await Promise.all(writes);
    await writeFile(TIMELINE_FILE, `${JSON.stringify(timeline, null, 2)}\n`);
    await page.screenshot({ path: join(RUN_DIR, 'final.png') });
  } finally {
    await context.close();
    await browser.close();
    killTree(server);
  }
  if (problems.length > 0) console.warn(`The page logged problems:\n${problems.join('\n')}`);
  console.log(`recorded: ${TIMELINE_FILE}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
