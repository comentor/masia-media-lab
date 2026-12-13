/**
 * Prepare: a seed and a frame count in, a control pack and the two files a depth-conditioned video model is given out.
 *
 *   <out>/pack/           the control pack of the chosen frames (city: beauty, depth, normals, ids, camera.json, manifest.json): the
 *                         ground truth the shape gate holds the model's output against
 *   <out>/control.mp4     the control video at the model's frame rate: the pack's depth as 8 bits, near bright, or its geometry's edges,
 *                         or both (control.ts)
 *   <out>/ref.png         one of the pack's beauty frames, byte for byte (the first unless `refFrame` says another): the model's reference
 *   <out>/prepared.json   what was asked and the hashes of what came out
 *
 * The flight has 180 frames at 30 fps; a clip of N frames takes N of them evenly spaced over the whole flight (so it ends on the
 * city under its aurora, as the film does), or every `stride`-th from the start. Frame i of the clip is `indexes[i]` of the flight and
 * the gate answers frame i of the output with frame `indexes[i]` of the pack.
 */
import { spawn } from 'node:child_process';
import { copyFile, mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { decodePng, readPack, type Pack } from '@masia-media-lab/gates';
import { clipDepthOf, combineEdges, CONTROL_FLOOR, depthGrey, EDGE_DEFAULTS, edgeFrame, encodeControlVideo, geometryEdges, type ClipDepth, type ControlCodec, type ControlKind, type DepthMap, type EdgeOptions } from './control.ts';

/** Frames in the city's flight. Checked against the pack's own manifest after the render, so a change in the city is an error here, not a silent one. */
export const FLIGHT_FRAMES = 180;

export interface PrepareOptions {
  readonly seed: number;
  readonly out: string;
  readonly frames: number;
  readonly width: number;
  readonly height: number;
  readonly fps: number;
  /** Take every stride-th flight frame from 0 instead of spreading `frames` over the whole flight. */
  readonly stride?: number;
  /** Which frame of the clip is the model's reference image: see `refPosition` (default: the first). */
  readonly refFrame?: string;
  /** What the control video shows (default: the depth). */
  readonly control?: ControlKind;
  /** For the controls that draw edges: the crease angle and the size under which a body is a dot (default: control.ts EDGE_DEFAULTS). */
  readonly edges?: Partial<EdgeOptions>;
  /** How the depth becomes grey, for the controls that draw it (default: minmax) and how the control video is compressed (default: h264). */
  readonly depthMap?: DepthMap;
  readonly codec?: ControlCodec;
  /** Keep a pack already prepared in `out` for the same request instead of rendering it again. */
  readonly reuse?: boolean;
  readonly progress?: (line: string) => void;
}

export interface Prepared {
  readonly dir: string;
  readonly packDir: string;
  readonly controlFile: string;
  readonly refFile: string;
  readonly indexes: readonly number[];
  readonly width: number;
  readonly height: number;
  readonly fps: number;
  readonly seed: number;
  readonly controlSha256: string;
  readonly refSha256: string;
  /** The pack's own content hash (city's manifest): the same seed and size give the same one. */
  readonly packHash: string;
  /** What the control video shows, and for the controls that draw edges, how. */
  readonly control: ControlKind;
  readonly edges: EdgeOptions | null;
  /** How the depth is mapped to grey (null for the control that does not draw the depth), how the video is compressed, and for `clip` the depths its scale ends at. */
  readonly depthMap: DepthMap | null;
  readonly codec: ControlCodec;
  readonly clipDepth: ClipDepth | null;
  /** The place in the clip of the frame `ref.png` is (0 is the first), and that frame's number in the flight. */
  readonly refPosition: number;
  readonly refFlightFrame: number;
  /** True when the pack, the control video and the reference frame of this request were all in `out` and were kept. */
  readonly reused: boolean;
  /** True when the pack was kept (the control video and the reference frame are made again when the request for them changed). */
  readonly packReused: boolean;
}

/** Which flight frames a clip of `count` frames is made of. Pure. */
export function pickFrames(count: number, flightFrames: number = FLIGHT_FRAMES, stride?: number): number[] {
  if (!Number.isInteger(count) || count < 1) throw new RangeError(`a clip needs at least one frame, got ${count}`);
  if (stride !== undefined) {
    if (!Number.isInteger(stride) || stride < 1) throw new RangeError(`the stride is a whole number of frames, 1 or more, got ${stride}`);
    if ((count - 1) * stride >= flightFrames) throw new RangeError(`${count} frames at a stride of ${stride} run past the ${flightFrames}-frame flight`);
    return Array.from({ length: count }, (_, k) => k * stride);
  }
  if (count > flightFrames) throw new RangeError(`the flight has ${flightFrames} frames, a clip of ${count} cannot be made of distinct ones`);
  if (count === 1) return [0];
  return Array.from({ length: count }, (_, k) => Math.round((k * (flightFrames - 1)) / (count - 1)));
}

/**
 * Which frame of the clip is the model's reference image: `first` (the default), `mid` (the frame 45 % of the way through the clip),
 * `k<n>` (the n-th frame of the clip, from 0) or a flight frame number, which must be one the clip holds. The reference is an appearance
 * donor: the model was trained with a frame from elsewhere in the same clip, and the first frame of this flight is a close-up of one sphere.
 * Returns the position in the clip. Pure.
 */
export function refPosition(spec: string | undefined, indexes: readonly number[]): number {
  const text = (spec ?? 'first').trim();
  const last = indexes.length - 1;
  if (text === 'first') return 0;
  if (text === 'mid') return Math.round(0.45 * last);
  const place = /^k(\d+)$/.exec(text);
  if (place) {
    const k = Number(place[1]);
    if (k > last) throw new RangeError(`the reference frame ${text} is not in a clip of ${indexes.length} frames (k0 to k${last})`);
    return k;
  }
  if (/^\d+$/.test(text)) {
    const at = indexes.indexOf(Number(text));
    if (at >= 0) return at;
    const near = [...indexes].sort((a, b) => Math.abs(a - Number(text)) - Math.abs(b - Number(text)) || a - b).slice(0, 2).sort((a, b) => a - b);
    throw new RangeError(`flight frame ${text} is not one of this clip's frames; the nearest are ${near.map((n) => `${n} (k${indexes.indexOf(n)})`).join(' and ')}`);
  }
  throw new RangeError(`--ref-frame wants first, mid, k<n> (a place in the clip) or a flight frame number, got '${text}'`);
}

const sha = (bytes: Uint8Array | string): string => createHash('sha256').update(bytes).digest('hex');
const pad = (i: number): string => `f${String(i).padStart(4, '0')}.png`;

/** The city's control command, run as a process: it owns the browser, and a failure there is a failure there. */
async function renderPack(opts: PrepareOptions, indexes: readonly number[], packDir: string): Promise<void> {
  const script = createRequire(import.meta.url).resolve('@masia-media-lab/city/control');
  const args = [
    '--experimental-strip-types', script, '--out', packDir, '--seed', String(opts.seed), '--width', String(opts.width), '--height', String(opts.height),
    '--only', indexes.join(','),
  ];
  const child = spawn(process.execPath, args, { cwd: dirname(script), stdio: ['ignore', 'pipe', 'pipe'] });
  let tail = '';
  let pending = '';
  const take = (d: Buffer): void => {
    pending += d.toString('utf8');
    const lines = pending.split('\n');
    pending = lines.pop() ?? '';
    for (const line of lines) {
      tail = `${tail}${line}\n`.slice(-2000);
      if (line.startsWith('frame ') || line.startsWith('control pack') || line.startsWith('city seed')) opts.progress?.(`city: ${line}`);
    }
  };
  child.stdout.on('data', take);
  child.stderr.on('data', take);
  const code = await new Promise<number>((resolve, reject) => {
    child.on('error', reject);
    child.on('close', (c) => resolve(c ?? -1));
  });
  if (code !== 0) throw new Error(`the city's control command failed (exit ${code}); it needs a headless Chromium (pnpm exec playwright install chromium):\n${tail.trim()}`);
}

// -- what is written down about a prepared directory ----------------------------------------------------------------------------------

/** The part of a request that decides which pack is rendered. */
interface PackRequest {
  readonly seed: number;
  readonly indexes: readonly number[];
  readonly width: number;
  readonly height: number;
}

/** The part that decides the files made from the pack, which can be made again without rendering the pack again. */
interface MappingRequest {
  readonly floor: number;
  readonly fps: number;
  /** The place in the clip of the reference frame. */
  readonly ref: number;
  /** Absent in a prepared.json written before the control could be chosen: the depth. */
  readonly control?: ControlKind;
  /** Only for the controls that draw edges. */
  readonly edges?: EdgeOptions;
  /** Absent in a prepared.json written before these could be chosen: minmax and h264. */
  readonly depthMap?: DepthMap;
  readonly codec?: ControlCodec;
}

/** A mapping as one string, with what a file written before a knob existed did by default filled in: two mappings make the same files when their keys are equal. */
const mappingKey = (m: MappingRequest): string => {
  const kind = m.control ?? 'depth';
  return JSON.stringify([
    m.floor, m.fps, m.ref, kind,
    kind === 'depth' ? null : [m.edges?.creaseDeg ?? null, m.edges?.lodRadiusPx ?? null],
    kind === 'edges' ? null : (m.depthMap ?? 'minmax'), // the control that draws no depth has no use for its map
    m.codec ?? 'h264',
  ]);
};

interface PreparedFile {
  readonly request: PackRequest;
  readonly mapping: MappingRequest;
  readonly controlSha256: string;
  readonly refSha256: string;
  readonly packHash: string;
  /** The depths a `clip` depth map ends at: derived from the pack, kept so the contact sheet need not read the whole clip again. */
  readonly clipDepth?: ClipDepth;
}

/**
 * Reads prepared.json, including the first version of it: there the request held the fps and the floor too and nothing said which
 * frame was the reference (the first). A directory prepared by an earlier version reads as the request it was made for.
 */
function readPrepared(raw: string): PreparedFile {
  const had = JSON.parse(raw) as { request: PackRequest & { fps: number; floor: number }; mapping?: MappingRequest; controlSha256: string; refSha256: string; packHash: string; clipDepth?: ClipDepth };
  const { seed, indexes, width, height } = had.request;
  return {
    request: { seed, indexes, width, height },
    mapping: had.mapping ?? { floor: had.request.floor, fps: had.request.fps, ref: 0 },
    controlSha256: had.controlSha256,
    refSha256: had.refSha256,
    packHash: had.packHash,
    ...(had.clipDepth ? { clipDepth: had.clipDepth } : {}),
  };
}

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/** What the control frames are made by: the kind, how the edges are drawn, and how the depth becomes grey. */
interface ControlSpec {
  readonly kind: ControlKind;
  readonly edges: EdgeOptions;
  readonly depthMap: DepthMap;
  readonly clip: ClipDepth | null;
}

/** One 8-bit control frame of the pack, of the kind asked for. */
async function controlGrey(spec: ControlSpec, pack: Pack, frame: number): Promise<Uint8Array> {
  const { kind, edges } = spec;
  const depth = decodePng(await readFile(join(pack.dir, 'depth', pad(frame))));
  const range = pack.range.get(frame)!;
  const grey = kind === 'edges' ? new Uint8Array(0) : depthGrey(spec.depthMap, depth.samples, range.near, range.far, spec.clip);
  if (kind === 'depth') return grey;
  const ids = decodePng(await readFile(join(pack.dir, 'ids', pad(frame))));
  const normals = decodePng(await readFile(join(pack.dir, 'normals', pad(frame))));
  if (normals.channels !== 3 || normals.depth !== 16) throw new Error(`${pack.dir}: the normals of frame ${frame} are not a 16-bit RGB picture`);
  const lines = geometryEdges({ width: pack.width, height: pack.height, depth: depth.samples, ids: Uint8Array.from(ids.samples), normals: normals.samples, near: range.near, far: range.far, skyId: pack.skyId }, edges);
  return kind === 'edges' ? edgeFrame(lines) : combineEdges(kind, grey, lines);
}

async function* controlGreys(spec: ControlSpec, pack: Pack, frames: readonly number[]): AsyncGenerator<Uint8Array> {
  for (const frame of frames) yield await controlGrey(spec, pack, frame);
}

/** The depths a clip-wide depth map ends at: read from every frame of the clip. */
function clipDepthOfPack(pack: Pack, indexes: readonly number[]): Promise<ClipDepth> {
  return clipDepthOf(
    indexes.map((frame) => pack.range.get(frame)!),
    async (k) => decodePng(await readFile(join(pack.dir, 'depth', pad(indexes[k]!)))).samples,
  );
}

/** The control video and the reference frame, made from the pack. */
async function makeFiles(dir: string, pack: Pack, indexes: readonly number[], fps: number, ref: number, spec: Omit<ControlSpec, 'clip'>, codec: ControlCodec, say: (line: string) => void): Promise<{ controlFile: string; refFile: string; controlSha256: string; refSha256: string; clipDepth: ClipDepth | null }> {
  const controlFile = join(dir, 'control.mp4');
  const refFile = join(dir, 'ref.png');
  let clipDepth: ClipDepth | null = null;
  if (spec.kind !== 'edges' && spec.depthMap === 'clip') {
    say('reading the whole clip for the scale of its depth');
    clipDepth = await clipDepthOfPack(pack, indexes);
  }
  say(`making the ${spec.kind} control video${codec === 'lossless' ? ' (lossless)' : ''}`);
  await encodeControlVideo(controlGreys({ ...spec, clip: clipDepth }, pack, indexes), pack.width, pack.height, fps, controlFile, codec);
  await copyFile(join(pack.dir, 'beauty', pad(indexes[ref]!)), refFile);
  return { controlFile, refFile, controlSha256: sha(await readFile(controlFile)), refSha256: sha(await readFile(refFile)), clipDepth };
}

/**
 * Makes the pack's folder ready for a render. A folder that holds a pack (a manifest) is ours to clear: frames of an earlier, larger
 * request would stay in it otherwise and the folder would hold two packs mixed. Anything else in the way is refused, not deleted.
 */
async function clearPackDir(packDir: string): Promise<void> {
  const present = await stat(packDir).then(
    (s) => s,
    () => null,
  );
  if (!present) return;
  if (!present.isDirectory()) throw new Error(`${packDir} is in the way and is not a folder`);
  const names = await readdir(packDir);
  if (names.length === 0) return;
  if (!names.includes('manifest.json')) throw new Error(`${packDir} is not empty and holds no control pack (no manifest.json): not deleting it; move it away or pick another --out`);
  await rm(packDir, { recursive: true, force: true });
}

export async function prepare(opts: PrepareOptions): Promise<Prepared> {
  const say = opts.progress ?? (() => undefined);
  const indexes = pickFrames(opts.frames, FLIGHT_FRAMES, opts.stride);
  const ref = refPosition(opts.refFrame, indexes);
  const kind: ControlKind = opts.control ?? 'depth';
  const edges: EdgeOptions = { ...EDGE_DEFAULTS, ...opts.edges };
  const depthMap: DepthMap = opts.depthMap ?? 'minmax';
  const codec: ControlCodec = opts.codec ?? 'h264';
  if (!(edges.creaseDeg > 0 && edges.creaseDeg < 180)) throw new RangeError(`the crease angle is in degrees, above 0 and under 180, got ${edges.creaseDeg}`);
  if (!(edges.lodRadiusPx >= 0)) throw new RangeError(`the size under which a body is a dot is 0 or more pixels, got ${edges.lodRadiusPx}`);
  const dir = resolve(opts.out);
  const packDir = join(dir, 'pack');
  const request: PackRequest = { seed: opts.seed, indexes, width: opts.width, height: opts.height };
  const mapping: MappingRequest = { floor: CONTROL_FLOOR, fps: opts.fps, ref, control: kind, ...(kind === 'depth' ? {} : { edges }), ...(kind === 'edges' ? {} : { depthMap }), codec };
  const spec = { kind, edges, depthMap };
  await mkdir(dir, { recursive: true });

  type Made = { controlFile: string; refFile: string; controlSha256: string; refSha256: string; clipDepth: ClipDepth | null };
  const result = (files: Made, packHash: string, reused: boolean, packReused: boolean): Prepared => ({
    dir, packDir, ...files, indexes, width: opts.width, height: opts.height, fps: opts.fps, seed: opts.seed, packHash, control: kind, edges: kind === 'depth' ? null : edges, depthMap: kind === 'edges' ? null : depthMap, codec,
    refPosition: ref, refFlightFrame: indexes[ref]!, reused, packReused,
  });
  const write = async (files: Made, packHash: string): Promise<void> => {
    const file: PreparedFile = { request, mapping, controlSha256: files.controlSha256, refSha256: files.refSha256, packHash, ...(files.clipDepth ? { clipDepth: files.clipDepth } : {}) };
    await writeFile(join(dir, 'prepared.json'), `${JSON.stringify(file, null, 2)}\n`);
  };

  if (opts.reuse) {
    // reading what was left is guarded (nothing usable there: render it); making the files again is not, a failure there is a failure
    let had: PreparedFile | null = null;
    try {
      const found = readPrepared(await readFile(join(dir, 'prepared.json'), 'utf8'));
      const manifest = JSON.parse(await readFile(join(packDir, 'manifest.json'), 'utf8')) as { contentHash?: string };
      if (same(found.request, request) && (manifest.contentHash ?? '') === found.packHash) had = found;
    } catch {
      had = null;
    }
    if (had) {
      const controlFile = join(dir, 'control.mp4');
      const refFile = join(dir, 'ref.png');
      const needsClip = kind !== 'edges' && depthMap === 'clip';
      const unchanged = await Promise.all([readFile(controlFile), readFile(refFile)]).then(
        ([c, r]) => mappingKey(had!.mapping) === mappingKey(mapping) && sha(c) === had!.controlSha256 && sha(r) === had!.refSha256 && (!needsClip || had!.clipDepth !== undefined),
        () => false,
      );
      if (unchanged) {
        say('the pack, the control video and the reference frame of this request are already here: kept');
        return result({ controlFile, refFile, controlSha256: had.controlSha256, refSha256: had.refSha256, clipDepth: had.clipDepth ?? null }, had.packHash, true, true);
      }
      say('the pack of this request is already here: kept; making the control video and the reference frame again');
      const files = await makeFiles(dir, await readPack(packDir), indexes, opts.fps, ref, spec, codec, say);
      await write(files, had.packHash);
      return result(files, had.packHash, false, true);
    }
  }

  say(`rendering the control pack: ${indexes.length} frames of the flight, ${opts.width}x${opts.height}, seed ${opts.seed}`);
  await clearPackDir(packDir);
  await renderPack(opts, indexes, packDir);
  const pack = await readPack(packDir);
  if (pack.width !== opts.width || pack.height !== opts.height || JSON.stringify(pack.written) !== JSON.stringify(indexes)) {
    throw new Error(`the pack in ${packDir} is not the one asked for: ${pack.width}x${pack.height}, frames ${pack.written.join(',')}`);
  }
  const manifest = JSON.parse(await readFile(join(packDir, 'manifest.json'), 'utf8')) as { flightFrames?: number; contentHash?: string };
  if (manifest.flightFrames !== FLIGHT_FRAMES) throw new Error(`the city's flight has ${String(manifest.flightFrames)} frames, this chapter was written for ${FLIGHT_FRAMES}: update FLIGHT_FRAMES`);

  const files = await makeFiles(dir, pack, indexes, opts.fps, ref, spec, codec, say);
  const packHash = manifest.contentHash ?? '';
  await write(files, packHash);
  return result(files, packHash, false, false);
}

/** The 8-bit control frames of a prepared pack, recomputed from it: for the contact sheet, which shows what the model was given. */
export async function controlFramesOf(prepared: Prepared, positions: readonly number[]): Promise<Uint8Array[]> {
  const pack = await readPack(prepared.packDir);
  const out: Uint8Array[] = [];
  const spec: ControlSpec = { kind: prepared.control, edges: prepared.edges ?? EDGE_DEFAULTS, depthMap: prepared.depthMap ?? 'minmax', clip: prepared.clipDepth };
  for (const k of positions) out.push(await controlGrey(spec, pack, prepared.indexes[k]!));
  return out;
}
