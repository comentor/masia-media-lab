/**
 * The sphere's control pack: per frame of a film scene, the signals a video model could be conditioned on and a model's output
 * scored against. It is the city's pack (`@masia-media-lab/city/control-run`: the same files, encodings and manifest conventions)
 * with the sphere's scene in it: beauty, 16-bit log depth in metres, view-space normals, an id mask of the parts of every sphere
 * (the home sphere, the capsule and, when `second` is on, the second sphere), and the camera. Nothing here calls a model or a network.
 *
 *   pnpm --filter @masia-media-lab/sphere control -- --scene 4 --frames 16 --size 256x144 --out <dir>
 *   ... control -- --scene 3 --frames 81 --from 300 --stride 2 --out <dir>      81 frames from frame 300, every 2nd
 *   ... control -- --scene 5 --frames 0..89 --out <dir>                         an inclusive range
 *   ... control -- --scene 4 --only 0,105,180 --contact sheet.jpg --out <dir>   these frames, and a contact sheet
 *   ... control -- --scene 6 --params '{"bg":"#0b0f1a"}' --fps 16 --gpu --out <dir>
 *
 * Options besides the shared ones (`--out`, `--only`, `--seed`, `--contact`, `--gpu`; see control-run.ts):
 *   --scene 3|4|5|6       the film scene (s03 .. s06 also work); default 4
 *   --frames F            F frames spread over the whole scene, first and last included; with --from or --stride, F frames from
 *                         --from (default 0), --stride (default 1) apart. `--frames a..b` is an inclusive range, as in the city's
 *   --size WxH            frame size (or --width and --height); default 1280x720
 *   --fps N               frames per layer second; default 30, the render's
 *   --params JSON         knobs over the scene's, as `pnpm render` takes them
 *
 * Frame i is layer second i / fps: `pnpm render -- --scene s04 --only i --fps <fps> --size WxH` writes the same beauty bytes.
 */
import { createHash } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { cliOf, runPack } from '@masia-media-lab/city/control-run';
import { BODY_IDS, SPHERE_ID_LEGEND } from './control-ids';
import type { SphereControlInfo } from './control-page';
import { dims } from './model';
import { secondPlacement } from './pose';
import { FILM_SCENE_IDS, FILM_SCENES, filmParams, type FilmSceneId, type SphereParamsInput } from './params';
import { skinDataUrl } from './session';

const here = dirname(fileURLToPath(import.meta.url));

/** `--scene 4`, `--scene 04` and `--scene s04` are all scene 4. */
export function sceneOf(arg: string): FilmSceneId {
  const m = /^s?0?(\d)$/i.exec(arg.trim());
  const id = m ? (`s0${m[1]}` as FilmSceneId) : null;
  if (!id || !FILM_SCENE_IDS.includes(id)) throw new Error(`--scene is one of 3, 4, 5, 6 (the film's sphere scenes), not "${arg}"`);
  return id;
}

/** Frames of a scene at `fps`: the render's count, `round(duration x fps)`. */
export const sceneFrames = (scene: FilmSceneId, fps: number): number => Math.round(FILM_SCENES[scene].durS * fps);

const whole = (name: string, raw: string, min: number): number => {
  const n = /^\d+$/.test(raw.trim()) ? Number(raw) : Number.NaN;
  if (!Number.isInteger(n) || n < min) throw new Error(`--${name} wants a whole number from ${min}, not "${raw}"`);
  return n;
};

export interface FrameChoice {
  readonly frames?: string;
  readonly from?: string;
  readonly stride?: string;
  readonly only?: string;
}

/**
 * Which frames of a scene of `total` frames to write. `--only` is the shared list (checked by the harness); `--frames a..b` a range;
 * `--frames F` alone spreads F frames over the whole scene (first and last included), the way a clip is laid over a flight in the
 * neural chapter; with `--from` or `--stride` it is F frames from `from`, `stride` apart. Nothing at all: every frame.
 */
