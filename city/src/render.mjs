// Deterministic headless render of the city flight: Playwright (chromium) + a virtual page clock -> PNG frames -> ffmpeg.
//
//   node src/render.mjs                    the zoom-out, 40 s at 30 fps, 1280x720, software GL (SwiftShader), into out/
//   node src/render.mjs --flight mini      another flight by name: zoomout (the default), short (22.5 s) or mini (6 s)
//   node src/render.mjs --gpu              use the machine's GPU instead (faster; pixels may differ from the software run)
//   node src/render.mjs --frames 30        only the first 30 frames (a quick look)
//   node src/render.mjs --size 640x360     smaller frames
//   node src/render.mjs --only 0,60,120   only these frames (no video); handy for a look at a beat
//   node src/render.mjs --check            render the beat frames twice in fresh browsers, second time in reverse order, and compare
//   node src/render.mjs --seed 7           another city
//
// Outputs in out/ (not committed): frames/f0000.png ..., city-<flight>.mp4, contact.png, beats.json, diag.json.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import { GPU_GL, SOFTWARE_GL } from './gl-flags.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
const args = process.argv.slice(2);
const flag = (name) => args.includes(`--${name}`);
const opt = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] !== undefined ? args[i + 1] : fallback;
};

const seed = Number(opt('seed', '1'));
/** The flight by name; left out, the page plays the default one. */
const flight = opt('flight');
const [width, height] = opt('size', '1280x720').split('x').map(Number);
const limit = opt('frames') === undefined ? Infinity : Number(opt('frames'));
const only = opt('only') === undefined ? null : opt('only').split(',').map(Number);
const out = resolve(root, opt('out', 'out'));
const ffmpeg = process.env.FFMPEG || 'ffmpeg';
const sha = (buf) => createHash('sha256').update(buf).digest('hex');

// Software GL by default: slower, but the same bytes on any machine with the same chromium. --gpu trades that for speed.
const glArgs = flag('gpu') ? GPU_GL : SOFTWARE_GL;

async function bundle() {
  const r = await build({
    entryPoints: [join(here, 'page.ts')], bundle: true, format: 'iife', target: 'chrome120', write: false, minify: false,
    logLevel: 'silent', legalComments: 'none',
  });
  return r.outputFiles[0].text;
}

/** Open a browser, load the page, build the city. `frame(i)` steps the virtual page clock to i/fps first. */
async function session(code) {
  const browser = await chromium.launch({ args: glArgs });
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
  page.on('pageerror', (e) => { throw e; });
  // Virtual time: install fakes Date, performance.now, timers and rAF; pauseAt freezes them, so from here on they only move
  // when the harness runs the clock (one step per frame, below).
  await page.clock.install({ time: 0 });
  await page.clock.pauseAt(60_000);
  await page.setContent(`<!doctype html><html><body style="margin:0;background:#000"><canvas id="c" width="${width}" height="${height}"></canvas></body></html>`);
  await page.addScriptTag({ content: code });
  const info = await page.evaluate((cfg) => window.__mml.init(cfg), { seed, width, height, flight });
  let clock = 0;
  const frame = async (i, fps) => {
    const want = Math.round((i * 1000) / fps);
    if (want > clock) { await page.clock.runFor(want - clock); clock = want; }
    const t0 = Date.now();
    const f = await page.evaluate((n) => window.__mml.frame(n), i);
    const png = Buffer.from(f.png.slice(f.png.indexOf(',') + 1), 'base64');
    return { ...f, png, sha: sha(png), ms: Date.now() - t0 };
  };
  return { info, frame, close: () => browser.close() };
}

function run(cmd, cmdArgs) {
  const r = spawnSync(cmd, cmdArgs, { stdio: ['ignore', 'inherit', 'inherit'] });
  if (r.status !== 0) throw new Error(`${cmd} exited with ${r.status}`);
}

