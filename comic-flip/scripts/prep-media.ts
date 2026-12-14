/**
 * Make the media of the comic-flip package from the published film: the first and the last frame of scene 10, cut into the
 * page, the seven panels before and after, the page geometry, the word tables of the three narrations, the pieces mask, and
 * `artifacts.json` with the sha256 and size of every file.
 *
 *   node --experimental-strip-types scripts/prep-media.ts --ffmpeg <ffmpeg> --video <cut-en mp4, path or URL> \
 *     --sidecars <dir with cut-en.json, cut-ua.json, cut-de.json>
 *
 * The video is the English cut, `https://media.masia.to/landing-video/story/cut-en.2026-11-21c.1080p.mp4`; scene 10 starts at
 * 196.700 s and its last frame is at 221.533 s (60 fps). The sidecars are the `.json` files next to each cut. The frames are
 * pulled as lossless PNG and cropped by ffmpeg, so no pixel is re-encoded on the way.
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { decodePng, encodePng } from '@masia-media-lab/gen';
import { FILM_FILE, type Artifact } from '../src/artifacts.ts';
import { parseLayout, type Layout } from '../src/layout.ts';
import { PANEL_IDS } from '../src/params.ts';
import { piecesMask, prepareComicFlip, type ComicFlipInputs } from '../src/scene.ts';

const arg = (name: string, fallback?: string): string => {
  const i = process.argv.indexOf(`--${name}`);
  const v = i >= 0 ? process.argv[i + 1] : fallback;
  if (v === undefined) throw new Error(`prep-media: --${name} is required`);
  return v;
};

const PKG = resolve(import.meta.dirname, '..');
const MEDIA = join(PKG, 'media');
const VIDEO_URL = 'https://media.masia.to/landing-video/story/cut-en.2026-11-21c.1080p.mp4';
const SIDECAR_URL = (l: string): string => `https://media.masia.to/landing-video/story/cut-${l}.2026-11-21c.json`;
const SCENE_START_S = 196.7;
const SCENE_LAST_S = 221.533;
/** Scene 10 is the tenth page of each cut's sidecar. */
const PAGE = 9;

/** The page of the film (design px 1920x1080): three rows of panels, Masia's box in the middle of the middle row. */
const PANELS = [
  { id: 's1', tier: 0, w: 0.31, from: 'left' }, { id: 's2', tier: 0, w: 0.37, from: 'right' }, { id: 's3', tier: 0, w: 0.32, from: 'right' },
  { id: 's4', tier: 1, w: 1, from: 'left' }, { id: 's5', tier: 1, w: 1, from: 'right' },
  { id: 's6', tier: 2, w: 0.44, from: 'left' }, { id: 's7', tier: 2, w: 0.56, from: 'right' },
] as const;

type R = { x: number; y: number; w: number; h: number };

function geometry(): Layout {
  const W = 1920, H = 1080, gutterX = 16, gutterY = 12, inset = 11;
  const page = { left: 20, right: 1900, top: 14, bottom: 1066 };
  const tiers = [0.92, 1.16, 0.92];
  const snapRect = (x: number, y: number, w: number, h: number): R => {
    const r = { x: Math.round(x), y: Math.round(y), w: 0, h: 0 };
    r.w = Math.round(x + w) - r.x;
    r.h = Math.round(y + h) - r.y;
    return r;
  };
  const inner = (r: R): R => ({ x: r.x + inset, y: r.y + inset, w: r.w - 2 * inset, h: r.h - 2 * inset });
  const side = H / 3;
  const seat = { x: W / 2 - side / 2, y: H / 2 - side / 2, w: side, h: side };
  const avail = page.bottom - page.top - 2 * gutterY;
  const rects: R[] = [];
  let hole: R = { x: 0, y: 0, w: 0, h: 0 };
  let y = page.top;
  tiers.forEach((tw, k) => {
    const h = (avail * tw) / 3;
    const ps = PANELS.map((p, i) => ({ p, i })).filter((q) => q.p.tier === k);
    const cols: { x: number; w: number; ps: typeof ps }[] = [];
    if (k === 1) {
      hole = { x: seat.x - 16, y, w: seat.w + 32, h };
      const rx = hole.x + hole.w + 16;
      cols.push({ x: page.left, w: hole.x - 16 - page.left, ps: ps.filter((q) => q.p.from === 'left') });
      cols.push({ x: rx, w: page.right - rx, ps: ps.filter((q) => q.p.from === 'right') });
    } else cols.push({ x: page.left, w: page.right - page.left, ps });
    for (const col of cols) {
      const ws = col.ps.reduce((s, q) => s + q.p.w, 0);
      const aw = col.w - (col.ps.length - 1) * gutterX;
      let x = col.x;
      for (const { p, i } of col.ps) {
        const w = (aw * p.w) / ws;
        rects[i] = snapRect(x, y, w, h);
        x += w + gutterX;
      }
    }
    y += h + gutterY;
  });
  const masiaPanel = snapRect(hole.x, hole.y, hole.w, hole.h);
  return parseLayout({
    frame: { w: W, h: H },
    masia: { box: snapRect(seat.x, seat.y, seat.w, seat.h), panel: masiaPanel, window: inner(masiaPanel) },
    panels: PANEL_IDS.map((id, i) => ({ id, before: `before-${id}`, after: `after-${id}`, rect: rects[i], window: inner(rects[i] as R) })),
  });
}

