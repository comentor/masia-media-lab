/**
 * Turn the recorder's frames and timeline into docs/demo.mp4 (H.264, no audio, faststart, at most 10 MiB) and
 * docs/demo.webp (a silent loop of about 10 seconds, at most 4 MiB).
 *
 *   node node_modules/tsx/dist/cli.mjs scripts/encode-demo.ts
 *
 * Waiting for the model is played 3x faster, each tool call is held long enough to read, the rest plays as recorded
 * (see demo-retime.ts). Needs ffmpeg on the PATH (FFMPEG=<path> to point elsewhere) and a Chromium-family browser to
 * draw the "sped up" badge.
 */
import { execFile } from 'node:child_process';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { chromium } from 'playwright-core';
import { PACKAGE_DIR } from '../src/config';
import { fastRanges, frameAt, planRetime, RETIME, sourceAt, videoTimeOf } from './demo-retime';
import { RUN_DIR, TIMELINE_FILE, type DemoTimeline } from './demo-shared';

const run = promisify(execFile);
const FFMPEG = process.env['FFMPEG'] ?? 'ffmpeg';
const FPS = 25;
const MP4_LIMIT = 10 * 1024 * 1024;
const WEBP_LIMIT = 4 * 1024 * 1024;
const DOCS = join(PACKAGE_DIR, 'docs');
const LOOP_SECONDS = 10;

