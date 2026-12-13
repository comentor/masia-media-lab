/**
 * Make the media of the papyrus package and `artifacts.json`:
 * - `start-frame.png`: the last frame of scene 10 as the comic-flip engine draws it with the film's knobs (so the seam is exact);
 * - `background.png`: the night background of the film (stars, Earth, dandelion), composed from the public layers of
 *   `https://media.masia.to/universe/l1/` (home20, night), the centre 1920x1080 of their 2400x1350;
 * - `sheet.png`: the open cosmic sheet, cut out of the published English cut the moment it is fully open (scene 11 at 10.98 s);
 * - `glyph-atlas.png` + `glyphs.json`: the stone letters, Shantell Sans (SIL Open Font License) drawn by ffmpeg;
 * - `teyahedron12-lo.glb`: the letter stone, from `https://media.masia.to/universe/gosper/2026-10-19/`;
 * - `words-<lang>.json` and `texts.json`: the narration of scene 11 from each cut's sidecar.
 *
 *   tsx scripts/prep-media.ts --ffmpeg <ffmpeg> --video <cut-en mp4> --sidecars <dir with cut-en/ua/de.json> \
 *     --glb <teyahedron12-lo.glb> --font-latin <shantell-sans-latin.woff2> --font-cyrillic <shantell-sans-cyrillic.woff2>
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { lastFrameSec, parseLayout, prepareComicFlip, renderComicFlip, type ComicFlipInputs } from '@masia-media-lab/comic-flip';
import { decodePng, encodePng } from '@masia-media-lab/gen';
import { FILM_FILE, type Artifact } from '../src/artifacts.ts';
import { SHEET_EDGE_PX, type GlyphMap } from '../src/scene.ts';
import { PAPYRUS_DEFAULTS } from '../src/params.ts';

const arg = (name: string, fallback?: string): string => {
  const i = process.argv.indexOf(`--${name}`);
  const v = i >= 0 ? process.argv[i + 1] : fallback;
  if (v === undefined) throw new Error(`prep-media: --${name} is required`);
  return v;
};

const PKG = resolve(import.meta.dirname, '..');
const MEDIA = join(PKG, 'media');
const COMIC = resolve(PKG, '../comic-flip/media');
const VIDEO_URL = 'https://media.masia.to/landing-video/story/cut-en.2026-11-21c.1080p.mp4';
const SIDECAR_URL = (l: string): string => `https://media.masia.to/landing-video/story/cut-${l}.2026-11-21c.json`;
const GLB_URL = 'https://media.masia.to/universe/gosper/2026-10-19/teyahedron12-lo.glb';
const BG_BASE = 'https://media.masia.to/';
const BG_MANIFEST = 'universe/l1/manifest.json';
const SCENE_START_S = 221.56;
const SHEET_AT_S = 10.98;
/** Scene 11 is the eleventh page of each cut's sidecar. */
const PAGE = 10;
const CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÜ0123456789АБВГҐДЕЄЖЗИІЇЙКЛМНОПРСТУФХЦЧШЩЬЮЯ';
const CELL = 96;
const COLS = 12;

const ffmpeg = arg('ffmpeg', 'ffmpeg');
const run = (args: string[]): void => {
  const r = spawnSync(ffmpeg, ['-v', 'error', '-y', ...args], { stdio: ['ignore', 'inherit', 'inherit'] });
  if (r.status !== 0) throw new Error(`ffmpeg ${args.join(' ')} failed`);
};
const png = (f: string) => decodePng(new Uint8Array(readFileSync(f)));

mkdirSync(MEDIA, { recursive: true });
const tmp = join(MEDIA, '.tmp');
mkdirSync(tmp, { recursive: true });

