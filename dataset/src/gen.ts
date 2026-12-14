/**
 * The generator: clips of paired data, each a seeded world, a seeded camera path that keeps clear of it, and per frame the
 * clean frame with its depth, normals, object mask and camera.
 *
 *   pnpm --filter @masia-media-lab/dataset gen -- --world city --clips 8 --seed 1 --frames 48 --size 640x360 --out data
 *   pnpm --filter @masia-media-lab/dataset gen -- --world city,island --clips 2 --seed 1 --frames 16 --size 256x144 --out sample
 *
 * Options: `--world` (city, island, or both, comma-separated: `--clips` is per world), `--clips N`, `--seed S` (the
 * dataset's seed; every clip's world and path seeds are derived from it), `--frames F` (at 24 fps), `--size WxH`, `--out
 * DIR` (must be missing or empty), `--gpu` (hardware GL: faster, and the bytes are that GPU's, not the software GL's).
 *
 * The path is planned in node against the world's clearance; the page builds the same world from the same seed and
 * reports its content hash, and the generator stops if node and page disagree. Nothing is written but the folder.
 */
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ID_LEGEND as CITY_LEGEND, intrinsicsOf, NORMAL_CODE_ZERO } from '@masia-media-lab/city/pack';
import { decodePng, encodeGray16, encodeIndexed8, encodeRgb8 } from '@masia-media-lab/city/png';
import { mulberry32 } from '@masia-media-lab/city/rng';
import { ID_LEGEND as ISLAND_LEGEND } from '@masia-media-lab/island/classes';
import { cityShotWorld } from './city-world.ts';
import {
  CAMERA_CONVENTION, clipName, encodeNormal8, ENCODINGS, FORMAT, FORMAT_VERSION, FPS, frameFile, LIMITS, pathSeedOf, SEED_DERIVATION, SIGNALS,
  WORLDS, worldSeedOf, type WorldName,
} from './format.ts';
import { islandShotWorld } from './island-world.ts';
import { clipCameras, planPath, type ClipCamera } from './path.ts';
import { openRenderer, type Renderer } from './render.ts';
import { sealClip, writeIndex, type ManifestLine } from './seal.ts';
import { invertRigid } from './camera.ts';

export interface GenOptions {
  readonly worlds: readonly WorldName[];
  /** Clips per world. */
  readonly clips: number;
  readonly seed: number;
  readonly frames: number;
  readonly width: number;
  readonly height: number;
  readonly out: string;
  readonly gpu?: boolean;
  readonly log?: (line: string) => void;
}

export interface ClipTiming {
  readonly clip: string;
  /** Building the world and planning its path in node, seconds. */
  readonly planS: number;
  /** Drawing and writing every frame (page start included), seconds. */
  readonly renderS: number;
}

export interface GenResult {
  readonly lines: readonly ManifestLine[];
  readonly manifestSha256: string;
  readonly timings: readonly ClipTiming[];
  readonly browser: string;
}

export const LEGENDS: Readonly<Record<WorldName, readonly { readonly id: number; readonly name: string; readonly color: number; readonly what: string }[]>> = {
  city: CITY_LEGEND,
  island: ISLAND_LEGEND,
};

/** What a mask's id means in each world, in one sentence: the city's ids are bodies, the island's are land-cover zones. */
export const ID_KIND: Readonly<Record<WorldName, string>> = {
  city: 'object classes: every pixel of a body carries its class id, and bodies of one class share it (all homes are 7)',
  island: "land-cover zones of one continuous surface: a border between two land ids is a change of what the ground is called, not an edge in the geometry; only sky, sea and land borders are edges",
};

/** What moves in a world while a clip runs: nothing solid, so the reprojection check may use every covered pixel. */
export const MOTION: Readonly<Record<WorldName, string>> = {
  city: 'no solid surface moves; the aurora curtains change with time, and they are not solid (id 0, no depth)',
  island: 'nothing moves: the ground and the sea are still',
};

const b64 = (s: string): Uint8Array => new Uint8Array(Buffer.from(s, 'base64'));

/** The frame without its alpha. The canvas is opaque, so the alpha is 255 everywhere; anything else is an error, not dropped. */
function frameRgb(png: Uint8Array, width: number, height: number): Uint8Array {
  const img = decodePng(png);
  if (img.width !== width || img.height !== height || img.depth !== 8 || img.channels < 3) {
    throw new Error(`frame: ${img.width}x${img.height}, ${img.depth}-bit, ${img.channels} channels; wanted ${width}x${height} 8-bit RGB(A)`);
  }
  const rgb = new Uint8Array(width * height * 3);
  for (let p = 0; p < width * height; p += 1) {
    for (let c = 0; c < 3; c += 1) rgb[p * 3 + c] = img.samples[p * img.channels + c] as number;
    if (img.channels === 4 && img.samples[p * 4 + 3] !== 255) throw new Error(`frame: pixel ${p} has alpha ${img.samples[p * 4 + 3]}, not 255`);
  }
  return rgb;
}