async function main() {
  const code = await bundle();
  mkdirSync(out, { recursive: true });
  if (flag('check')) {
    const bad = await checkAll(code);
    process.exit(bad === 0 ? 0 : 1);
  }
  const framesDir = join(out, 'frames');
  rmSync(framesDir, { recursive: true, force: true });
  mkdirSync(framesDir, { recursive: true });

  const s = await session(code);
  const { info } = s;
  const list = only ?? Array.from({ length: Math.min(info.frames, limit) }, (_, i) => i);
  const n = list.length;
  console.log(`city seed ${info.seed}: hash ${info.geometryHash}, ${info.counts.nodes} nodes, ${info.counts.gronos} gronos, ${info.counts.spheres} spheres, ${info.triangles} triangles, GL ${info.gl}`);
  console.log(`flight ${info.seconds} s at ${info.fps} fps = ${info.frames} frames; rendering ${n}`);
  const perFrame = [];
  const started = Date.now();
  for (const [k, i] of list.entries()) {
    const f = await s.frame(i, info.fps);
    writeFileSync(join(framesDir, `f${String(i).padStart(4, '0')}.png`), f.png);
    perFrame.push({ frame: i, t: Number(f.t.toFixed(4)), distanceM: Number(f.distance.toFixed(2)), rung: Number(f.rung.toFixed(3)), drawCalls: f.drawCalls, triangles: f.triangles, clockMs: f.clockMs, ms: f.ms, sha256: f.sha });
    if (k % 15 === 0 || k === n - 1) console.log(`frame ${String(i).padStart(4)}  t=${f.t.toFixed(2)} s  d=${f.distance.toFixed(0)} m  ${f.ms} ms`);
  }
  await s.close();
  const renderHash = sha(perFrame.map((f) => f.sha256).join('\n'));
  const wall = (Date.now() - started) / 1000;

  writeFileSync(join(out, 'beats.json'), JSON.stringify({ flight: info.flight, fps: info.fps, frames: info.frames, cruiseLnPerS: info.cruise, beatLnPerS: info.beatSpeed, rungs: info.rungs, beats: info.beats }, null, 2));
  writeFileSync(join(out, 'diag.json'), JSON.stringify({
    seed: info.seed, geometryHash: info.geometryHash, renderHash, gl: info.gl, size: [width, height], frames: n, wallSeconds: Number(wall.toFixed(1)),
    counts: info.counts, clockSteppedByHarness: perFrame.every((f) => f.clockMs - (perFrame[0]?.clockMs ?? 0) === Math.round((f.frame * 1000) / info.fps) - Math.round(((perFrame[0]?.frame ?? 0) * 1000) / info.fps)), perFrame,
  }, null, 2));
  console.log(`render hash ${renderHash}  (${wall.toFixed(0)} s)`);

  if (!only && n === info.frames) {
    // The video: constant 30 fps, 4:2:0, one encoder thread and bit-exact flags, so the same frames give the same file.
    run(ffmpeg, ['-v', 'error', '-y', '-framerate', String(info.fps), '-i', join(framesDir, 'f%04d.png'), '-c:v', 'libx264', '-preset', 'medium', '-crf', '17', '-pix_fmt', 'yuv420p', '-threads', '1',
      '-fflags', '+bitexact', '-flags:v', '+bitexact', '-map_metadata', '-1', '-movflags', '+faststart', join(out, `city-${info.flight}.mp4`)]);
    // Contact sheet: the middle frame of each beat, in a grid three wide (two for four beats or fewer).
    const picks = [...new Set(info.beats.map((b) => b.frameAt))];
    const cols = picks.length <= 4 ? 2 : 3;
    const at = (n, size) => (n === 0 ? '0' : Array(n).fill(size).join('+')); // xstack positions are sums of the tile size
    const layout = picks.map((_, k) => `${at(k % cols, 'w0')}_${at(Math.floor(k / cols), 'h0')}`).join('|');
    const inputs = picks.flatMap((i) => ['-i', join(framesDir, `f${String(i).padStart(4, '0')}.png`)]);
    run(ffmpeg, ['-v', 'error', '-y', ...inputs, '-filter_complex', `${picks.map((_, k) => `[${k}:v]scale=640:-2[s${k}]`).join(';')};${picks.map((_, k) => `[s${k}]`).join('')}xstack=inputs=${picks.length}:layout=${layout}`, '-frames:v', '1', '-map_metadata', '-1', join(out, 'contact.png')]);
    console.log(`wrote ${join('out', `city-${info.flight}.mp4`)}, contact.png, beats.json, diag.json`);
  }
}

async function checkAll(code) {
  const a = await session(code);
  const { fps, beats } = a.info;
  const frames = [...new Set(beats.map((b) => b.frameAt))].sort((x, y) => x - y);
  const first = new Map();
  for (const i of frames) first.set(i, (await a.frame(i, fps)).sha);
  await a.close();
  let bad = 0;
  // Second pass: a fresh browser, frames in reverse order, each on its own fresh page clock.
  for (const i of [...frames].reverse()) {
    const c = await session(code);
    const again = (await c.frame(i, fps)).sha;
    await c.close();
    const same = again === first.get(i);
    if (!same) bad += 1;
    console.log(`frame ${String(i).padStart(4)}  ${first.get(i).slice(0, 16)}  ${again.slice(0, 16)}  ${same ? 'same' : 'DIFFERENT'}`);
  }
  console.log(bad === 0 ? `ok: ${frames.length} frames identical across two browsers and two orders` : `FAILED: ${bad} frame(s) differ`);
  return bad;
}

main().catch((e) => { console.error(e); process.exit(1); });
