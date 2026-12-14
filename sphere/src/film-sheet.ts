/**
 * Film / engine: five frames of a scene from the cut over the engine's frames at the same seconds, one sheet per scene (2 x 5).
 *
 *   pnpm --filter @masia-media-lab/sphere film-sheet -- --cut <cut.mp4>                 scenes 3 and 4 into media/
 *   ... film-sheet -- --cut <cut.mp4> --scene s04 --ffmpeg <bin> --out <dir>             one scene, another ffmpeg, another dir
 *   ... film-sheet -- --cut <cut.mp4> --params '{"second":true}'                         any knobs over the scene's (engine row)
 *
 * The cut is any file or URL ffmpeg reads (the public English cut is named in README.md). Where a scene starts in the cut is the
 * sum of the scenes before it in the film spec (`--film`, default spec/examples/lore-12.json). The engine row is the scene's
 * own params (`FILM_SCENES`) on a dark background, drawn the way `pnpm render` draws. Writes film-vs-engine-<scene>.jpg.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { chromium } from 'playwright';
import { FILM_SCENES, filmParams, type FilmSceneId, type SphereParamsInput } from './params';
import { bundlePage, openSession, sha256 } from './session';

/** The seconds of each scene the sheet shows (layer seconds = seconds from the start of the scene in the cut). */
export const FILM_SHEET_SECONDS: Readonly<Partial<Record<FilmSceneId, readonly number[]>>> = {
  s03: [2, 8, 14, 20, 24.8], // a dot far off; still a dot; it starts to grow; a small ball; a third of the frame high
  s04: [2.5, 6, 9.5, 12, 16], // the petals opening; the capsule leaving the nest; let go; flying off; gone
};
export const FILM_SHEET_CELL = { width: 384, height: 216 } as const;
/** The engine row's background: the cut's sky is near black, the layer itself is transparent. */
export const FILM_SHEET_BG = '#05070f';

interface SpecScene { id: string; durMs: number; pauseMs?: number }

/** Second of the cut a scene starts at: the durations (and pauses) of the scenes before it. */
export function sceneStartS(film: { scenes: readonly SpecScene[] }, id: string): number {
  let ms = 0;
  for (const s of film.scenes) {
    if (s.id === id) return ms / 1000;
    ms += s.durMs + (s.pauseMs ?? 0);
  }
  throw new Error(`film-sheet: the film has no scene ${id}`);
}

const opt = (args: readonly string[], name: string): string | undefined => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] !== undefined && !args[i + 1]!.startsWith('--') ? args[i + 1] : undefined;
};

function filmFrame(ffmpeg: string, cut: string, at: number): Buffer {
  const { width, height } = FILM_SHEET_CELL;
  return execFileSync(ffmpeg, ['-hide_banner', '-v', 'error', '-ss', at.toFixed(3), '-i', cut, '-frames:v', '1', '-vf', `scale=${width}:${height}:flags=lanczos`,
    '-f', 'image2pipe', '-vcodec', 'png', '-'], { maxBuffer: 64 << 20 });
}

interface Cell { png: string; label: string }

/** Lay the cells out on a canvas in a plain page (no GL) and read back a JPEG under `maxBytes`. */
async function compose(rows: readonly (readonly Cell[])[], title: string, maxBytes: number): Promise<Buffer> {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    const url = await page.evaluate(async ([rs, ttl, cell, max]) => {
      const top = 30;
      const cols = Math.max(...rs.map((r) => r.length));
      const c = document.createElement('canvas');
      c.width = cols * cell.width;
      c.height = top + rs.length * cell.height;
      const g = c.getContext('2d') as CanvasRenderingContext2D;
      g.fillStyle = '#111';
      g.fillRect(0, 0, c.width, c.height);
      g.fillStyle = '#ddd';
      g.font = '16px sans-serif';
      g.textBaseline = 'middle';
      g.fillText(ttl, 10, top / 2);
      for (const [y, r] of rs.entries()) {
        for (const [x, cellImg] of r.entries()) {
          const img = new Image();
          img.src = `data:image/png;base64,${cellImg.png}`;
          await img.decode();
          const px = x * cell.width;
          const py = top + y * cell.height;
          g.drawImage(img, px, py, cell.width, cell.height);
          g.font = '14px sans-serif';
          const w = g.measureText(cellImg.label).width;
          g.fillStyle = 'rgba(0,0,0,0.6)';
          g.fillRect(px + 4, py + cell.height - 24, w + 12, 20);
          g.fillStyle = '#fff';
          g.fillText(cellImg.label, px + 10, py + cell.height - 14);
        }
      }
      for (let q = 0.86; ; q -= 0.06) {
        const u = c.toDataURL('image/jpeg', q);
        if ((u.length - u.indexOf(',') - 1) * 0.75 <= max || q < 0.4) return u;
      }
    }, [rows, title, FILM_SHEET_CELL, maxBytes] as const);
    return Buffer.from(url.slice(url.indexOf(',') + 1), 'base64');
  } finally {
    await browser.close();
  }
}

async function main(): Promise<void> {
  const args = process.argv.slice(2).filter((a) => a !== '--');
  const cwd = process.env.INIT_CWD ?? process.cwd();
  const pkg = join(import.meta.dirname, '..');
  const cutArg = opt(args, 'cut');
  if (!cutArg) throw new Error('film-sheet: --cut <file or URL of the cut> is required');
  const cut = /^https?:\/\//.test(cutArg) ? cutArg : resolve(cwd, cutArg);
  const ffmpeg = opt(args, 'ffmpeg') ?? 'ffmpeg';
  const film = JSON.parse(readFileSync(resolve(cwd, opt(args, 'film') ?? join(pkg, '..', 'spec', 'examples', 'lore-12.json')), 'utf8')) as { scenes: SpecScene[] };
  const out = resolve(cwd, opt(args, 'out') ?? join(pkg, 'media'));
  const over = JSON.parse(opt(args, 'params') ?? '{}') as SphereParamsInput;
  const only = opt(args, 'scene');
  const scenes = (Object.keys(FILM_SHEET_SECONDS) as FilmSceneId[]).filter((s) => !only || s === only);
  if (!scenes.length) throw new Error(`film-sheet: --scene is one of ${Object.keys(FILM_SHEET_SECONDS).join(', ')}`);
  const code = await bundlePage();
  for (const scene of scenes) {
    const seconds = FILM_SHEET_SECONDS[scene] as readonly number[];
    const start = sceneStartS(film, scene);
    const filmRow = seconds.map((t) => ({ png: filmFrame(ffmpeg, cut, start + t).toString('base64'), label: `film ${t} s` }));
    const s = await openSession({ ...FILM_SHEET_CELL, params: filmParams(scene, { bg: FILM_SHEET_BG, ...over }), code });
    const engineRow: Cell[] = [];
    for (const t of seconds) engineRow.push({ png: (await s.frame(t)).png.toString('base64'), label: `engine ${t} s` });
    await s.close();
    const title = `sphere ${scene} "${FILM_SCENES[scene].title}": the cut (${basename(cutArg)}, from ${start.toFixed(2)} s) over the engine, same layer seconds`;
    const jpg = await compose([filmRow, engineRow], title, 300_000);
    const file = join(out, `film-vs-engine-${scene}.jpg`);
    writeFileSync(file, jpg);
    console.log(`wrote ${file}  ${jpg.length} bytes  sha256 ${sha256(jpg).slice(0, 16)}`);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) {
  main().catch((e: unknown) => { console.error(e); process.exit(1); });
}
