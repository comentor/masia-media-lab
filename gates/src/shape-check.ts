/**
 * The shape gate's reading side: a control pack on disk, and the frames of a model's output, as a directory of PNGs or as a film.
 * The judgement is `gates/shape.ts`; this file only fetches what it judges.
 *
 * A pack is read by its two JSON files and the two pictures the gate needs (depth, ids); the beauty frames are never opened, they
 * are the pack's own render and the gate is about a model's. Frame `i` of the output answers frame `written[i]` of the pack, so a
 * clip of 81 frames needs a pack of 81 frames (`--only` or a stride when the pack is made: the neural chapter does it).
 */
import { readdir, readFile, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { grabLumaFrames, probe, ToolError } from './ffmpeg.ts';
import { gateShape, scoreFrame, truthOf, type FrameShape } from './gates/shape.ts';
import { decodePng, lumaOf } from './png.ts';
import { DEFAULTS, type Thresholds } from './thresholds.ts';
import type { GateResult } from './types.ts';

export interface Pack {
  readonly dir: string;
  readonly width: number;
  readonly height: number;
  /** The flight's frame numbers the pack holds, in order. */
  readonly written: readonly number[];
  /** Per frame: the depth range its codes are log-encoded between (camera.json). */
  readonly range: ReadonlyMap<number, { readonly near: number; readonly far: number }>;
  /** The id of "nothing solid" in the legend. */
  readonly skyId: number;
}

const pad = (i: number): string => `f${String(i).padStart(4, '0')}.png`;

async function readJson(file: string): Promise<Record<string, unknown>> {
  try {
    return JSON.parse(await readFile(file, 'utf8')) as Record<string, unknown>;
  } catch (error) {
    throw new ToolError(`${file}: ${(error as Error).message}`);
  }
}

/** Reads `manifest.json` and `camera.json` of a pack. Throws a ToolError when it is not one. */
export async function readPack(dir: string): Promise<Pack> {
  const root = resolve(dir);
  const manifest = (await readJson(join(root, 'manifest.json'))) as {
    pack?: string;
    frames?: { written?: number[] };
    size?: { width?: number; height?: number };
    encodings?: { ids?: { legend?: Array<{ id: number; name: string }> } };
  };
  const camera = (await readJson(join(root, 'camera.json'))) as { frames?: Array<{ frame: number; near: number; far: number }> };
  const written = manifest.frames?.written;
  const width = manifest.size?.width;
  const height = manifest.size?.height;
  if (!Array.isArray(written) || written.length === 0 || !width || !height) throw new ToolError(`${root} is not a control pack: manifest.json has no frames or size`);
  const range = new Map<number, { near: number; far: number }>();
  for (const f of camera.frames ?? []) range.set(f.frame, { near: f.near, far: f.far });
  for (const n of written) if (!range.has(n)) throw new ToolError(`${root}: camera.json has no near/far for frame ${n}`);
  const sky = manifest.encodings?.ids?.legend?.find((e) => e.name === 'sky');
  return { dir: root, width, height, written, range, skyId: sky?.id ?? 0 };
}

/** The geometry edges of one frame of a pack. */
export async function packTruth(pack: Pack, frame: number, th: Thresholds = DEFAULTS): Promise<ReturnType<typeof truthOf>> {
  const [depthFile, idsFile] = await Promise.all([readFile(join(pack.dir, 'depth', pad(frame))), readFile(join(pack.dir, 'ids', pad(frame)))]);
  const depth = decodePng(depthFile);
  const ids = decodePng(idsFile);
  if (depth.width !== pack.width || depth.height !== pack.height || ids.width !== pack.width || ids.height !== pack.height) {
    throw new ToolError(`${pack.dir}: frame ${frame} is not ${pack.width}x${pack.height}`);
  }
  const { near, far } = pack.range.get(frame)!;
  return truthOf({ width: pack.width, height: pack.height, depth: depth.samples, ids: Uint8Array.from(ids.samples), near, far, skyId: pack.skyId }, th.shapeDepthJump);
}

/** The PNG files of a directory, in numeric-aware name order (so `f2.png` comes before `f10.png`). */
export async function pngFilesOf(dir: string): Promise<string[]> {
  const names = (await readdir(dir)).filter((n) => n.toLowerCase().endsWith('.png'));
  names.sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
  return names.map((n) => join(dir, n));
}

/** Where a clip comes from: a directory of PNG frames, or a film. */
export type ShapeSource = { readonly kind: 'dir'; readonly path: string } | { readonly kind: 'film'; readonly path: string };

export async function sourceOf(path: string): Promise<ShapeSource> {
  return (await stat(path)).isDirectory() ? { kind: 'dir', path } : { kind: 'film', path };
}

export interface ScoredClip {
  readonly frames: readonly FrameShape[];
  /** Set when the clip and the pack cannot be compared at all (frame count, size). */
  readonly mismatch: string | null;
}

export interface ScoreOptions {
  readonly thresholds?: Thresholds;
  readonly progress?: (line: string) => void;
}

/** Scores every frame of a clip against the pack; reports a mismatch of count or size instead of throwing. */
export async function scoreClip(source: ShapeSource, pack: Pack, opts: ScoreOptions = {}): Promise<ScoredClip> {
  const th = opts.thresholds ?? DEFAULTS;
  const say = opts.progress ?? (() => undefined);
  const sizeText = `${pack.width}x${pack.height}`;
  const frames: FrameShape[] = [];

  if (source.kind === 'dir') {
    const files = await pngFilesOf(source.path);
    if (files.length !== pack.written.length) {
      return { frames, mismatch: `the clip has ${files.length} PNG frames, the pack ${pack.written.length}: frame i answers pack frame written[i], so the counts must match` };
    }
    for (let i = 0; i < files.length; i += 1) {
      const img = decodePng(await readFile(files[i]!));
      if (img.width !== pack.width || img.height !== pack.height) return { frames, mismatch: `${files[i]} is ${img.width}x${img.height}, the pack is ${sizeText}` };
      frames.push(scoreFrame(pack.written[i]!, await packTruth(pack, pack.written[i]!, th), lumaOf(img), th));
      if ((i + 1) % 20 === 0) say(`scored ${i + 1} of ${files.length} frames`);
    }
    return { frames, mismatch: null };
  }

  const info = await probe(source.path);
  const v = info.video;
  if (!v) return { frames, mismatch: `${source.path} has no picture` };
  if (v.width !== pack.width || v.height !== pack.height) return { frames, mismatch: `the film is ${v.width}x${v.height}, the pack is ${sizeText}` };
  const lumas = await grabLumaFrames(source.path, v.width, v.height);
  if (lumas.length !== pack.written.length) {
    return { frames, mismatch: `the film has ${lumas.length} frames, the pack ${pack.written.length}: frame i answers pack frame written[i], so the counts must match` };
  }
  for (let i = 0; i < lumas.length; i += 1) {
    frames.push(scoreFrame(pack.written[i]!, await packTruth(pack, pack.written[i]!, th), lumas[i]!, th));
    if ((i + 1) % 20 === 0) say(`scored ${i + 1} of ${lumas.length} frames`);
  }
  return { frames, mismatch: null };
}

/** The whole gate: read the pack, score the clip, judge it. */
export async function checkShape(path: string, packDir: string, opts: ScoreOptions = {}): Promise<GateResult> {
  const th = opts.thresholds ?? DEFAULTS;
  const pack = await readPack(packDir);
  return gateShape(await scoreClip(await sourceOf(path), pack, opts), th);
}