// 1. the start frame: comic-flip's last frame with the film's knobs
{
  const layout = parseLayout(JSON.parse(readFileSync(join(COMIC, 'layout.json'), 'utf8')));
  const inputs: ComicFlipInputs = {
    images: Object.fromEntries([['page-before', png(join(COMIC, 'page-before.png'))], ...layout.panels.flatMap((p) => [[p.before, png(join(COMIC, `${p.before}.png`))], [p.after, png(join(COMIC, `${p.after}.png`))]])]),
    json: { layout, 'words-en': JSON.parse(readFileSync(join(COMIC, 'words-en.json'), 'utf8')) },
  };
  const prep = prepareComicFlip(inputs, {});
  const last = renderComicFlip(prep, lastFrameSec(prep));
  writeFileSync(join(tmp, 'last.png'), encodePng({ width: last.width, height: last.height, data: new Uint8Array(last.data) }));
  run(['-i', join(tmp, 'last.png'), '-pix_fmt', 'rgb24', join(MEDIA, 'start-frame.png')]);
}

// 2. the background: stars, Earth, dandelion (night), centre crop
{
  const res = await fetch(BG_BASE + BG_MANIFEST);
  const manifest = (await res.json()) as { home: string; levels: { id: string; layers: { name: string; state: string; webp: string; px: { w: number; h: number } }[] }[] };
  const level = manifest.levels.find((l) => l.id === manifest.home);
  if (!level) throw new Error('background: no home level in the manifest');
  const files: string[] = [];
  for (const name of ['stars', 'earth', 'dandelion']) {
    const layer = level.layers.find((l) => l.name === name && l.state === 'night');
    if (!layer) throw new Error(`background: no night layer "${name}"`);
    const f = join(tmp, `${name}.webp`);
    writeFileSync(f, new Uint8Array(await (await fetch(BG_BASE + layer.webp)).arrayBuffer()));
    files.push(f);
  }
  run([
    '-f', 'lavfi', '-i', 'color=c=0x04060c:s=2400x1350', ...files.flatMap((f) => ['-i', f]),
    '-filter_complex', '[0][1]overlay=format=auto[a];[a][2]overlay=format=auto[b];[b][3]overlay=format=auto,crop=1920:1080:240:135,format=rgb24',
    '-frames:v', '1', join(MEDIA, 'background.png'),
  ]);
}

// 3. the open sheet, cut out of the film
{
  const video = arg('video', VIDEO_URL);
  const p = PAPYRUS_DEFAULTS;
  const x = p['papyrus.xLeftOpen'];
  const y = p['papyrus.yTop'] - SHEET_EDGE_PX;
  const w = p['papyrus.xRightOpen'] - x;
  const h = p['papyrus.yBottom'] - p['papyrus.yTop'] + 2 * SHEET_EDGE_PX;
  run(['-ss', (SCENE_START_S + SHEET_AT_S).toFixed(3), '-i', video, '-frames:v', '1', '-vf', `crop=${w}:${h}:${x}:${y}`, '-pix_fmt', 'rgb24', join(MEDIA, 'sheet.png')]);
}

// 4. the glyph atlas
{
  const latin = arg('font-latin');
  const cyr = arg('font-cyrillic');
  const rows = Math.ceil([...CHARS].length / COLS);
  const draws = [...CHARS].map((ch, i) => {
    const font = /[А-ЯҐЄІЇ]/.test(ch) ? cyr : latin;
    const X = (i % COLS) * CELL;
    const Y = Math.floor(i / COLS) * CELL;
    return `drawtext=fontfile=${font}:text='${ch}':fontsize=${Math.round(CELL * 0.8)}:fontcolor=white:borderw=3:bordercolor=white:x=${X}+(${CELL}-text_w)/2:y=${Y}+(${CELL}-${Math.round(CELL * 0.8 * 0.7)})/2`;
  });
  run(['-f', 'lavfi', '-i', `color=c=black:s=${COLS * CELL}x${rows * CELL}`, '-vf', `${draws.join(',')},format=gray`, '-frames:v', '1', join(MEDIA, 'glyph-atlas.png')]);
  const map: GlyphMap = { image: 'glyph-atlas', cell: CELL, cols: COLS, chars: CHARS, font: 'Shantell Sans (SIL Open Font License 1.1), white on black, 3 px border' };
  writeFileSync(join(MEDIA, 'glyphs.json'), `${JSON.stringify(map, null, 1)}\n`);
}