async function ffmpeg(args: string[]): Promise<void> {
  try {
    await run(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-y', ...args], { maxBuffer: 1 << 24 });
  } catch (err) {
    throw new Error(`ffmpeg failed: ${(err as { stderr?: string }).stderr ?? String(err)}`);
  }
}

/** A small "sped up" pill, drawn by the browser so no font has to be found for ffmpeg. */
async function renderBadge(file: string, speed: number): Promise<void> {
  const browser = await chromium.launch({ channel: process.env['MML_BROWSER'] ?? 'msedge' });
  try {
    const page = await browser.newPage({ viewport: { width: 300, height: 80 } });
    await page.setContent(
      `<body style="margin:0;background:transparent"><div id="b" style="display:inline-block;margin:6px;padding:6px 14px;border-radius:999px;background:rgba(11,13,17,.88);border:1px solid #d97757;color:#f4d9cd;font:600 15px 'Segoe UI',system-ui,sans-serif;letter-spacing:.02em">waiting, sped up ${speed}x</div></body>`,
    );
    await page.locator('#b').screenshot({ path: file, omitBackground: true });
  } finally {
    await browser.close();
  }
}

async function main(): Promise<void> {
  const timeline = JSON.parse(await readFile(TIMELINE_FILE, 'utf8')) as DemoTimeline;
  await mkdir(DOCS, { recursive: true });

  const ready = timeline.marks.find((m) => m.kind === 'ready');
  if (!ready) throw new Error('The timeline has no `ready` mark: record again.');
  const marks = timeline.marks.filter((m) => m.t >= ready.t);
  const { pieces, seconds, squeeze } = planRetime(marks);
  console.log(`video: ${seconds.toFixed(1)} s from ${(marks[marks.length - 1]!.t - ready.t).toFixed(1)} s of recording (reading time x${squeeze.toFixed(2)})`);

  // one picture per output frame, written as a concat list that repeats pictures instead of copying them
  const total = Math.floor(seconds * FPS);
  const lines = ['ffconcat version 1.0'];
  let previous = -1;
  let held = 0;
  const flush = (): void => {
    if (previous >= 0) lines.push(`file 'frames/${String(previous).padStart(6, '0')}.jpg'`, `duration ${(held / FPS).toFixed(4)}`);
  };
  for (let k = 0; k < total; k++) {
    const index = frameAt(timeline.frames, sourceAt(pieces, k / FPS));
    if (index === previous) held++;
    else {
      flush();
      previous = index;
      held = 1;
    }
  }
  flush();
  lines.push(`file 'frames/${String(previous).padStart(6, '0')}.jpg'`);
  const list = join(RUN_DIR, 'frames.ffconcat');
  await writeFile(list, `${lines.join('\n')}\n`);

  const badge = join(RUN_DIR, 'badge.png');
  await renderBadge(badge, RETIME.speed);
  const enable = fastRanges(pieces)
    .map(([a, b]) => `between(t,${a.toFixed(3)},${b.toFixed(3)})`)
    .join('+');
  // the frames are full-range BT.601 JPEGs: convert to the limited-range BT.709 that players assume for HD
  const graph = `[0:v]fps=${FPS},scale=in_range=pc:out_range=tv:in_color_matrix=bt601:out_color_matrix=bt709,format=yuv420p[v];[1:v]format=rgba[b];[v][b]overlay=x=(W-w)/2:y=6:enable='${enable === '' ? '0' : enable}':format=auto,format=yuv420p`;

  const mp4 = join(DOCS, 'demo.mp4');
  let size = Infinity;
  for (const crf of [21, 23, 25, 27, 29]) {
    await ffmpeg(['-f', 'concat', '-safe', '0', '-i', list, '-i', badge, '-filter_complex', graph, '-an', '-c:v', 'libx264', '-preset', 'slow', '-crf', String(crf), '-profile:v', 'high', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv', '-movflags', '+faststart', mp4]);
    size = (await stat(mp4)).size;
    console.log(`demo.mp4 at crf ${crf}: ${(size / 1024 / 1024).toFixed(2)} MiB`);
    if (size <= MP4_LIMIT * 0.95) break;
  }
  if (size > MP4_LIMIT) throw new Error('demo.mp4 is over 10 MiB even at the lowest quality tried.');

  // the loop: the ten seconds that show the most change, starting a second before a tool call lands (an applied edit counts double)
  const entries = marks.filter((m) => m.kind === 'entry').map((m) => ({ t: videoTimeOf(pieces, m.t), weight: m.tool?.includes('renumber') || m.tool?.includes('split') || m.tool?.includes('order') || m.tool?.includes('scene_set') ? 2 : 1 }));
  const worth = (from: number): number => entries.filter((e) => e.t >= from + 0.5 && e.t < from + LOOP_SECONDS - 1).reduce((sum, e) => sum + e.weight, 0);
  const candidates = entries.map((e) => Math.max(0, Math.min(e.t - 1, seconds - LOOP_SECONDS)));
  const loopFrom = candidates.reduce((best, c) => (worth(c) > worth(best) ? c : best), candidates[0] ?? 0);
  console.log(`loop from ${loopFrom.toFixed(1)} s, weight ${worth(loopFrom)}`);
  const webp = join(DOCS, 'demo.webp');
  let ok = false;
  for (const [width, quality, rate] of [[1100, 80, 12], [1000, 72, 12], [900, 65, 10], [800, 55, 10], [720, 45, 8]] as const) {
    // -q:v, not -quality: ffmpeg's libwebp ignores the latter when it is passed to the animated encoder
    await ffmpeg(['-ss', loopFrom.toFixed(3), '-t', String(LOOP_SECONDS), '-i', mp4, '-an', '-vf', `fps=${rate},scale=${width}:-1:flags=lanczos`, '-c:v', 'libwebp_anim', '-q:v', String(quality), '-compression_level', '6', '-loop', '0', webp]);
    const bytes = (await stat(webp)).size;
    console.log(`demo.webp ${width}px q${quality} ${rate} fps: ${(bytes / 1024 / 1024).toFixed(2)} MiB`);
    if (bytes <= WEBP_LIMIT * 0.95) {
      ok = true;
      break;
    }
  }
  if (!ok) throw new Error('demo.webp is over 4 MiB even at the lowest quality tried.');

  const probe = await run('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_name,width,height,r_frame_rate:format=duration,size', '-of', 'default=nw=1', mp4]);
  console.log(probe.stdout.trim());
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
