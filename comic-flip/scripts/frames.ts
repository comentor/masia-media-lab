/**
 * A contact sheet of the scene: frames at the given seconds, drawn in node by the engine, tiled by ffmpeg.
 *
 *   tsx scripts/frames.ts --ffmpeg <ffmpeg> --out <dir> [--lang en] [--at 0,9.1,10.9,...] [--width 1024]
 *
 * Writes `<out>/comic-flip-<lang>-<t>.png` per frame and `<out>/comic-flip-<lang>-sheet.jpg` (4 columns, `--width` px wide).
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { decodePng, encodePng } from '@masia-media-lab/gen';
import { parseLayout } from '../src/layout.ts';
import { LANGS, type Lang } from '../src/params.ts';
import { prepareComicFlip, renderComicFlip, type ComicFlipInputs } from '../src/scene.ts';

const arg = (name: string, fallback: string): string => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] !== undefined ? (process.argv[i + 1] as string) : fallback;
};
const PKG = resolve(import.meta.dirname, '..');
const media = (f: string): string => join(PKG, 'media', f);
const lang = arg('lang', 'en') as Lang;
if (!LANGS.includes(lang)) throw new Error(`frames: no word table for "${lang}"`);
const out = resolve(arg('out', join(PKG, 'dist/frames')));
const ffmpeg = arg('ffmpeg', 'ffmpeg');
const width = Number(arg('width', '1024'));
const DEFAULT_AT: Record<Lang, string> = {
  en: '0,9.1,10.9,12.3,13.4,14.0,16.2,24.859',
  uk: '0,10.4,12.7,15.7,19.5,21.0,22.5,25.059',
  de: '0,7.5,8.7,9.9,10.8,11.4,13.8,22.12',
};
const at = arg('at', DEFAULT_AT[lang]).split(',').map(Number);

const png = (f: string) => decodePng(new Uint8Array(readFileSync(media(f))));
const layoutRaw = JSON.parse(readFileSync(media('layout.json'), 'utf8'));
const layout = parseLayout(layoutRaw);
const words = JSON.parse(readFileSync(media(`words-${lang}.json`), 'utf8')) as { durMs: number };
const inputs: ComicFlipInputs = {
  images: Object.fromEntries([['page-before', png('page-before.png')], ...layout.panels.flatMap((p) => [[p.before, png(`${p.before}.png`)], [p.after, png(`${p.after}.png`)]])]),
  json: { layout: layoutRaw, [`words-${lang}`]: words },
};
const prep = prepareComicFlip(inputs, { lang, durMs: words.durMs });
mkdirSync(out, { recursive: true });
const files = at.map((t) => {
  const f = renderComicFlip(prep, t);
  const name = join(out, `comic-flip-${lang}-${t.toFixed(3)}.png`);
  writeFileSync(name, encodePng({ width: f.width, height: f.height, data: new Uint8Array(f.data) }));
  return name;
});
const cols = 4;
const cell = Math.floor(width / cols);
const sheet = join(out, `comic-flip-${lang}-sheet.jpg`);
const layoutStr = files.map((_, i) => `${i % cols === 0 ? '0' : Array.from({ length: i % cols }, () => 'w0').join('+')}_${Math.floor(i / cols) === 0 ? '0' : Array.from({ length: Math.floor(i / cols) }, () => 'h0').join('+')}`).join('|');
const graph = files.map((_, i) => `[${i}:v]scale=${cell}:-2[v${i}]`).join(';') + `;${files.map((_, i) => `[v${i}]`).join('')}xstack=inputs=${files.length}:layout=${layoutStr}[s]`;
const r = spawnSync(ffmpeg, ['-v', 'error', '-y', ...files.flatMap((f) => ['-i', f]), '-filter_complex', graph, '-map', '[s]', '-frames:v', '1', '-q:v', '3', sheet], { stdio: 'inherit' });
if (r.status !== 0) throw new Error('frames: ffmpeg failed');
console.log(`frames: ${files.length} frames, sheet ${sheet}`);
