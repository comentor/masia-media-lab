/**
 * The control pack: the per-frame signals a video model would be conditioned on, exported from the miniature flight.
 * Everything in it is exact by construction — the geometry is known, so beauty, depth, normals, ids and the camera all come
 * out of one draw of one scene, and a model's later output can be scored against them. Nothing here calls a model or a
 * network.
 *
 *   node --experimental-strip-types src/control.ts --out pack                    the whole flight, 1280x720
 *   node --experimental-strip-types src/control.ts --out pack --frames 9..9      one frame
 *   node --experimental-strip-types src/control.ts --out pack --only 9,48,75,159  only these frames
 *   node --experimental-strip-types src/control.ts --out pack --width 640 --height 360
 *   node --experimental-strip-types src/control.ts --out pack --contact contact.jpg   (defaults to the four beat frames)
 *   node --experimental-strip-types src/control.ts --out pack --gpu --seed 7
 *   node --experimental-strip-types src/control.ts --out pack --look vacuum      beauty lit by one Sun (README, "Looks"); the other three passes are the same
 *
 * Writes <out>/{beauty,depth,normals,ids}/f0000.png, camera.json and manifest.json. Needs a headless Chromium; unlike the
 * bake it needs no ffmpeg, because the contact sheet is composed in the page.
 */
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { chromium, type Page } from 'playwright';
import type { ControlFrame, ControlInfo } from './control-page.ts';
import { DEFAULT_LOOK, parseLook, type Look } from './look.mjs';
import {
  DEPTH_CODE_MAX, DEPTH_CODE_MIN, DEPTH_CODE_NONE, ID_LEGEND, ID_PALETTE, NORMAL_CODE_ZERO, PACK_VERSION, depthRelativeStep,
} from './pack.ts';
import { decodePng, encodeGray16, encodeIndexed8, encodeRgb16 } from './png.ts';

declare global {
  interface Window {
    __mmlControl: { init: (cfg: { seed: number; width: number; height: number; look: Look }) => ControlInfo; frame: (i: number) => ControlFrame };
  }
}

const here = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const flag = (name: string): boolean => args.includes(`--${name}`);
const opt = (name: string, fallback?: string): string | undefined => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] !== undefined ? args[i + 1] : fallback;
};
const sha = (buf: Uint8Array | string): string => createHash('sha256').update(buf).digest('hex');
const pad = (i: number): string => `f${String(i).padStart(4, '0')}.png`;

const seed = Number(opt('seed', '1'));
const look = parseLook(opt('look', DEFAULT_LOOK));
const width = Number(opt('width', '1280'));
const height = Number(opt('height', '720'));
const outDir = resolve(process.cwd(), opt('out', 'pack') as string);
const contactFile = opt('contact');

const PASSES = ['beauty', 'depth', 'normals', 'ids'] as const;
type PassFile = (typeof PASSES)[number];

/**
 * Which frames to write: `--frames a..b` is an inclusive range, `--only 9,48,75` is a list (the bake spells it the same
 * way), and neither is the whole flight. Every frame is a pure function of its index, so a list costs nothing.
 */
function wantedFrames(frames: number): readonly number[] {
  const only = opt('only');
  if (only !== undefined) {
    const list = only.split(',').filter(Boolean).map(Number);
    for (const i of list) if (!Number.isInteger(i) || i < 0 || i >= frames) throw new Error(`--only ${only}: frame ${i} is outside 0..${frames - 1}`);
    return [...new Set(list)].sort((a, b) => a - b);
  }
  const spec = opt('frames');
  if (spec === undefined) return Array.from({ length: frames }, (_, i) => i);
  const m = /^(\d+)\.\.(\d+)$/.exec(spec);
  if (!m) throw new Error(`--frames wants a..b (two frame indices), not "${spec}"`);
  const a = Number(m[1]);
  const b = Number(m[2]);
  if (a > b || b >= frames) throw new Error(`--frames ${spec} is outside 0..${frames - 1}`);
  return Array.from({ length: b - a + 1 }, (_, k) => a + k);
}

