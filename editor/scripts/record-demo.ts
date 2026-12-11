/**
 * Record the demo video's raw material: the editor page in a real browser at 1440x900 while ONE headless Claude Code
 * session edits the 12-scene film over MCP, three prompts one after another.
 *
 *   node node_modules/tsx/dist/cli.mjs scripts/record-demo.ts            record (needs the built page, `pnpm build`)
 *   node node_modules/tsx/dist/cli.mjs scripts/record-demo.ts --check    open the page, draw the overlay, save a screenshot, stop
 *
 * The page is recorded the way Playwright's own video recorder does it, through the browser's screencast, but as numbered
 * JPEG frames with their own timestamps, so the encoder can speed up and hold moments exactly and the text stays sharp.
 *
 * Output goes to `.work/demo-run/`: `frames/` (the recording), `timeline.json` (when things happened, what it cost),
 * `claude.jsonl` (what Claude Code streamed). `encode-demo.ts` turns them into docs/demo.mp4 and docs/demo.webp.
 *
 * This spends real tokens (about ten cents) and needs the `claude` CLI signed in, a Chromium-family browser
 * (system Edge by default, MML_BROWSER=chrome to change).
 * It is a manual script, not part of `pnpm test`.
 */
import { spawn, type ChildProcessByStdio } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { appendFile, mkdir, rm, writeFile } from 'node:fs/promises';
import type { Readable, Writable } from 'node:stream';
import { join } from 'node:path';
import { chromium, type Page } from 'playwright-core';
import { sceneSpans, totalDurationMs } from '@mml/spec';
import { PACKAGE_DIR, openStore } from '../src/config';
import { SYSTEM_PROMPT } from '../src/llm/system-prompt';
import { createEditorServer } from '../src/server';
import { REGISTRY } from '../src/tools';
import { FRAMES_DIR, RUN_DIR, SIZE, TIMELINE_FILE, type DemoTimeline, type Mark, type PromptRun } from './demo-shared';

/**
 * The three prompts, in this order, to one session, and where the playhead waits before each: inside the scene the prompt
 * is about, so the preview and the clock show the edit land. They are worded for the 12-scene film as it is: it has no
 * slack to tighten (every scene is cut to its picture and its voice) and 4:28 leaves 1.5 s under 4:30.
 */
const PROMPTS = [
  { text: 'Split the button scene before its second sentence.', playhead: { scene: 's04', afterMs: 8000 } },
  { text: 'Move the Masia City scene to right after the button scenes and renumber the scenes.', playhead: { scene: 's05', afterMs: 1000 } },
  { text: 'Give scene 3 one more second and keep the film under 4:30.', playhead: null },
] as const;

const PROMPT_TIMEOUT_MS = 240_000;
const check = process.argv.includes('--check');

/** The strip that covers the (disabled) prompt box: what was typed into Claude Code and how it is going. */
const OVERLAY_CSS = `
.inspector-wrap { flex: 0 0 30% !important; }
#demo-cc { position: fixed; z-index: 100; box-sizing: border-box; display: flex; flex-direction: column; gap: 7px; padding: 10px 14px;
  background: #0b0d11; border: 1px solid #2c3340; border-radius: 8px; color: #e8eaee; overflow: hidden;
  font: 13px/1.45 ui-monospace, 'Cascadia Mono', Consolas, monospace; }
#demo-cc .head { display: flex; gap: 10px; align-items: baseline; color: #8f98a8; font-size: 12px; }
#demo-cc .head b { color: #e8eaee; font-weight: 600; }
#demo-cc .head .step { margin-left: auto; }
#demo-cc .line { font-size: 15px; min-height: 22px; }
#demo-cc .line .gt { color: #d97757; margin-right: 8px; }
#demo-cc .cursor { display: inline-block; width: 8px; height: 16px; margin-left: 2px; vertical-align: -3px; background: #e8eaee; }
#demo-cc .status { color: #8f98a8; font-size: 12px; }
#demo-cc .status.done { color: #8bd49c; }
#demo-cc .answer { color: #c4cad6; font-size: 12px; display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; }
`;

