/**
 * The shape gate's reading side: a control pack on disk, and the frames of a model's output, as a directory of PNGs or as a film.
 * The judgement is `gates/shape.ts`; this file only fetches what it judges.
 *
 * A pack is read by its two JSON files and the two pictures the gate needs (depth, ids); the beauty frames are not opened, they
 * are the pack's own render and the gate is about a model's. Only the edge-strength diagnostic, which asks for it, reads them. Frame `i` of the output answers frame `written[i]` of the pack, so a
 * clip of 81 frames needs a pack of 81 frames (`--only` or a stride when the pack is made: the neural chapter does it).
 */
import { readdir, readFile, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { grabLumaFrames, probe, ToolError } from './ffmpeg.ts';
import { bodiesOf, clearSky, gateShape, scoreFrame, tolerancePx, truthOf, type FrameExtras, type FrameShape, type Neighbour, type Truth, type TruthInput } from './gates/shape.ts';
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

/** One frame of a pack as the gate reads it: its depth codes and ids, and the depth range the codes are encoded between. */
export async function packInput(pack: Pack, frame: number): Promise<TruthInput> {
  const [depthFile, idsFile] = await Promise.all([readFile(join(pack.dir, 'depth', pad(frame))), readFile(join(pack.dir, 'ids', pad(frame)))]);
  const depth = decodePng(depthFile);
  const ids = decodePng(idsFile);
  if (depth.width !== pack.width || depth.height !== pack.height || ids.width !== pack.width || ids.height !== pack.height) {
    throw new ToolError(`${pack.dir}: frame ${frame} is not ${pack.width}x${pack.height}`);
  }
  const { near, far } = pack.range.get(frame)!;
  return { width: pack.width, height: pack.height, depth: depth.samples, ids: Uint8Array.from(ids.samples), near, far, skyId: pack.skyId };
}

/** The geometry edges of one frame of a pack. */
export async function packTruth(pack: Pack, frame: number, th: Thresholds = DEFAULTS): Promise<ReturnType<typeof truthOf>> {
  return truthOf(await packInput(pack, frame), th.shapeDepthJump);
}

/** The luma of the pack's own render of one frame (`beauty/`), for the edge-strength diagnostic. */
async function packLuma(pack: Pack, frame: number): Promise<Uint8Array> {
  let bytes: Uint8Array;
  try {
    bytes = await readFile(join(pack.dir, 'beauty', pad(frame)));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw new ToolError(`${pack.dir} has no beauty frame ${pad(frame)}: the edge-strength diagnostic reads the pack's own render`);
    throw error;
  }
  const img = decodePng(bytes);
  if (img.width !== pack.width || img.height !== pack.height) throw new ToolError(`${pack.dir}: beauty frame ${frame} is ${img.width}x${img.height}, the pack is ${pack.width}x${pack.height}`);
  return lumaOf(img);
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
  /** Only with `ScoreOptions.own`: the correlation of each of the pack's own beauty frames under this same gate, in clip order (see `ShapeInput.own`). */
  readonly own?: readonly number[];
}

export interface ScoreOptions {
  readonly thresholds?: Thresholds;
  readonly progress?: (line: string) => void;
  /**
   * The temporal diagnostic: also read every output frame against the pack frames up to this many places before and after its own
   * (0, the default, reads only its own). Judges nothing: it says whether the shapes are there, only at another frame.
   */
  readonly temporalRadius?: number;
  /**
   * The edge-strength diagnostic: also read the pack's own beauty frames, and say how hard the output's edges are along the
   * geometry's compared with the render's. Judges nothing. Off by default: it is the one reading that opens the beauty frames.
   */
  readonly edgeStrength?: boolean;
  /**
   * The per-body diagnostic: for the bodies of the pack at least this many pixels across (0, the default, reads none), the share of
   * each body's outline the output keeps. Judges nothing.
   */
  readonly bodiesPx?: number;
  /**
   * The sky diagnostic: of the pixels the pack marks as sky (kept clear of every other id by the gate's tolerance), the share that is lit in the
   * output. Judges nothing: the correlation reads edges and cannot fail a sky that turned from black to blue.
   */
  readonly sky?: boolean;
  /**
   * Also read the pack's own beauty frames with this same gate (`scoreClip` on `beauty/`), so that the gate can judge each frame at the lower of
   * the bar and the pack's own reading of that frame less `shapeOwnMargin`. Off by default: it opens the beauty frames and scores the clip's
   * length again. A pack without them, or with a different count, is an error and not a verdict.
   */
  readonly own?: boolean;
}

/** The pack's truths of the frames around the one being scored, each read once while it is still needed (frames are scored in order). */
function truthsAround(pack: Pack, th: Thresholds, radius: number): { at(place: number): Promise<Truth>; neighbours(place: number): Promise<Neighbour[]> } {
  const held = new Map<number, Promise<Truth>>();
  const at = (place: number): Promise<Truth> => {
    for (const k of held.keys()) if (k < place - radius) held.delete(k);
    let truth = held.get(place);
    if (!truth) {
      truth = packTruth(pack, pack.written[place]!, th);
      held.set(place, truth);
    }
    return truth;
  };
  return {
    at,
    async neighbours(place: number): Promise<Neighbour[]> {
      const found: Neighbour[] = [];
      for (let offset = -radius; offset <= radius; offset += 1) {
        if (offset === 0 || place + offset < 0 || place + offset >= pack.written.length) continue;
        found.push({ offset, truth: await at(place + offset) });
      }
      return found;
    },
  };
}

/** Scores every frame of a clip against the pack; reports a mismatch of count or size instead of throwing. */
export async function scoreClip(source: ShapeSource, pack: Pack, opts: ScoreOptions = {}): Promise<ScoredClip> {
  const clip = await scoreFrames(source, pack, opts);
  if (!opts.own || clip.mismatch !== null) return clip;
  const beauty = join(pack.dir, 'beauty');
  try {
    await stat(beauty);
  } catch {
    throw new ToolError(`${pack.dir} has no beauty/ directory: reading the pack's own render (own) needs the pack's beauty frames`);
  }
  const own = await scoreFrames({ kind: 'dir', path: beauty }, pack, { ...(opts.thresholds ? { thresholds: opts.thresholds } : {}), ...(opts.progress ? { progress: opts.progress } : {}) });
  if (own.mismatch !== null) throw new ToolError(`the pack's own beauty frames cannot be read frame by frame: ${own.mismatch}`);
  return { ...clip, own: own.frames.map((f) => f.correlation) };
}

async function scoreFrames(source: ShapeSource, pack: Pack, opts: ScoreOptions): Promise<ScoredClip> {
  const th = opts.thresholds ?? DEFAULTS;
  const say = opts.progress ?? (() => undefined);
  const sizeText = `${pack.width}x${pack.height}`;
  const frames: FrameShape[] = [];
  const radius = opts.temporalRadius ?? 0;
  if (!Number.isInteger(radius) || radius < 0) throw new RangeError(`the temporal radius is a whole number of places, 0 or more, got ${radius}`);
  const truths = truthsAround(pack, th, radius);
  const bodiesPx = opts.bodiesPx ?? 0;
  if (!Number.isFinite(bodiesPx) || bodiesPx < 0) throw new RangeError(`the smallest body is a number of pixels across, 0 or more, got ${bodiesPx}`);
  const extrasAt = async (i: number): Promise<FrameExtras> => {
    const frame = pack.written[i]!;
    const input = bodiesPx > 0 || opts.sky ? await packInput(pack, frame) : undefined; // read once for both
    return {
      ...(opts.edgeStrength ? { strength: { packLuma: await packLuma(pack, frame) } } : {}),
      ...(input && bodiesPx > 0 ? { bodies: { bodies: bodiesOf(input, th.shapeDepthJump), minPx: bodiesPx } } : {}),
      ...(input && opts.sky ? { sky: { clear: clearSky(input.ids, input.width, input.height, input.skyId, tolerancePx(input.width, th)) } } : {}),
    };
  };
  const scoreAt = async (i: number, luma: Uint8Array): Promise<FrameShape> =>
    scoreFrame(pack.written[i]!, await truths.at(i), luma, th, radius > 0 ? await truths.neighbours(i) : [], opts.edgeStrength || bodiesPx > 0 || opts.sky ? await extrasAt(i) : {});

  if (source.kind === 'dir') {
    const files = await pngFilesOf(source.path);
    if (files.length !== pack.written.length) {
      return { frames, mismatch: `the clip has ${files.length} PNG frames, the pack ${pack.written.length}: frame i answers pack frame written[i], so the counts must match` };
    }
    for (let i = 0; i < files.length; i += 1) {
      const img = decodePng(await readFile(files[i]!));
      if (img.width !== pack.width || img.height !== pack.height) return { frames, mismatch: `${files[i]} is ${img.width}x${img.height}, the pack is ${sizeText}` };
      frames.push(await scoreAt(i, lumaOf(img)));
      if ((i + 1) % 20 === 0) say(`scored ${i + 1} of ${files.length} frames`);
    }
    return { frames, mismatch: null };
  }

  const info = await probe(source.path);
  const v = info.video;
  if (!v) return { frames, mismatch: `${source.path} has no picture` };
  if (v.width !== pack.width || v.height !== pack.height) return { frames, mismatch: `the film is ${v.width}x${v.height}, the pack is ${sizeText}` };
  // the count is read from the container before a frame is decoded, and the decoding stops one frame past the pack's: a film of
  // thousands of frames is a mismatch, not a few gigabytes of grey in memory
  if (v.packets !== null && v.packets !== pack.written.length) {
    return { frames, mismatch: `the film has ${v.packets} frames, the pack ${pack.written.length}: frame i answers pack frame written[i], so the counts must match` };
  }
  const lumas = await grabLumaFrames(source.path, v.width, v.height, pack.written.length + 1);
  if (lumas.length !== pack.written.length) {
    const have = lumas.length > pack.written.length ? `more than ${pack.written.length}` : String(lumas.length);
    return { frames, mismatch: `the film has ${have} frames, the pack ${pack.written.length}: frame i answers pack frame written[i], so the counts must match` };
  }
  for (let i = 0; i < lumas.length; i += 1) {
    frames.push(await scoreAt(i, lumas[i]!));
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