const ffmpeg = arg('ffmpeg', 'ffmpeg');
const run = (args: string[]): void => {
  const r = spawnSync(ffmpeg, ['-v', 'error', '-y', ...args], { stdio: ['ignore', 'inherit', 'inherit'] });
  if (r.status !== 0) throw new Error(`ffmpeg ${args.join(' ')} failed`);
};

mkdirSync(MEDIA, { recursive: true });
const video = arg('video', VIDEO_URL);
const sidecars = arg('sidecars');
const tmp = join(MEDIA, '.frames');
mkdirSync(tmp, { recursive: true });
const frame0 = join(tmp, 'first.png');
const last = join(tmp, 'last.png');
run(['-ss', SCENE_START_S.toFixed(3), '-i', video, '-frames:v', '1', '-pix_fmt', 'rgb24', frame0]);
run(['-ss', SCENE_LAST_S.toFixed(3), '-i', video, '-frames:v', '1', '-pix_fmt', 'rgb24', last]);

const layout = geometry();
writeFileSync(join(MEDIA, 'layout.json'), `${JSON.stringify(layout, null, 1)}\n`);
run(['-i', frame0, '-pix_fmt', 'rgb24', join(MEDIA, 'page-before.png')]);
for (const p of layout.panels) {
  const crop = `crop=${p.window.w}:${p.window.h}:${p.window.x}:${p.window.y}`;
  run(['-i', frame0, '-vf', crop, '-pix_fmt', 'rgb24', join(MEDIA, `before-${p.id}.png`)]);
  run(['-i', last, '-vf', crop, '-pix_fmt', 'rgb24', join(MEDIA, `after-${p.id}.png`)]);
}
const LANG_FILE = { en: 'en', uk: 'ua', de: 'de' } as const;
for (const [lang, file] of Object.entries(LANG_FILE)) {
  const cut = JSON.parse(readFileSync(join(sidecars, `cut-${file}.json`), 'utf8')) as { pages: { blockId: string; pageMs: number; words: unknown[] }[] };
  const page = cut.pages[PAGE];
  if (!page) throw new Error(`cut-${file}.json has no page ${PAGE + 1}`);
  const table = { lang, source: SIDECAR_URL(file), page: page.blockId, durMs: page.pageMs, words: page.words };
  writeFileSync(join(MEDIA, `words-${lang}.json`), `${JSON.stringify(table, null, 1)}\n`);
}

// the pieces mask: what the film's knobs cut out of these pictures
const png = (f: string) => decodePng(new Uint8Array(readFileSync(join(MEDIA, f))));
const inputs: ComicFlipInputs = {
  images: Object.fromEntries([['page-before', png('page-before.png')], ...layout.panels.flatMap((p) => [[p.before, png(`${p.before}.png`)], [p.after, png(`${p.after}.png`)]])]),
  json: { layout, 'words-en': JSON.parse(readFileSync(join(MEDIA, 'words-en.json'), 'utf8')) },
};
const mask = piecesMask(prepareComicFlip(inputs, {}));
writeFileSync(join(MEDIA, 'pieces.png'), encodePng({ width: mask.width, height: mask.height, data: new Uint8Array(mask.data) }));

// the list
const rel = (f: string): string => `../../comic-flip/media/${f}`;
const file = (f: string): { src: string; sha256: string; bytes: number } => {
  const b = readFileSync(join(MEDIA, f));
  return { src: rel(f), sha256: createHash('sha256').update(b).digest('hex'), bytes: statSync(join(MEDIA, f)).size };
};
const videoSha = video.startsWith('http') ? undefined : createHash('sha256').update(readFileSync(video)).digest('hex');
const artifacts: Artifact[] = [
  { id: 'comic-flip', kind: 'engine', title: 'Comic-flip engine', src: '../../comic-flip/src/index.ts', note: 'generator "comic-flip"; knobs: comic-flip/src/params.ts' },
  { id: 'page-before', kind: 'image', title: 'The page at frame 0, before any flip', ...file('page-before.png'), note: `cut-en at ${SCENE_START_S.toFixed(3)} s` },
  { id: 'layout', kind: 'data', title: 'Page geometry: panel frames and picture windows, Masia box', ...file('layout.json') },
  ...layout.panels.flatMap((p): Artifact[] => [
    { id: p.before, kind: 'image', title: `Panel ${p.id} before`, ...file(`${p.before}.png`), note: 'crop of page-before at the panel window' },
    { id: p.after, kind: 'image', title: `Panel ${p.id} after`, ...file(`${p.after}.png`), note: `cut-en at ${SCENE_LAST_S.toFixed(3)} s, the panel window` },
  ]),
  { id: 'pieces', kind: 'image', title: 'Pieces mask: one colour per Gosper-island piece, still pieces dimmed', ...file('pieces.png'), note: 'made from the default knobs; the engine does not read it' },
  ...(['en', 'uk', 'de'] as const).map((l): Artifact => ({ id: `words-${l}`, kind: 'data', title: `Narration words of scene 10 (${l})`, ...file(`words-${l}.json`), note: SIDECAR_URL(LANG_FILE[l]) })),
  { id: 'source-video', kind: 'video', title: 'The published English cut the frames come from', src: VIDEO_URL, ...(videoSha ? { sha256: videoSha, bytes: statSync(video).size } : {}), note: `scene 10 = ${SCENE_START_S.toFixed(3)} s .. ${SCENE_LAST_S.toFixed(3)} s` },
];
writeFileSync(join(PKG, 'artifacts.json'), `${JSON.stringify(artifacts, null, 1)}\n`);
console.log(`prep-media: ${artifacts.length} artifacts, film file ${FILM_FILE}`);