const OVERLAY_JS = `(() => {
  const box = document.querySelector('[data-testid="prompt-box"]');
  const r = box.getBoundingClientRect();
  const el = document.createElement('div');
  el.id = 'demo-cc';
  Object.assign(el.style, { left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px' });
  el.innerHTML = '<div class="head"><b>Claude Code</b><span>headless, MCP server mml-editor</span><span class="step"></span></div>' +
    '<div class="line"><span class="gt">&gt;</span><span class="text"></span><span class="cursor"></span></div>' +
    '<div class="status"></div><div class="answer"></div>';
  document.body.appendChild(el);
  const q = (s) => el.querySelector(s);
  let timer = 0;
  window.__cc = {
    ready(tools) { q('.status').textContent = 'connected, ' + tools + ' tools, waiting for a prompt'; },
    begin(step, total) {
      q('.step').textContent = 'prompt ' + step + ' of ' + total;
      q('.text').textContent = '';
      q('.answer').textContent = '';
      q('.status').className = 'status';
      q('.status').textContent = '';
    },
    type(text, msPerChar) {
      return new Promise((done) => {
        let i = 0;
        const tick = () => {
          q('.text').textContent = text.slice(0, ++i);
          if (i < text.length) setTimeout(tick, msPerChar); else done();
        };
        tick();
      });
    },
    working(calls) {
      clearInterval(timer);
      const from = Date.now();
      const draw = () => { q('.status').textContent = 'working, ' + calls() + ' tool calls, ' + ((Date.now() - from) / 1000).toFixed(1) + ' s'; };
      draw();
      timer = setInterval(draw, 200);
    },
    done(summary, answer) {
      clearInterval(timer);
      q('.status').className = 'status done';
      q('.status').textContent = summary;
      q('.answer').textContent = answer;
    },
  };
})()`;

function claudeArgs(mcpConfig: string): string[] {
  return [
    '-p',
    '--input-format', 'stream-json',
    '--output-format', 'stream-json',
    '--verbose',
    '--mcp-config', mcpConfig,
    '--strict-mcp-config',
    '--allowed-tools', 'mcp__mml-editor__*',
    '--disallowed-tools', 'Glob', 'Grep', 'Read', 'Bash', 'Edit', 'Write', 'WebFetch', 'WebSearch',
    '--append-system-prompt', SYSTEM_PROMPT,
    '--setting-sources', 'project',
    '--no-session-persistence',
    '--max-turns', '40',
  ];
}

interface Driver {
  /** Send one prompt and resolve with what Claude Code reported when it finished it. */
  ask(text: string, onTool: (name: string) => void): Promise<{ turns: number; durationMs: number; totalCostUsd: number; answer: string }>;
  model(): string;
  close(): Promise<void>;
}

/** One `claude -p` process taking stream-json prompts on stdin: the three prompts share one conversation. */
function startClaude(mcpConfig: string, log: string): Driver {
  const bin = process.env['CLAUDE_BIN'] ?? 'claude';
  const child: ChildProcessByStdio<Writable, Readable, null> = spawn(bin, claudeArgs(mcpConfig), { cwd: RUN_DIR, stdio: ['pipe', 'pipe', 'inherit'] });
  let model = '';
  let onEvent: ((e: Record<string, any>) => void) | null = null;
  let buffer = '';
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk: string) => {
    buffer += chunk;
    for (let nl = buffer.indexOf('\n'); nl >= 0; nl = buffer.indexOf('\n')) {
      const line = buffer.slice(0, nl).trim();
      buffer = buffer.slice(nl + 1);
      if (line === '') continue;
      void appendFile(log, `${line}\n`);
      const event = JSON.parse(line) as Record<string, any>;
      if (event['type'] === 'system' && event['subtype'] === 'init') model = String(event['model'] ?? '');
      onEvent?.(event);
    }
  });
  const exited = once(child, 'exit');
  return {
    model: () => model,
    ask(text, onTool) {
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`Claude Code did not finish within ${PROMPT_TIMEOUT_MS / 1000} s`)), PROMPT_TIMEOUT_MS);
        void exited.then(() => reject(new Error('Claude Code exited before answering')));
        onEvent = (e) => {
          if (e['type'] === 'assistant') {
            for (const block of e['message']?.content ?? []) if (block.type === 'tool_use' && String(block.name).startsWith('mcp__mml-editor__')) onTool(String(block.name));
          } else if (e['type'] === 'result') {
            clearTimeout(timer);
            onEvent = null;
            if (e['is_error']) reject(new Error(`Claude Code reported an error: ${String(e['result'])}`));
            else resolve({ turns: Number(e['num_turns']), durationMs: Number(e['duration_ms']), totalCostUsd: Number(e['total_cost_usd']), answer: String(e['result'] ?? '') });
          }
        };
        child.stdin.write(`${JSON.stringify({ type: 'user', message: { role: 'user', content: text } })}\n`);
      });
    },
    async close() {
      child.stdin.end();
      const timeout = setTimeout(() => child.kill(), 10_000);
      await exited;
      clearTimeout(timeout);
    },
  };
}