/** The page's 16-bit big-endian normals as 8-bit codes; the zero vector stays the zero vector. */
function normals8(bytes16: Uint8Array): Uint8Array {
  const out = new Uint8Array(bytes16.length / 2);
  for (let k = 0; k < out.length; k += 1) {
    const code = ((bytes16[k * 2] as number) << 8) | (bytes16[k * 2 + 1] as number);
    out[k] = encodeNormal8((code - NORMAL_CODE_ZERO) / (NORMAL_CODE_ZERO - 1));
  }
  return out;
}

const round = (x: number, digits = 6): number => Number(x.toFixed(digits));

/** One world, as the generator needs it: the path's world, its sampler, what meta.json says of it. */
function shotWorld(world: WorldName, seed: number) {
  return world === 'city' ? cityShotWorld(seed) : islandShotWorld(seed);
}

async function writeClip(r: Renderer, o: GenOptions, world: WorldName, index: number, root: string): Promise<{ line: ManifestLine; timing: ClipTiming }> {
  const name = clipName(world, index);
  const worldSeed = worldSeedOf(o.seed, world, index);
  const pathSeed = pathSeedOf(o.seed, world, index);
  const t0 = performance.now();
  const w = shotWorld(world, worldSeed);
  const plan = planPath(w, mulberry32(pathSeed), w.sample, o.frames, FPS);
  const cameras: ClipCamera[] = clipCameras(w, plan.move, o.frames, FPS);
  const planS = (performance.now() - t0) / 1000;

  const dir = join(root, name);
  for (const s of SIGNALS) mkdirSync(join(dir, s), { recursive: true });
  const legend = LEGENDS[world];
  const palette = legend.map((e) => e.color);
  const extrinsics: number[][] = [];
  let idBlend = 0;
  const t1 = performance.now();
  const info = await r.clip({ world, seed: worldSeed, width: o.width, height: o.height }, cameras, FPS, (i, f) => {
    const file = frameFile(i);
    writeFileSync(join(dir, 'frames', file), encodeRgb8(o.width, o.height, frameRgb(b64(f.frame.slice(f.frame.indexOf(',') + 1)), o.width, o.height)));
    writeFileSync(join(dir, 'depth', file), encodeGray16(o.width, o.height, b64(f.depth)));
    writeFileSync(join(dir, 'normals', file), encodeRgb8(o.width, o.height, normals8(b64(f.normals))));
    const ids = b64(f.masks);
    for (const id of ids) if (id >= palette.length) throw new Error(`${name} frame ${i}: id ${id} is not in the ${world} legend`);
    writeFileSync(join(dir, 'masks', file), encodeIndexed8(o.width, o.height, ids, palette));
    extrinsics[i] = [...f.worldToCamera];
    idBlend += f.idBlend;
  });
  if (info.identity !== w.identity) throw new Error(`${name}: node built world ${w.identity}, the page built ${info.identity}`);
  if (idBlend !== 0) throw new Error(`${name}: ${idBlend} mask pixels came back between two ids`);

  const intr = intrinsicsOf(o.width, o.height, w.fovDeg);
  const K = [intr.focalPx, 0, intr.principalPointPx[0], 0, intr.focalPx, intr.principalPointPx[1], 0, 0, 1];
  const camera = {
    convention: CAMERA_CONVENTION,
    fps: FPS,
    intrinsics: intr,
    frames: cameras.map((c, i) => ({
      frame: i,
      t: round(i / FPS),
      near: c.near,
      far: c.far,
      K,
      eye: c.position,
      target: c.target,
      up: c.up,
      distanceM: round(c.distance, 3),
      clearanceM: round(c.clearanceM, 3),
      worldToCamera: extrinsics[i] as number[],
      cameraToWorld: invertRigid(extrinsics[i] as number[]),
    })),
  };
  writeFileSync(join(dir, 'camera.json'), `${JSON.stringify(camera, null, 2)}\n`);

  const m = plan.move;
  const meta = {
    format: FORMAT,
    version: FORMAT_VERSION,
    clip: name,
    world,
    index,
    seeds: { dataset: o.seed, world: worldSeed, path: pathSeed, derivation: SEED_DERIVATION },
    fps: FPS,
    frames: o.frames,
    size: { width: o.width, height: o.height },
    worldParams: w.params,
    path: {
      kind: m.kind,
      subject: m.subject,
      formula: 'eye(t) = F + T t + D0 exp(rho t) dir(az0 + az t, el0 + el t); look(t) = F + T t + P t; dir(a, e) = (cos e cos a, sin e, cos e sin a)',
      // full precision: `verify` recomputes every eye and look point from these numbers and compares them to camera.json
      focus: m.focus,
      distance0: m.distance0,
      azimuth0: m.azimuth0,
      elevation0: m.elevation0,
      azimuthRate: m.azimuthRate,
      elevationRate: m.elevationRate,
      distanceRate: m.distanceRate,
      truck: m.truck,
      pan: m.pan,
      attempts: plan.attempts,
      refused: plan.refusals,
      minClearanceM: round(plan.check.minClearanceM, 3),
      clearanceMarginM: w.margin,
    },
    render: {
      browser: `Chromium ${r.version}`,
      gl: info.gl,
      softwareGl: !o.gpu,
      // the PNG bytes are this zlib's deflate of the samples; another zlib may compress them to other bytes, same pixels
      zlib: process.versions.zlib,
      triangles: info.triangles,
      worldIdentity: info.identity,
    },
    masks: { idKind: ID_KIND[world], legend: legend.map((e) => ({ id: e.id, name: e.name, color: `#${e.color.toString(16).padStart(6, '0')}`, what: e.what })), classified: info.classified, blendedPixels: idBlend },
    motion: MOTION[world],
    encodings: ENCODINGS,
  };
  const line = sealClip(root, name, meta, {
    world, index, datasetSeed: o.seed, worldSeed, frames: o.frames, width: o.width, height: o.height, fps: FPS, shot: m.kind, subject: m.subject,
  });
  return { line, timing: { clip: name, planS, renderS: (performance.now() - t1) / 1000 } };
}

