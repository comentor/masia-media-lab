/**
 * The node half of a control pack, for any scene whose page speaks the harness's two calls: it launches headless Chromium,
 * bundles the scene's page, steps a virtual clock once per frame, writes `<out>/{beauty,depth,normals,ids}/f0000.png`,
 * `camera.json` and `manifest.json`, and composes the contact sheet in the page out of the pack's own files. The city's CLI
 * (`control.ts`) and the island's are both thin: they say which page to bundle, what the id legend is and which manifest keys
 * are theirs, and this file does the rest the same way for both.
 *
 * Options, shared by every CLI built on it:
 *   --out DIR            where the pack goes (default `pack`)
 *   --frames a..b        an inclusive range of frames          --only 9,48,75   only these frames (neither: the whole flight)
 *   --width N --height N frame size (default 1280x720)          --seed N         the scene's seed (default 1)
 *   --contact FILE.jpg   a contact sheet of the beat frames     --gpu            hardware GL instead of the software default
 *
 * Needs a headless Chromium and nothing else: no ffmpeg, no network, no model.
 */
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { build, type Plugin } from 'esbuild';
import { chromium, type Page } from 'playwright';
import type { PackFrame, PackPageInfo } from './control-quant.ts';
import { DEPTH_CODE_MAX, DEPTH_CODE_MIN, DEPTH_CODE_NONE, NORMAL_CODE_ZERO, PACK_VERSION, depthRelativeStep } from './pack.ts';
import { decodePng, encodeGray16, encodeIndexed8, encodeRgb16 } from './png.ts';

export const PASSES = ['beauty', 'depth', 'normals', 'ids'] as const;
export type PassFile = (typeof PASSES)[number];

export interface LegendEntry {
  readonly id: number;
  readonly name: string;
  readonly color: number;
  readonly what: string;
}

/** The two calls a scene's page offers on `window[global]`. */
interface PageApi<Info, Cfg> {
  init: (cfg: Cfg) => Info;
  frame: (i: number) => PackFrame & { readonly clockMs?: number };
}

export interface PackSpec<Info extends PackPageInfo> {
  /** Absolute path of the page's entry point; it is bundled into one script. */
  readonly pageEntry: string;
  /** esbuild plugins the page needs (a stand-in for a node module the page never calls). */
  readonly plugins?: readonly Plugin[];
  /** The property of `window` the page installs its `init` and `frame` on. */
  readonly global: string;
  /** Extra keys the page's `init` gets besides `seed`, `width` and `height`. */
  readonly initExtra?: Readonly<Record<string, unknown>>;
  readonly legend: readonly LegendEntry[];
  /** The manifest's `pack` name. */
  readonly pack: string;
  /** What `encodings.beauty` says. */
  readonly beauty: string;
  /** What `encodings.normals.meaning` says, when the scene's beauty is not flat-shaded and the default would mislead. */
  readonly normals?: string;
  /** The line that opens the run: what was built, as the page reports it. */
  readonly describe: (info: Info) => string;
  /** Manifest keys that come right after `version`: the scene's seed, hashes and renderer. */
  readonly identity: (info: Info) => Record<string, unknown>;
  /** Manifest keys that come right after `encodings`: what is particular to the scene. */
  readonly extra: (info: Info) => Record<string, unknown>;
  /** The command line, `process.argv.slice(2)` unless a test passes its own. */
  readonly argv?: readonly string[];
}

const sha = (buf: Uint8Array | string): string => createHash('sha256').update(buf).digest('hex');
const pad = (i: number): string => `f${String(i).padStart(4, '0')}.png`;
const b64 = (s: string): Uint8Array => new Uint8Array(Buffer.from(s, 'base64'));

/** Command-line reading shared by the CLIs built on `runPack`. */
export function cliOf(argv: readonly string[]): { flag: (name: string) => boolean; opt: (name: string, fallback?: string) => string | undefined } {
  return {
    flag: (name) => argv.includes(`--${name}`),
    opt: (name, fallback) => {
      const i = argv.indexOf(`--${name}`);
      return i >= 0 && argv[i + 1] !== undefined ? argv[i + 1] : fallback;
    },
  };
}

/**
 * Which frames to write: `--frames a..b` is an inclusive range, `--only 9,48,75` is a list (the bake spells it the same
 * way), and neither is the whole flight. Every frame is a pure function of its index, so a list costs nothing.
 */