export function framesOf(c: FrameChoice, total: number): readonly number[] | null {
  if (c.only !== undefined) {
    if (c.frames !== undefined || c.from !== undefined || c.stride !== undefined) throw new Error('--only is a list of its own: not with --frames, --from or --stride');
    return null;
  }
  const range = c.frames === undefined ? null : /^(\d+)\.\.(\d+)$/.exec(c.frames.trim());
  if (range) {
    if (c.from !== undefined || c.stride !== undefined) throw new Error('--frames a..b is a range of its own: not with --from or --stride');
    const a = Number(range[1]);
    const b = Number(range[2]);
    if (a > b || b >= total) throw new Error(`--frames ${c.frames} is outside 0..${total - 1}`);
    return Array.from({ length: b - a + 1 }, (_, k) => a + k);
  }
  if (c.frames === undefined) {
    if (c.from !== undefined || c.stride !== undefined) throw new Error('--from and --stride need --frames F (how many frames)');
    return Array.from({ length: total }, (_, i) => i);
  }
  const count = whole('frames', c.frames, 1);
  if (c.from === undefined && c.stride === undefined) {
    if (count > total) throw new Error(`--frames ${count}: the scene has ${total} frames at this fps`);
    if (count === 1) return [0];
    return Array.from({ length: count }, (_, k) => Math.round((k * (total - 1)) / (count - 1)));
  }
  const from = c.from === undefined ? 0 : whole('from', c.from, 0);
  const stride = c.stride === undefined ? 1 : whole('stride', c.stride, 1);
  const last = from + (count - 1) * stride;
  if (last >= total) throw new Error(`--frames ${count} from ${from} every ${stride} ends at frame ${last}; the scene has 0..${total - 1}`);
  return Array.from({ length: count }, (_, k) => from + k * stride);
}

/** The moments the contact sheet shows, in layer seconds: the start, and what the scene is about. */
export const SHEET_SECONDS: Readonly<Record<FilmSceneId, readonly number[]>> = {
  s03: [0, 14, 20, 25], // the camera flies in from 5 km to 160 m over the whole scene, the nest shut: a dot, then a ball
  s04: [0, 2.5, 6.5, 12], // shut; petals half open; open, the capsule on its rails; the capsule let go
  s05: [0, 6, 12, 18], // the capsule alone, burning and rolling
  s06: [0, 8, 16, 25], // the capsule alone, cooling, rolling slowly
};

/** For each moment, the written frame nearest to it (no repeats): what `--contact` shows. */
export function beatsOf(scene: FilmSceneId, written: readonly number[], fps: number): number[] {
  const out: number[] = [];
  for (const s of SHEET_SECONDS[scene]) {
    let best = written[0] as number;
    for (const i of written) if (Math.abs(i / fps - s) < Math.abs(best / fps - s)) best = i;
    if (!out.includes(best)) out.push(best);
  }
  return out;
}

/** The shared options of the harness, with this command's own ones taken out and `--size`, `--frames F` turned into theirs. */
function harnessArgv(argv: readonly string[], seed: string, only: readonly number[] | null, size: { width: string; height: string }): string[] {
  const own = new Set(['--scene', '--frames', '--from', '--stride', '--size', '--fps', '--params', '--seed', '--width', '--height', '--only']);
  const out: string[] = [];
  for (let k = 0; k < argv.length; k += 1) {
    const a = argv[k] as string;
    if (a === '--') continue;
    if (own.has(a)) { k += 1; continue; }
    out.push(a);
  }
  out.push('--seed', seed, '--width', size.width, '--height', size.height);
  const list = only ?? null;
  if (list) out.push('--only', list.join(','));
  else {
    const o = cliOf(argv).opt('only');
    if (o !== undefined) out.push('--only', o);
  }
  return out;
}

const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

