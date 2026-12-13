/**
 * A contact sheet of the scene: frames at the given seconds, drawn in node by the engine, tiled by ffmpeg.
 *
 *   tsx scripts/frames.ts --ffmpeg <ffmpeg> --out <dir> [--lang en] [--at 0,2.2,...] [--width 1024]
 *
 * Writes `<out>/papyrus-<lang>-<t>.png` per frame and `<out>/papyrus-<lang>-sheet.jpg` (4 columns, `--width` px wide).
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { encodePng } from '@masia-media-lab/gen';
import { LANGS, type Lang } from '../src/params.ts';
import { preparePapyrus, renderPapyrus } from '../src/scene.ts';
import { loadInputs, PKG } from './inputs.ts';

const arg = (name: string, fallback: string): string => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] !== undefined ? (process.argv[i + 1] as string) : fallback;
};
const lang = arg('lang', 'en') as Lang;
if (!LANGS.includes(lang)) throw new Error(`frames: no narration "${lang}"`);
const out = resolve(arg('out', join(PKG, 'dist/frames')));
const ffmpeg = arg('ffmpeg', 'ffmpeg');
const width = Number(arg('width', '1024'));
const at = arg('at', '0,2.2,6.5,9.2,12.2,18,23.6,26.4').split(',').map(Number);
const prep = preparePapyrus(loadInputs(), { lang });
mkdirSync(out, { recursive: true });
const files = at.map((t) => {
  const f = renderPapyrus(prep, t);
  const name = join(out, `papyrus-${lang}-${t.toFixed(3)}.png`);
  writeFileSync(name, encodePng({ width: f.width, height: f.height, data: new Uint8Array(f.data) }));
  return name;
});
const cols = 4;
const cell = Math.floor(width / cols);
const sheet = join(out, `papyrus-${lang}-sheet.jpg`);
const pos = (i: number): string => {
  const c = i % cols;
  const r = Math.floor(i / cols);
  return `${c === 0 ? '0' : Array.from({ length: c }, () => 'w0').join('+')}_${r === 0 ? '0' : Array.from({ length: r }, () => 'h0').join('+')}`;
};
const graph = files.map((_, i) => `[${i}:v]scale=${cell}:-2[v${i}]`).join(';') + `;${files.map((_, i) => `[v${i}]`).join('')}xstack=inputs=${files.length}:layout=${files.map((_, i) => pos(i)).join('|')}[s]`;
const r = spawnSync(ffmpeg, ['-v', 'error', '-y', ...files.flatMap((f) => ['-i', f]), '-filter_complex', graph, '-map', '[s]', '-frames:v', '1', '-q:v', '3', sheet], { stdio: 'inherit' });
if (r.status !== 0) throw new Error('frames: ffmpeg failed');
console.log(`frames: ${files.length} frames, sheet ${sheet}`);