async function main(): Promise<void> {
  if (!existsSync(join(PACKAGE_DIR, 'dist', 'index.html'))) throw new Error('The built page is missing: run `pnpm --filter @mml/editor build` first.');
  await rm(RUN_DIR, { recursive: true, force: true });
  await mkdir(FRAMES_DIR, { recursive: true });

  const filmFile = join(RUN_DIR, 'film.json');
  const store = await openStore(filmFile, 'lore-12');
  const server = await createEditorServer({ store, agent: null, staticDir: join(PACKAGE_DIR, 'dist') });
  const mcpConfig = join(RUN_DIR, 'mcp.json');
  await writeFile(mcpConfig, JSON.stringify({ mcpServers: { 'mml-editor': { command: process.execPath, args: [join(PACKAGE_DIR, 'bin/mcp.mjs'), '--spec', filmFile] } } }));

  const browser = await chromium.launch({ channel: process.env['MML_BROWSER'] ?? 'msedge' });
  const context = await browser.newContext({ viewport: { width: SIZE.w, height: SIZE.h }, deviceScaleFactor: 1 });
  const marks: Mark[] = [];
  const frameTimes: number[] = [];
  const problems: string[] = [];
  let driver: Driver | undefined;
  try {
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

    await page.goto(server.url);
    await page.locator('[data-testid="scene-list"] li').nth(11).waitFor();
    await page.waitForSelector('[data-testid="stage"] canvas');
    await page.waitForTimeout(600);
    if (await page.locator('.stage-note').count()) throw new Error(`The page reports missing media: ${await page.locator('.stage-note').innerText()}`);

    await page.addStyleTag({ content: OVERLAY_CSS });
    await page.evaluate(OVERLAY_JS);
    await page.evaluate(`new MutationObserver((records) => {
      for (const r of records) for (const n of r.addedNodes) {
        if (n.nodeType === 1 && n.matches('[data-testid="log-entry"]')) window.__entry(n.innerText.length, n.querySelector('.tool')?.textContent ?? '');
      }
    }).observe(document.querySelector('[data-testid="changelog"] ul'), { childList: true })`);
    await page.evaluate(`window.__cc.ready(${REGISTRY.tools.length})`);
    /** Click the timeline at a film time: the same click a person makes to put the playhead there. */
    const seek = async (sceneId: string, afterMs: number): Promise<void> => {
      const film = (await store.read()).spec;
      const span = sceneSpans(film).find((x) => x.sceneId === sceneId);
      if (!span) throw new Error(`No scene ${sceneId} to put the playhead in`);
      const box = await page.locator('[data-testid="timeline"] .track').boundingBox();
      if (!box) throw new Error('The timeline is not on the page');
      await page.mouse.click(box.x + ((span.startMs + afterMs) / totalDurationMs(film)) * box.width, box.y + box.height / 2);
      await page.waitForTimeout(500);
    };
    await seek(PROMPTS[0].playhead.scene, PROMPTS[0].playhead.afterMs);
    mark({ kind: 'ready' });

    if (check) {
      await page.evaluate(`window.__cc.begin(1, ${PROMPTS.length})`);
      await page.evaluate(`window.__cc.type(${JSON.stringify(PROMPTS[0].text)}, 1)`);
      await page.evaluate('window.__cc.working(() => 0)');
      await page.waitForTimeout(500);
      await page.screenshot({ path: join(RUN_DIR, 'check.png') });
      console.log(`check ok, screenshot at ${join(RUN_DIR, 'check.png')}`);
      return;
    }

    driver = startClaude(mcpConfig, join(RUN_DIR, 'claude.jsonl'));
    await page.waitForTimeout(2800); // the viewer reads the film first
    const prompts: PromptRun[] = [];
    for (const [i, { text, playhead }] of PROMPTS.entries()) {
      promptNumber = i + 1;
      if (i > 0 && playhead) await seek(playhead.scene, playhead.afterMs);
      mark({ kind: 'type', prompt: promptNumber });
      await page.evaluate(`window.__cc.begin(${promptNumber}, ${PROMPTS.length})`);
      await page.evaluate(`window.__cc.type(${JSON.stringify(text)}, 32)`);
      await page.waitForTimeout(500);
      let calls = 0;
      await page.evaluate('window.__ccCalls = 0; window.__cc.working(() => window.__ccCalls)');
      const sentAt = now();
      mark({ kind: 'sent', prompt: promptNumber });
      const answer = await driver.ask(text, () => void page.evaluate(`window.__ccCalls = ${++calls}`).catch(() => undefined));
      const wallSeconds = now() - sentAt;
      prompts.push({ text, turns: answer.turns, durationMs: answer.durationMs, wallSeconds, totalCostUsd: answer.totalCostUsd, answer: answer.answer });
      await showResult(page, answer, wallSeconds);
      mark({ kind: 'done', prompt: promptNumber });
      await page.waitForTimeout(3800); // the viewer looks at the result
    }

    // the film plays from where the playhead is: the preview is the real player
    mark({ kind: 'play' });
    await page.getByRole('button', { name: 'Play', exact: true }).click();
    await page.waitForTimeout(4200);
    await page.getByRole('button', { name: 'Pause', exact: true }).click();
    await page.waitForTimeout(500);
    mark({ kind: 'end' });

    const log = await store.readLog(1000);
    const count = (mode: string): number => log.filter((e) => e.mode === mode).length;
    const last = prompts[prompts.length - 1]!;
    const timeline: DemoTimeline = {
      frames: frameTimes,
      size: { ...SIZE },
      marks,
      prompts,
      calls: { total: log.length, reads: count('read'), previews: count('preview'), writes: count('write'), refused: count('refused') },
      model: driver.model(),
      totalCostUsd: last.totalCostUsd,
      wallSeconds: prompts.reduce((sum, p) => sum + p.wallSeconds, 0),
    };
    await writeFile(TIMELINE_FILE, `${JSON.stringify(timeline, null, 2)}\n`);
    await page.screenshot({ path: join(RUN_DIR, 'final.png') });
  } finally {
    await driver?.close().catch(() => undefined);
    await context.close();
    await browser.close();
    await server.close();
  }
  if (problems.length > 0) console.warn(`The page logged problems:\n${problems.join('\n')}`);
  console.log(`recorded: ${TIMELINE_FILE}`);
}

/** The result line under the prompt: what Claude Code measured for this prompt, and what it said. */
async function showResult(page: Page, a: { turns: number; durationMs: number; totalCostUsd: number; answer: string }, wallSeconds: number): Promise<void> {
  const summary = `done, ${a.turns} turns, ${(a.durationMs / 1000).toFixed(1)} s model time, ${wallSeconds.toFixed(1)} s on the clock, session cost so far $${a.totalCostUsd.toFixed(3)}`;
  await page.evaluate(`window.__cc.done(${JSON.stringify(summary)}, ${JSON.stringify(a.answer.replace(/\s+/g, ' ').trim())})`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