/** Write a pack for `argv` (the command line without node and the script), exactly as the command does. */
export async function runSpherePack(argv: readonly string[] = process.argv.slice(2)): Promise<void> {
  const args = argv.filter((a) => a !== '--');
  const { opt } = cliOf(args);
  const scene = sceneOf(opt('scene', '4') as string);
  const fps = whole('fps', opt('fps', '30') as string, 1);
  const over = JSON.parse(opt('params') ?? '{}') as SphereParamsInput;
  // Parse before the browser starts: a bad knob is named here, not in a page error.
  const params = filmParams(scene, over);
  const seed = opt('seed') ?? String(params.seed);
  const sizeArg = opt('size');
  const size = sizeArg === undefined
    ? { width: opt('width', '1280') as string, height: opt('height', '720') as string }
    : (() => {
      const m = /^(\d+)x(\d+)$/.exec(sizeArg.trim());
      if (!m) throw new Error(`--size wants WxH, such as 256x144, not "${sizeArg}"`);
      return { width: m[1] as string, height: m[2] as string };
    })();
  const total = sceneFrames(scene, fps);
  const list = framesOf({ frames: opt('frames'), from: opt('from'), stride: opt('stride'), only: opt('only') }, total);
  const written = list ?? (opt('only') as string).split(',').map((p) => p.trim()).filter(Boolean).map(Number);
  const skin = skinDataUrl(params.skin);
  const skinBytes = skin === null ? null : Buffer.from(skin.slice(skin.indexOf(',') + 1), 'base64');
  const d = dims();

  await runPack<SphereControlInfo>({
    pageEntry: join(here, 'control-page.ts'),
    global: '__sphereControl',
    initExtra: { scene, fps, params: over, skin, beats: beatsOf(scene, written, fps) },
    legend: SPHERE_ID_LEGEND,
    pack: 'sphere-control-pack',
    beauty: "the render's own frame, unchanged (pnpm render, same scene, params, size and second): 8-bit sRGB RGBA PNG off the canvas, ACES tone mapping at exposure 1, transparent where `bg` is empty",
    normals: "view-space unit normal the beauty frame is shaded with: the model's vertex normals interpolated across each triangle, so smooth, not faceted; a double-sided part seen from behind (a petal's underside, the capsule's inner face) carries the normal of the face the camera sees",
    describe: (info) => `sphere ${info.scene} "${FILM_SCENES[info.scene].title}" seed ${info.seed}: geometry hash at t=0 ${info.geometryHash}, ${info.triangles} triangles, GL ${info.gl}`,
    identity: (info) => ({ scene: info.scene, seed: info.seed, geometryHash: info.geometryHash, gl: info.gl }),
    extra: (info) => ({
      params: info.params,
      skin: { id: info.params.skin, sha256: skinBytes ? sha256(skinBytes) : null },
      bodies: {
        home: { ids: BODY_IDS.home, centre: [0, 0, 0], radius: d.R, what: 'the home sphere: its centre is the origin of world space' },
        capsule: { ids: BODY_IDS.capsule, radius: d.cr, what: "the capsule: its centre is poseAt(params, t).ball.centre (pose.ts), the origin when it is drawn alone" },
        ...(info.params.second && info.params.subject !== 'capsule'
          ? { second: { ids: BODY_IDS.second, centre: secondPlacement(info.params), radius: d.R * info.params.secondScale, what: 'the second sphere (`second` on): it stands still, at secondPlacement(params) (pose.ts)' } }
          : {}),
      },
      sheet: { frames: info.beats.map((b) => b.frameAt), what: 'the frames --contact shows: the written frames nearest to the moments of SHEET_SECONDS (control.ts)' },
    }),
    argv: harnessArgv(args, seed, list, size),
  });
}

// Run as the command; importing the file (a test, another script) writes nothing.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runSpherePack().catch((e: unknown) => {
    console.error(e);
    process.exit(1);
  });
}