export function wantedFrames(opt: (name: string) => string | undefined, frames: number): readonly number[] {
  const only = opt('only');
  if (only !== undefined) {
    // empty entries (a trailing comma) are skipped, but a list with no frame in it is an error, not "write nothing"; `Number(" ")` is 0
    const parts = only.split(',').map((p) => p.trim()).filter(Boolean);
    if (parts.length === 0) throw new Error(`--only wants frame indices, such as 9,48,75, not "${only}"`);
    const list = parts.map((p) => (/^\d+$/.test(p) ? Number(p) : Number.NaN));
    list.forEach((i, k) => {
      if (!Number.isInteger(i)) throw new Error(`--only ${only}: "${parts[k]}" is not a frame index`);
      if (i >= frames) throw new Error(`--only ${only}: frame ${i} is outside 0..${frames - 1}`);
    });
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

/** A whole-number option within bounds, or an error that names it: `Number("abc")` is NaN and would otherwise reach the browser as a size. */
function wholeNumber(opt: (name: string, fallback?: string) => string | undefined, name: string, fallback: string, min: number, max: number): number {
  const raw = (opt(name, fallback) as string).trim();
  const n = raw === '' ? Number.NaN : Number(raw);
  if (!Number.isInteger(n) || n < min || n > max) throw new Error(`--${name} wants a whole number from ${min} to ${max}, not "${raw}"`);
  return n;
}

/** The seed and the frame size the shared options ask for, checked. */
export function packOptions(opt: (name: string, fallback?: string) => string | undefined): { seed: number; width: number; height: number } {
  return {
    seed: wholeNumber(opt, 'seed', '1', 0, Number.MAX_SAFE_INTEGER),
    width: wholeNumber(opt, 'width', '1280', 16, 8192),
    height: wholeNumber(opt, 'height', '720', 16, 8192),
  };
}

async function bundle(entry: string, plugins: readonly Plugin[]): Promise<string> {
  const r = await build({
    entryPoints: [entry], bundle: true, format: 'iife', target: 'chrome120', write: false, minify: false,
    logLevel: 'silent', legalComments: 'none', plugins: [...plugins],
  });
  return (r.outputFiles[0] as { text: string }).text;
}

export async function runPack<Info extends PackPageInfo>(spec: PackSpec<Info>): Promise<void> {
  const { flag, opt } = cliOf(spec.argv ?? process.argv.slice(2));
  const { seed, width, height } = packOptions(opt);
  const outDir = resolve(process.cwd(), opt('out', 'pack') as string);
  const contactFile = opt('contact');
  const palette = spec.legend.map((e) => e.color);

  // Software GL by default, exactly as the bake does it: slower, but the same bytes on any machine with the same chromium.
  const glArgs = flag('gpu')
    ? ['--ignore-gpu-blocklist', '--enable-gpu-rasterization']
    : ['--use-angle=swiftshader', '--use-gl=angle', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'];

  const code = await bundle(spec.pageEntry, spec.plugins ?? []);
  const browser = await chromium.launch({ args: glArgs });
  try {
    const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
    page.on('pageerror', (e) => { throw e; });
    // The bake's virtual clock, stepped once per frame by the harness, so nothing in the page can read wall time.
    await page.clock.install({ time: 0 });
    await page.clock.pauseAt(60_000);
    await page.setContent(`<!doctype html><html><body style="margin:0;background:#000"><canvas id="c" width="${width}" height="${height}"></canvas></body></html>`);
    await page.addScriptTag({ content: code });
    const info = await page.evaluate(
      ([name, cfg]) => (globalThis as unknown as Record<string, PageApi<unknown, unknown>>)[name as string]!.init(cfg),
      [spec.global, { seed, width, height, ...spec.initExtra }] as const,
    ) as Info;
    const callFrame = (n: number) => page.evaluate(
      ([name, i]) => (globalThis as unknown as Record<string, PageApi<unknown, unknown>>)[name as string]!.frame(i as number),
      [spec.global, n] as const,
    ) as Promise<PackFrame>;

    const list = wantedFrames(opt, info.frames);
    const first = list[0] as number;
    const last = list[list.length - 1] as number;
    // The sheet shows the beats the flight names, as far as the frames that were asked for hold them.
    const wantContact = new Set(contactFile ? info.beats.map((b) => b.frameAt).filter((i) => list.includes(i)) : []);
    console.log(spec.describe(info));
    console.log(`control pack: ${list.length} frames of ${info.frames} (${first}..${last}), ${width}x${height}, into ${outDir}`);
    for (const kind of PASSES) mkdirSync(join(outDir, kind), { recursive: true });

    const files: { path: string; bytes: number; sha256: string }[] = [];
    const cameras: PackFrame['camera'][] = [];
    const keep = new Map<number, Record<PassFile, Uint8Array>>();
    let clock = 0;
    let idBlend = 0;
    const started = Date.now();
    let drawMs = 0;

    for (const i of list) {
      const want = Math.round((i * 1000) / info.fps);
      if (want > clock) { await page.clock.runFor(want - clock); clock = want; }
      const t0 = Date.now();
      const f = await callFrame(i);
      drawMs += Date.now() - t0;
      idBlend += f.idBlend;
      const written: Record<PassFile, Uint8Array> = {
        beauty: b64(f.beauty.slice(f.beauty.indexOf(',') + 1)),
        depth: encodeGray16(width, height, b64(f.depth)),
        normals: encodeRgb16(width, height, b64(f.normals)),
        ids: encodeIndexed8(width, height, b64(f.ids), palette),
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
      pack: spec.pack,
      version: PACK_VERSION,
      ...spec.identity(info),
      fps: info.fps,
      flightFrames: info.frames,
      frames: { first, last, count: list.length, written: list },
      size: { width, height },
      units: 'metres; t in seconds; angles in degrees',
      encodings: {
        beauty: spec.beauty,
        depth: {
          file: '16-bit grey PNG, one sample per pixel',
          meaning: "linear eye-space depth in metres, log-encoded between that frame's own near and far (camera.json)",
          decode: `z = near * (far / near) ** ((code - ${DEPTH_CODE_MIN}) / ${DEPTH_CODE_MAX - DEPTH_CODE_MIN})`,
          noGeometry: `code ${DEPTH_CODE_NONE} means no solid geometry (the sky id), not a surface on the eye`,
          relativeStep: { min: Math.min(...steps), max: Math.max(...steps), what: 'one code is this fraction of z' },
        },
        normals: {
          file: '16-bit RGB PNG',
          meaning: spec.normals ?? 'view-space unit normal, flat wherever the beauty material is flat',
          decode: `component = (code - ${NORMAL_CODE_ZERO}) / ${NORMAL_CODE_ZERO - 1}, so -1, 0 and +1 are exact`,
          noGeometry: `code ${NORMAL_CODE_ZERO} in all three channels: the zero vector, not a direction`,
        },
        ids: {
          file: '8-bit indexed PNG, drawn with no antialiasing, so one pixel is exactly one id',
          blendedPixelsMeans: 'pixels whose id came back between two ids, counted before rounding, over every frame written; 0 is the claim',
          meaning: 'the palette INDEX stored for a pixel is the legend id; the palette only decides what a viewer shows',
          legend: spec.legend.map((e) => ({ id: e.id, name: e.name, color: `#${e.color.toString(16).padStart(6, '0')}`, what: e.what })),
          classified: info.classified,
          blendedPixels: idBlend,
        },
      },
      ...spec.extra(info),
      files: files.sort((a, b) => (a.path < b.path ? -1 : 1)),
    };
    const contentHash = sha(manifest.files.map((f) => `${f.path} ${f.sha256}`).join('\n'));
    writeFileSync(join(outDir, 'manifest.json'), `${JSON.stringify({ ...manifest, contentHash }, null, 2)}\n`);
    const wall = (Date.now() - started) / 1000;
    console.log(`${files.length} files, content hash ${contentHash.slice(0, 16)}  (${wall.toFixed(1)} s, ${(drawMs / list.length).toFixed(0)} ms a frame in the page)`);

    if (contactFile) {
      if (keep.size === 0) throw new Error('--contact: none of the beat frames are in the rendered range');
      const jpeg = await contactSheet(page, keep, width, height);
      writeFileSync(resolve(process.cwd(), contactFile), jpeg);
      console.log(`contact sheet ${contactFile}  ${(jpeg.length / 1024).toFixed(0)} KiB`);
    }
  } finally {
    await browser.close();
  }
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
async function contactSheet(page: Page, keep: ReadonlyMap<number, Record<PassFile, Uint8Array>>, width: number, height: number): Promise<Buffer> {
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
