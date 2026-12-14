#!/usr/bin/env node
// Rebuilds examples/lore-film/media (trailer, README loop, 12 stills) from the published cut.
// Needs ffmpeg + ffprobe on PATH and Node >= 22. No npm dependencies.
//
//   node examples/lore-film/scripts/make-media.mjs fetch   [--dir .cache]
//   node examples/lore-film/scripts/make-media.mjs trailer [--cut FILE] [--out examples/lore-film/media/trailer.mp4] [--kbps 1350]
//   node examples/lore-film/scripts/make-media.mjs preview [--cut FILE] [--out examples/lore-film/media/trailer-preview.webp]
//   node examples/lore-film/scripts/make-media.mjs stills  [--cut FILE] [--out examples/lore-film/media] [--only 7,12]
//
// The encodes are heavy (a 1080p60 source is decoded several times); on a shared machine run them under
// whatever lock you use for ffmpeg.
import { spawnSync } from 'node:child_process';
import { createWriteStream, mkdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

const HERE = dirname(fileURLToPath(import.meta.url));
const FILM = resolve(HERE, '..');
const DATA = join(FILM, 'data');
const CUT_URL = 'https://media.masia.to/landing-video/story/cut-en.2026-11-21c.1080p.mp4';
const SIDECAR_URL = 'https://media.masia.to/landing-video/story/cut-en.2026-11-21c.json';

const [, , cmd = 'help', ...rest] = process.argv;
const args = Object.fromEntries(
  rest.flatMap((a, i, all) => (a.startsWith('--') ? [[a.slice(2), all[i + 1] && !all[i + 1].startsWith('--') ? all[i + 1] : true]] : [])),
);
const cutPath = () => resolve(String(args.cut ?? join(FILM, '.cache', 'cut-en.2026-11-21c.1080p.mp4')));
const readJson = (name) => JSON.parse(readFileSync(join(DATA, name), 'utf8'));

function ff(argv, label) {
  const r = spawnSync('ffmpeg', ['-hide_banner', '-v', 'error', '-y', ...argv], { stdio: ['ignore', 'inherit', 'inherit'] });
  if (r.status !== 0) throw new Error(`ffmpeg failed (${label})`);
}

/** Filter graph that cuts N inputs and joins them with video dissolves + audio cross-fades. */
export function joinGraph(durations, xf, { withAudio }) {
  const parts = [];
  durations.forEach((_, i) => {
    parts.push(`[${i}:v]fps=30,scale=1280:720:flags=lanczos,setsar=1,format=yuv420p[v${i}]`);
    if (withAudio) parts.push(`[${i}:a]aresample=48000,aformat=channel_layouts=stereo[a${i}]`);
  });
  let acc = durations[0];
  let vPrev = 'v0';
  let aPrev = 'a0';
  for (let i = 1; i < durations.length; i++) {
    const offset = +(acc - xf).toFixed(3);
    parts.push(`[${vPrev}][v${i}]xfade=transition=fade:duration=${xf}:offset=${offset}[vx${i}]`);
    vPrev = `vx${i}`;
    if (withAudio) {
      parts.push(`[${aPrev}][a${i}]acrossfade=d=${xf}:c1=tri:c2=tri[ax${i}]`);
      aPrev = `ax${i}`;
    }
    acc = +(acc + durations[i] - xf).toFixed(3);
  }
  return { graph: parts.join(';'), v: vPrev, a: withAudio ? aPrev : null, total: acc };
}

async function download(url, to) {
  mkdirSync(dirname(to), { recursive: true });
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  await pipeline(Readable.fromWeb(res.body), createWriteStream(to));
  console.log(`fetched ${to} (${(statSync(to).size / 1e6).toFixed(1)} MB)`);
}

async function fetchCut() {
  const dir = resolve(String(args.dir ?? join(FILM, '.cache')));
  await download(CUT_URL, join(dir, 'cut-en.2026-11-21c.1080p.mp4'));
  await download(SIDECAR_URL, join(dir, 'cut-en.2026-11-21c.json'));
}

function trailer() {
  const { segments, crossfadeSec } = readJson('trailer-segments.json');
  const cut = cutPath();
  const out = resolve(String(args.out ?? join(FILM, 'media', 'trailer.mp4')));
  const kbps = Number(args.kbps ?? 1350);
  const tmp = join(dirname(out), '.trailer-work');
  mkdirSync(tmp, { recursive: true });
  const inputs = segments.flatMap((s) => ['-ss', String(s.start), '-t', String(+(s.end - s.start).toFixed(3)), '-i', cut]);
  const { graph, v, a, total } = joinGraph(segments.map((s) => s.end - s.start), crossfadeSec, { withAudio: true });
  const mezz = join(tmp, 'mezzanine.mkv');
  // Stage A: cut + join into a near-lossless mezzanine (720p30, FLAC).
  ff([...inputs, '-filter_complex', graph, '-map', `[${v}]`, '-map', `[${a}]`, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '8', '-c:a', 'flac', mezz], 'trailer stage A');
  // Stage B: two-pass x264 at a fixed budget so the file lands under 10 MB, AAC 96 kbps, faststart.
  const common = ['-i', mezz, '-c:v', 'libx264', '-preset', 'slow', '-profile:v', 'high', '-pix_fmt', 'yuv420p', '-b:v', `${kbps}k`, '-maxrate', `${Math.round(kbps * 1.6)}k`, '-bufsize', `${kbps * 3}k`, '-g', '60', '-passlogfile', join(tmp, 'x264')];
  ff([...common, '-pass', '1', '-an', '-f', 'null', '-'], 'trailer pass 1');
  ff([...common, '-pass', '2', '-c:a', 'aac', '-b:a', '96k', '-ar', '48000', '-map_metadata', '-1', '-movflags', '+faststart', out], 'trailer pass 2');
  rmSync(tmp, { recursive: true, force: true });
  console.log(`trailer ${out}: ${(statSync(out).size / 1e6).toFixed(2)} MB, ~${total.toFixed(1)} s`);
}

function preview() {
  const { clips, crossfadeSec } = readJson('preview-clips.json');
  const cut = cutPath();
  const out = resolve(String(args.out ?? join(FILM, 'media', 'trailer-preview.webp')));
  const inputs = clips.flatMap((c) => ['-ss', String(c.start), '-t', String(c.dur), '-i', cut]);
  const { graph, v, total } = joinGraph(clips.map((c) => c.dur), crossfadeSec, { withAudio: false });
  // 15 fps, 800 px wide: a looping animated WebP, silent, for inline display in a README.
  const small = `${graph};[${v}]fps=15,scale=800:-2:flags=lanczos[o]`;
  ff([...inputs, '-filter_complex', small, '-map', '[o]', '-c:v', 'libwebp_anim', '-quality', String(args.quality ?? 75), '-compression_level', '6', '-loop', '0', '-an', out], 'preview');
  console.log(`preview ${out}: ${(statSync(out).size / 1e6).toFixed(2)} MB, ~${total.toFixed(1)} s`);
}

function stills() {
  const only = args.only ? new Set(String(args.only).split(',').map(Number)) : null;
  const list = readJson('stills.json').stills.filter((s) => !only || only.has(s.scene));
  const cut = cutPath();
  const outDir = resolve(String(args.out ?? join(FILM, 'media')));
  mkdirSync(outDir, { recursive: true });
  for (const s of list) {
    const file = join(outDir, `scene-${String(s.scene).padStart(2, '0')}.jpg`);
    // Lowest JPEG quantiser (best quality) that still fits the 150 KB budget.
    for (let q = 2; q <= 18; q++) {
      ff(['-ss', String(s.t), '-i', cut, '-frames:v', '1', '-vf', 'scale=1280:-2:flags=lanczos', '-q:v', String(q), '-map_metadata', '-1', '-fflags', '+bitexact', file], `still ${s.scene}`);
      if (statSync(file).size <= 150 * 1024) break;
    }
    console.log(`${file}: ${(statSync(file).size / 1024).toFixed(0)} KiB at t=${s.t}s`);
  }
}

const commands = { fetch: fetchCut, trailer, preview, stills };
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (!commands[cmd]) {
    console.log('usage: make-media.mjs fetch|trailer|preview|stills [--cut FILE] [--out PATH]');
    process.exit(cmd === 'help' ? 0 : 1);
  }
  await commands[cmd]();
}