// 5. the stone, 6. the narration
copyFileSync(arg('glb'), join(MEDIA, 'teyahedron12-lo.glb'));
const LANG_FILE = { en: 'en', uk: 'ua', de: 'de' } as const;
const texts: Record<string, { narration: string; phrase: string }> = {};
for (const [lang, file] of Object.entries(LANG_FILE)) {
  const cut = JSON.parse(readFileSync(join(arg('sidecars'), `cut-${file}.json`), 'utf8')) as { pages: { blockId: string; pageMs: number; words: { text: string }[] }[] };
  const page = cut.pages[PAGE];
  if (!page) throw new Error(`cut-${file}.json has no page ${PAGE + 1}`);
  writeFileSync(join(MEDIA, `words-${lang}.json`), `${JSON.stringify({ lang, source: SIDECAR_URL(file), page: page.blockId, durMs: page.pageMs, words: page.words }, null, 1)}\n`);
  texts[lang] = { narration: page.words.map((w) => w.text).join(' '), phrase: PAPYRUS_DEFAULTS[`text.${lang as 'en'}`] };
}
writeFileSync(join(MEDIA, 'texts.json'), `${JSON.stringify(texts, null, 1)}\n`);
rmSync(tmp, { recursive: true, force: true });

// the list
const rel = (f: string): string => `../../papyrus/media/${f}`;
const file = (f: string): { src: string; sha256: string; bytes: number } => {
  const b = readFileSync(join(MEDIA, f));
  return { src: rel(f), sha256: createHash('sha256').update(b).digest('hex'), bytes: statSync(join(MEDIA, f)).size };
};
const artifacts: Artifact[] = [
  { id: 'papyrus', kind: 'engine', title: 'Papyrus engine', src: '../../papyrus/src/index.ts', note: 'generator "papyrus"; knobs: papyrus/src/params.ts' },
  { id: 'start-frame', kind: 'image', title: 'Frame 0: the last frame of scene 10', ...file('start-frame.png'), note: 'comic-flip with the film knobs at t = durMs - 1 ms' },
  { id: 'background', kind: 'image', title: 'Night background: stars, Earth, dandelion', ...file('background.png'), note: `${BG_BASE}${BG_MANIFEST} (home20, night), centre 1920x1080` },
  { id: 'sheet', kind: 'texture', title: 'The open cosmic sheet with its torn glowing edges', ...file('sheet.png'), note: `cut-en at ${(SCENE_START_S + SHEET_AT_S).toFixed(3)} s, the open sheet ±${SHEET_EDGE_PX} px` },
  { id: 'glyph-atlas', kind: 'texture', title: 'Stone letters, one per cell', ...file('glyph-atlas.png'), note: 'Shantell Sans, SIL Open Font License 1.1' },
  { id: 'glyphs', kind: 'data', title: 'Glyph atlas map: cell size, columns, characters', ...file('glyphs.json') },
  { id: 'stone-geometry', kind: 'model', title: 'The twelve-faced letter stone', ...file('teyahedron12-lo.glb'), note: GLB_URL },
  { id: 'texts', kind: 'data', title: 'Scene 11 narration and the stone phrase per language', ...file('texts.json') },
  ...(['en', 'uk', 'de'] as const).map((l): Artifact => ({ id: `words-${l}`, kind: 'data', title: `Narration words of scene 11 (${l})`, ...file(`words-${l}.json`), note: SIDECAR_URL(LANG_FILE[l]) })),
  { id: 'source-video', kind: 'video', title: 'The published English cut the sheet comes from', src: VIDEO_URL, note: `scene 11 = ${SCENE_START_S.toFixed(3)} s .. 248.620 s` },
];
writeFileSync(join(PKG, 'artifacts.json'), `${JSON.stringify(artifacts, null, 1)}\n`);
console.log(`prep-media: ${artifacts.length} artifacts, film file ${FILM_FILE}`);