// Software GL by default, exactly as the bake does it: slower, but the same bytes on any machine with the same chromium.
const glArgs = flag('gpu')
  ? ['--ignore-gpu-blocklist', '--enable-gpu-rasterization']
  : ['--use-angle=swiftshader', '--use-gl=angle', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'];

async function bundle(entry: string): Promise<string> {
  const r = await build({
    entryPoints: [join(here, entry)], bundle: true, format: 'iife', target: 'chrome120', write: false, minify: false,
    logLevel: 'silent', legalComments: 'none',
  });
  return (r.outputFiles[0] as { text: string }).text;
}

const b64 = (s: string): Uint8Array => new Uint8Array(Buffer.from(s, 'base64'));

async function main(): Promise<void> {
  const code = await bundle('control-page.ts');
  const browser = await chromium.launch({ args: glArgs });
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
  page.on('pageerror', (e) => { throw e; });
  // The bake's virtual clock, stepped once per frame by the harness, so nothing in the page can read wall time.
  await page.clock.install({ time: 0 });
  await page.clock.pauseAt(60_000);
  await page.setContent(`<!doctype html><html><body style="margin:0;background:#000"><canvas id="c" width="${width}" height="${height}"></canvas></body></html>`);
  await page.addScriptTag({ content: code });
  const info = await page.evaluate((cfg) => window.__mmlControl.init(cfg), { seed, width, height, look });

  const list = wantedFrames(info.frames);
  const first = list[0] as number;
  const last = list[list.length - 1] as number;
  // The sheet shows the four rungs the voice names, as far as the frames that were asked for hold them.
  const wantContact = new Set(contactFile ? info.beats.map((b) => b.frameAt).filter((i) => list.includes(i)) : []);
  if (look !== DEFAULT_LOOK) console.log(`look: ${look}`);
  console.log(`city seed ${info.seed}: hash ${info.geometryHash}, ${info.triangles} triangles, GL ${info.gl}`);
  console.log(`control pack: ${list.length} frames of ${info.frames} (${first}..${last}), ${width}x${height}, into ${outDir}`);
  for (const kind of PASSES) mkdirSync(join(outDir, kind), { recursive: true });

  const files: { path: string; bytes: number; sha256: string }[] = [];
  const cameras: ControlFrame['camera'][] = [];
  const keep = new Map<number, Record<PassFile, Uint8Array>>();
  let clock = 0;
  let idBlend = 0;
  const started = Date.now();
  let drawMs = 0;

  for (const i of list) {
    const want = Math.round((i * 1000) / info.fps);
    if (want > clock) { await page.clock.runFor(want - clock); clock = want; }
    const t0 = Date.now();
    const f = await page.evaluate((n) => window.__mmlControl.frame(n), i);
    drawMs += Date.now() - t0;
    idBlend += f.idBlend;
    const written: Record<PassFile, Uint8Array> = {
      beauty: b64(f.beauty.slice(f.beauty.indexOf(',') + 1)),
      depth: encodeGray16(width, height, b64(f.depth)),
      normals: encodeRgb16(width, height, b64(f.normals)),
      ids: encodeIndexed8(width, height, b64(f.ids), ID_PALETTE),
    };
    for (const kind of PASSES) {
      const rel = `${kind}/${pad(i)}`;
      writeFileSync(join(outDir, rel), written[kind]);
      files.push({ path: rel, bytes: written[kind].length, sha256: sha(written[kind]) });
    }
    if (wantContact.has(i)) keep.set(i, written);
    cameras.push(f.camera);
    if (i === first || i === last || (i - first) % 15 === 0 || list.length <= 8) {
      console.log(`frame ${String(i).padStart(4)}  t=${f.camera.t.toFixed(2)} s  d=${f.camera.distanceM.toFixed(0)} m  near ${f.camera.near.toFixed(2)}  far ${f.camera.far.toFixed(0)}  ${Date.now() - t0} ms`);
    }
  }

  const camera = {
    convention: {
      spaces: 'right-handed; in view space the camera is at the origin looking down -Z, +Y up, +X right, so a point in front has a negative z and depth stores -z',
      worldToCamera: 'the 16 numbers are COLUMN-major (m[col * 4 + row]); p_view = M * p_world with p a column vector',
      pixels: 'x right from the left edge, y DOWN from the top edge; the centre of pixel (x, y) is at (x + 0.5, y + 0.5)',
      projection: 'pinhole: principal point at the image centre, square pixels, no skew, no lens distortion to undo',
      units: 'metres and seconds',
    },
    fps: info.fps,
    intrinsics: info.intrinsics,
    frames: cameras,
  };
  const cameraBytes = Buffer.from(`${JSON.stringify(camera, null, 2)}\n`);
  writeFileSync(join(outDir, 'camera.json'), cameraBytes);
  files.push({ path: 'camera.json', bytes: cameraBytes.length, sha256: sha(cameraBytes) });

  const steps = cameras.map((c) => depthRelativeStep(c.near, c.far));
  const manifest = {
    pack: 'city-control-pack',
    version: PACK_VERSION,
    seed: info.seed,
    // Named only when it is not the default: a pack of the film's look reads as it always did, byte for byte.
    ...(look === DEFAULT_LOOK ? {} : { look }),
    geometryHash: info.geometryHash,
    gl: info.gl,
    fps: info.fps,
    flightFrames: info.frames,
    frames: { first, last, count: list.length, written: list },
    size: { width, height },
    units: 'metres; t in seconds; angles in degrees',
    encodings: {
      beauty: look === DEFAULT_LOOK
        ? "the bake's own frame, unchanged: 8-bit sRGB PNG off the canvas, ACES tone mapping at exposure 1.85"
        : "the bake's own frame in the vacuum look: lit by one Sun fixed in the world and by nothing else, no sky, 8-bit sRGB PNG off the canvas, ACES tone mapping. Depth, normals and ids below are those of the default look, byte for byte",
      depth: {
        file: '16-bit grey PNG, one sample per pixel',
        meaning: "linear eye-space depth in metres, log-encoded between that frame's own near and far (camera.json)",
        decode: `z = near * (far / near) ** ((code - ${DEPTH_CODE_MIN}) / ${DEPTH_CODE_MAX - DEPTH_CODE_MIN})`,
        noGeometry: `code ${DEPTH_CODE_NONE} means no solid geometry (the sky id), not a surface on the eye`,
        relativeStep: { min: Math.min(...steps), max: Math.max(...steps), what: 'one code is this fraction of z' },
      },
      normals: {
        file: '16-bit RGB PNG',
        meaning: 'view-space unit normal, flat wherever the beauty material is flat',
        decode: `component = (code - ${NORMAL_CODE_ZERO}) / ${NORMAL_CODE_ZERO - 1}, so -1, 0 and +1 are exact`,
        noGeometry: `code ${NORMAL_CODE_ZERO} in all three channels: the zero vector, not a direction`,
      },
      ids: {
        file: '8-bit indexed PNG, drawn with no antialiasing, so one pixel is exactly one id',
        blendedPixelsMeans: 'pixels whose id came back between two ids, counted before rounding, over every frame written; 0 is the claim',
        meaning: 'the palette INDEX stored for a pixel is the legend id; the palette only decides what a viewer shows',
        legend: ID_LEGEND.map((e) => ({ id: e.id, name: e.name, color: `#${e.color.toString(16).padStart(6, '0')}`, what: e.what })),
        classified: info.classified,
        blendedPixels: idBlend,
      },
    },
    hero: info.hero,
    files: files.sort((a, b) => (a.path < b.path ? -1 : 1)),
  };
  const contentHash = sha(manifest.files.map((f) => `${f.path} ${f.sha256}`).join('\n'));
  writeFileSync(join(outDir, 'manifest.json'), `${JSON.stringify({ ...manifest, contentHash }, null, 2)}\n`);
  const wall = (Date.now() - started) / 1000;
  console.log(`${files.length} files, content hash ${contentHash.slice(0, 16)}  (${wall.toFixed(1)} s, ${(drawMs / list.length).toFixed(0)} ms a frame in the page)`);

  if (contactFile) {
    if (keep.size === 0) throw new Error('--contact: none of the beat frames are in the rendered range');
    const jpeg = await contactSheet(page, keep);
    writeFileSync(resolve(process.cwd(), contactFile), jpeg);
    console.log(`contact sheet ${contactFile}  ${(jpeg.length / 1024).toFixed(0)} KB`);
  }
  await browser.close();
}

/** One tile of the contact sheet: already colourised and shrunk, ready to blit. */
interface Tile { row: number; col: number; label: string; rgb: string }

/**
 * Decode one of the pack's own files into an RGB tile, shrunk by picking pixels (never blending — an averaged id or an
 * averaged depth code would be a value the pack never wrote).
 *
 * Beauty, normals and ids are shown as stored. Depth is NOT: a frame's near and far span the whole flight's worst case, so
 * the city frame uses a tenth of the code range and would read as one dark grey. Each depth tile is stretched to the codes
 * that frame actually holds — near bright, far dark, no geometry black — and the README says so where the sheet is shown.
 */
function tileOf(kind: PassFile, file: Uint8Array, tileW: number, tileH: number): Uint8Array {
  const img = decodePng(file);
  if (kind === 'ids' && !img.palette) throw new Error('the ids file has no palette');
  const shift = img.depth === 16 ? 8 : 0;
  let lo = DEPTH_CODE_MIN;
  let hi = DEPTH_CODE_MAX;
  if (kind === 'depth') {
    lo = DEPTH_CODE_MAX; hi = DEPTH_CODE_MIN;
    for (const code of img.samples) if (code !== DEPTH_CODE_NONE) { lo = Math.min(lo, code); hi = Math.max(hi, code); }
    if (hi <= lo) { lo = DEPTH_CODE_MIN; hi = DEPTH_CODE_MAX; }
  }
  const rgb = new Uint8Array(tileW * tileH * 3);
  for (let y = 0; y < tileH; y += 1) {
    const sy = Math.min(img.height - 1, Math.floor(((y + 0.5) * img.height) / tileH));
    for (let x = 0; x < tileW; x += 1) {
      const sx = Math.min(img.width - 1, Math.floor(((x + 0.5) * img.width) / tileW));
      const p = sy * img.width + sx;
      const o = (y * tileW + x) * 3;
      if (kind === 'ids') {
        const hex = (img.palette as readonly number[])[img.samples[p] as number] as number;
        rgb[o] = (hex >> 16) & 0xff; rgb[o + 1] = (hex >> 8) & 0xff; rgb[o + 2] = hex & 0xff;
      } else if (kind === 'depth') {
        const code = img.samples[p] as number;
        const v = code === DEPTH_CODE_NONE ? 0 : 250 - Math.round(((code - lo) / (hi - lo)) * 215);
        rgb[o] = v; rgb[o + 1] = v; rgb[o + 2] = v;
      } else {
        for (let c = 0; c < 3; c += 1) rgb[o + c] = (img.samples[p * img.channels + c] as number) >> shift;
      }
    }
  }
  return rgb;
}

/**
 * One column per frame, one row per signal, composed in the page out of the pack's OWN files: every tile is decoded back
 * from the PNG that was written, so the sheet shows what a reader would get, not what the renderer had in hand.
 */
async function contactSheet(page: Page, keep: ReadonlyMap<number, Record<PassFile, Uint8Array>>): Promise<Buffer> {
  const order = [...keep.keys()].sort((a, b) => a - b);
  const tileW = 320;
  const tileH = Math.round((tileW * height) / width);
  const tiles: Tile[] = [];
  for (const [col, i] of order.entries()) {
    const files = keep.get(i) as Record<PassFile, Uint8Array>;
    for (const [row, kind] of PASSES.entries()) {
      tiles.push({ row, col, label: `${kind}  f${i}`, rgb: Buffer.from(tileOf(kind, files[kind], tileW, tileH)).toString('base64') });
    }
  }

  const dataUrl = await page.evaluate(({ tiles, tileW, tileH, cols, rowCount }) => {
    const canvas = document.createElement('canvas');
    canvas.width = tileW * cols;
    canvas.height = tileH * rowCount;
    const ctx = canvas.getContext('2d') as CanvasRenderingContext2D;
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    for (const t of tiles) {
      const bin = atob(t.rgb);
      const img = ctx.createImageData(tileW, tileH);
      for (let p = 0; p < tileW * tileH; p += 1) {
        img.data[p * 4] = bin.charCodeAt(p * 3);
        img.data[p * 4 + 1] = bin.charCodeAt(p * 3 + 1);
        img.data[p * 4 + 2] = bin.charCodeAt(p * 3 + 2);
        img.data[p * 4 + 3] = 255;
      }
      ctx.putImageData(img, t.col * tileW, t.row * tileH);
      ctx.font = '11px monospace';
      ctx.fillStyle = 'rgba(0,0,0,0.7)';
      ctx.fillRect(t.col * tileW + 4, t.row * tileH + 4, ctx.measureText(t.label).width + 10, 16);
      ctx.fillStyle = '#fff';
      ctx.fillText(t.label, t.col * tileW + 9, t.row * tileH + 16);
    }
    return canvas.toDataURL('image/jpeg', 0.82);
  }, { tiles, tileW, tileH, cols: order.length, rowCount: PASSES.length });
  return Buffer.from(dataUrl.slice(dataUrl.indexOf(',') + 1), 'base64');
}

main().catch((e: unknown) => { console.error(e); process.exit(1); });
