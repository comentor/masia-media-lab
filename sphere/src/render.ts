/**
 * Deterministic headless render of the sphere layer: Playwright's Chromium (software GL by default) draws layer seconds as PNG.
 *
 *   pnpm --filter @masia-media-lab/sphere render                         scene s04, every frame at 30 fps, 1280x720, into out/
 *   ... render -- --scene s05 --frames 30                                 the first 30 frames of scene 5
 *   ... render -- --only 0,6.5,12 --seconds                               only these layer seconds (with --seconds) or frames
 *   ... render -- --params '{"open":1,"openAtS":-1}' --only 0            any knobs over the scene's
 *   ... render -- --skin contrast                                         another skin (artifact id, short name, path, or none)
 *   ... render -- --size 640x360 --fps 24 --gpu --out <dir>
 *   ... render -- --check                                                 the same seconds twice in fresh browsers, reverse order
 *   ... render -- --sheet --out <dir>                                     the contact sheet (sheet.png, <= 1024 px)
 *
 * Writes frames/f0000.png ... and diag.json (params, GL, sha256 per frame). No video: the frames go to any encoder.
 */
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { FILM_SCENE_IDS, FILM_SCENES, filmParams, type FilmSceneId, type SphereParamsInput } from './params';
import { bundlePage, openSession, sha256, skinDataUrl } from './session';
import { SHEET_CELL, SHEET_COLS, sheetCells } from './sheet';

const cwd = process.env.INIT_CWD ?? process.cwd();
const args = process.argv.slice(2).filter((a) => a !== '--');
const flag = (name: string): boolean => args.includes(`--${name}`);
const opt = (name: string): string | undefined => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] !== undefined && !args[i + 1]!.startsWith('--') ? args[i + 1] : undefined;
};

const scene = (opt('scene') ?? 's04') as FilmSceneId;
if (!FILM_SCENE_IDS.includes(scene)) throw new Error(`--scene is one of ${FILM_SCENE_IDS.join(', ')}`);
const over = JSON.parse(opt('params') ?? '{}') as SphereParamsInput;
const skinArg = opt('skin');
const params = filmParams(scene, { ...over, ...(skinArg && !/[./\\]/.test(skinArg) && skinArg !== 'none' ? { skin: skinArg.startsWith('skin-') ? skinArg : `skin-${skinArg}` } : {}) });
const [width, height] = (opt('size') ?? '1280x720').split('x').map(Number) as [number, number];
const fps = Number(opt('fps') ?? '30');
const out = resolve(cwd, opt('out') ?? resolve(import.meta.dirname, '../out'));
const gpu = flag('gpu');
const skin = skinArg ? skinDataUrl(skinArg, cwd) : skinDataUrl(params.skin);

function times(): number[] {
  const only = opt('only');
  if (only !== undefined) return only.split(',').map(Number).map((x) => (flag('seconds') ? x : x / fps));
  const total = Math.round(FILM_SCENES[scene].durS * fps);
  const n = Math.min(total, Number(opt('frames') ?? total));
  return Array.from({ length: n }, (_, i) => i / fps);
}

async function main(): Promise<void> {
  const code = await bundlePage();
  mkdirSync(out, { recursive: true });
  if (flag('sheet')) return sheet(code);
  if (flag('check')) process.exit((await check(code)) === 0 ? 0 : 1);

  const framesDir = join(out, 'frames');
  rmSync(framesDir, { recursive: true, force: true });
  mkdirSync(framesDir, { recursive: true });
  const s = await openSession({ width, height, params, skin, gpu, code });
  const list = times();
  console.log(`sphere ${scene} "${FILM_SCENES[scene].title}": ${s.info.triangles} triangles, GL ${s.info.gl}; rendering ${list.length} frame(s)`);
  const perFrame = [];
  const started = Date.now();
  for (const [k, t] of list.entries()) {
    const f = await s.frame(t);
    const i = Math.round(t * fps);
    writeFileSync(join(framesDir, `f${String(i).padStart(4, '0')}.png`), f.png);
    perFrame.push({ frame: i, t: Number(t.toFixed(4)), drawCalls: f.drawCalls, triangles: f.triangles, randomReads: f.randomReads, ms: f.ms, sha256: f.sha });
    if (k % 30 === 0 || k === list.length - 1) console.log(`frame ${String(i).padStart(4)}  t=${t.toFixed(2)} s  ${f.ms} ms  ${f.sha.slice(0, 16)}`);
  }
  const geometryHash = (await s.frame(list[0] ?? 0)).geometryHash;
  await s.close();
  const renderHash = sha256(Buffer.from(perFrame.map((f) => f.sha256).join('\n')));
  const wall = (Date.now() - started) / 1000;
  writeFileSync(join(out, 'diag.json'), JSON.stringify({ scene, params, size: [width, height], fps, gl: s.info.gl, gpu, geometryHashAtFirst: geometryHash, renderHash, wallSeconds: Number(wall.toFixed(1)), perFrame }, null, 2));
  console.log(`render hash ${renderHash}  (${wall.toFixed(1)} s)  -> ${out}`);
}

/** Render the seconds once, then each again in a fresh browser in reverse order, and compare the PNG bytes. */
async function check(code: string): Promise<number> {
  const list = opt('only') !== undefined ? times() : [0, 1, 6.5, 9, 12, FILM_SCENES[scene].durS - 0.5];
  const a = await openSession({ width, height, params, skin, gpu, code });
  const first = new Map<number, string>();
  for (const t of list) first.set(t, (await a.frame(t)).sha);
  await a.close();
  let bad = 0;
  for (const t of [...list].reverse()) {
    const b = await openSession({ width, height, params, skin, gpu, code });
    const again = (await b.frame(t)).sha;
    await b.close();
    const same = again === first.get(t);
    if (!same) bad += 1;
    console.log(`t=${t.toFixed(2).padStart(6)} s  ${first.get(t)!.slice(0, 16)}  ${again.slice(0, 16)}  ${same ? 'same' : 'DIFFERENT'}`);
  }
  console.log(bad === 0 ? `ok: ${list.length} frames identical across two browsers and two orders` : `FAILED: ${bad} frame(s) differ`);
  return bad;
}

async function sheet(code: string): Promise<void> {
  const cells = sheetCells();
  const skins = new Map<string, string | null>();
  for (const c of cells) if (!skins.has(c.skin)) skins.set(c.skin, skinDataUrl(c.skin));
  const s = await openSession({ width: SHEET_CELL.width, height: SHEET_CELL.height, params: cells[0]!.params, skin: null, gpu, code });
  const started = Date.now();
  const png = await s.sheet(cells.map((c) => ({ params: c.params, skin: skins.get(c.skin) ?? null, t: 0, label: c.label })), SHEET_COLS, SHEET_CELL.width, SHEET_CELL.height,
    'sphere: home sphere and capsule x 4 opening phases x 2 skins (render.ts --sheet)');
  await s.close();
  const file = join(out, opt('name') ?? 'sheet.png');
  writeFileSync(file, png);
  console.log(`wrote ${file}  ${png.length} bytes  sha256 ${sha256(png).slice(0, 16)}  (${((Date.now() - started) / 1000).toFixed(1)} s, GL ${s.info.gl})`);
}

main().catch((e: unknown) => { console.error(e); process.exit(1); });