export async function generate(o: GenOptions): Promise<GenResult> {
  const log = o.log ?? ((s: string) => console.log(s));
  const root = resolve(o.out);
  if (existsSync(root) && readdirSync(root).length > 0) throw new Error(`--out ${o.out}: the folder is not empty; the generator writes only into a new or empty folder`);
  mkdirSync(root, { recursive: true });
  const r = await openRenderer({ gpu: o.gpu });
  const lines: ManifestLine[] = [];
  const timings: ClipTiming[] = [];
  try {
    for (const world of o.worlds) {
      for (let index = 0; index < o.clips; index += 1) {
        const { line, timing } = await writeClip(r, o, world, index, root);
        lines.push(line);
        timings.push(timing);
        log(`${line.clip}  world seed ${String(line.worldSeed).padStart(6)}  ${line.shot.padEnd(5)} ${line.subject.padEnd(20)}  ${(line.bytes / 1024).toFixed(0).padStart(6)} KiB  plan ${timing.planS.toFixed(2)} s  render ${timing.renderS.toFixed(2)} s`);
      }
    }
    const manifestSha256 = writeIndex(root, lines, `Chromium ${r.version}`);
    return { lines, manifestSha256, timings, browser: r.version };
  } finally {
    await r.close();
  }
}

/** The command line, checked: every number is a whole number in its bounds, every world a known one. */
export function parseGenArgs(argv: readonly string[]): GenOptions {
  const opt = (name: string): string | undefined => {
    const i = argv.indexOf(`--${name}`);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const whole = (name: keyof typeof LIMITS | 'seed', raw: string | undefined, fallback: number): number => {
    const v = raw === undefined ? fallback : Number(raw);
    const [lo, hi] = name === 'seed' ? [0, 2 ** 32 - 1] : LIMITS[name];
    if (!Number.isInteger(v) || v < lo || v > hi) throw new Error(`--${name} wants a whole number from ${lo} to ${hi}, not "${raw}"`);
    return v;
  };
  const worlds = (opt('world') ?? 'city').split(',').map((s) => s.trim()).filter(Boolean);
  for (const w of worlds) if (!(WORLDS as readonly string[]).includes(w)) throw new Error(`--world wants ${WORLDS.join(', ')} or a comma list of them, not "${w}"`);
  const size = opt('size') ?? '256x144';
  const m = /^(\d+)x(\d+)$/.exec(size);
  if (!m) throw new Error(`--size wants WxH, such as 256x144, not "${size}"`);
  const out = opt('out');
  if (!out) throw new Error('--out DIR is required');
  return {
    worlds: [...new Set(worlds)] as WorldName[],
    clips: whole('clips', opt('clips'), 1),
    seed: whole('seed', opt('seed'), 1),
    frames: whole('frames', opt('frames'), 16),
    width: whole('width', m[1], 0),
    height: whole('height', m[2], 0),
    out,
    gpu: argv.includes('--gpu'),
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const started = performance.now();
  // pnpm passes the `--` that separates its own options through; it is not an option of ours
  const parsed = parseGenArgs(process.argv.slice(2).filter((a) => a !== '--'));
  // `pnpm --filter … gen` runs in the package folder; a relative --out means the folder the command was typed in
  const o = { ...parsed, out: resolve(process.env.INIT_CWD ?? process.cwd(), parsed.out) };
  generate(o).then((res) => {
    const clips = res.timings.length;
    const plan = res.timings.reduce((n, t) => n + t.planS, 0);
    const render = res.timings.reduce((n, t) => n + t.renderS, 0);
    const bytes = res.lines.reduce((n, l) => n + l.bytes, 0);
    console.log(`${clips} clips, ${(bytes / 1048576).toFixed(2)} MiB, manifest sha256 ${res.manifestSha256}`);
    console.log(`per clip: plan ${(plan / clips).toFixed(2)} s, render ${(render / clips).toFixed(2)} s; wall ${((performance.now() - started) / 1000).toFixed(1)} s (${res.browser}${o.gpu ? ', GPU' : ', software GL'})`);
  }).catch((e: unknown) => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  });
}
