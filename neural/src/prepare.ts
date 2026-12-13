/**
 * Prepare: a seed and a frame count in, a control pack and the two files a depth-conditioned video model is given out.
 *
 *   <out>/pack/           the control pack of the chosen frames (city: beauty, depth, normals, ids, camera.json, manifest.json): the
 *                         ground truth the shape gate holds the model's output against
 *   <out>/control.mp4     the control video at the model's frame rate: the pack's depth as 8 bits, near bright, or its geometry's edges,
 *                         or both (control.ts)
 *   <out>/ref.png         one of the pack's beauty frames, byte for byte (the first unless `refFrame` says another): the model's reference;
 *                         or, with `refImage`, a picture from outside the pack fitted to the size (reference.ts); with `refFrame: 'none'` no such file
 *   <out>/init.mp4        only with `init`: the pack's beauty frames as a video, for a model that starts from them (workflow.ts)
 *   <out>/prepared.json   what was asked and the hashes of what came out
 *
 * The flight has 180 frames at 30 fps; a clip of N frames takes N of them evenly spaced over the whole flight (so it ends on the
 * city under its aurora, as the film does), or every `stride`-th from `from` (the start unless said). Frame i of the clip is
 * `indexes[i]` of the flight and the gate answers frame i of the output with frame `indexes[i]` of the pack.
 *
 * A clip can be cut into `windows` consecutive windows that share their boundary frame (`planWindows`): the model makes a few seconds
 * at a time, each window is its own job with its own control video and reference frame, and the clip is the windows joined. With more than
 * one window those two files are in `<out>/window-<j>/` instead of `<out>/`.
 */
import { spawn } from 'node:child_process';
import { copyFile, mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { decodePng, readPack, type Pack } from '@masia-media-lab/gates';
import { fitReferenceImage, readReferenceImage, type ExternalImage } from './reference.ts';
import { clipDepthOf, combineEdges, CONTROL_FLOOR, depthGrey, EDGE_DEFAULTS, edgeFrame, encodeControlVideo, encodePngVideo, geometryEdges, type ClipDepth, type ControlCodec, type ControlKind, type DepthMap, type EdgeOptions } from './control.ts';

/** Frames in the city's miniature flight (`--flight mini`, 6 s), the one this chapter is written for. Checked against the pack's own manifest after the render, so a change in the city is an error here, not a silent one. */
export const FLIGHT_FRAMES = 180;

export interface PrepareOptions {
  readonly seed: number;
  readonly out: string;
  readonly frames: number;
  readonly width: number;
  readonly height: number;
  readonly fps: number;
  /** Take every stride-th flight frame instead of spreading `frames` over the whole flight (1 when only `from` is given). */
  readonly stride?: number;
  /** The flight frame the clip starts at (default 0); with it the frames are `from`, `from` + stride, ... */
  readonly from?: number;
  /** Cut the clip into this many consecutive windows sharing their boundary frames (default 1); `frames` is then the whole clip: 1 + n * (a window's frames - 1). */
  readonly windows?: number;
  /** Which frame of a window is the model's reference image: see `refPosition` (default: the first; the middle one when there are several windows), or `none`: no reference image at all. */
  readonly refFrame?: string;
  /** A picture from outside the pack (PNG or JPEG) as the reference image of every window, fitted to the size (reference.ts); not with `refFrame`. */
  readonly refImage?: string;
  /** What the control video shows (default: the depth). */
  readonly control?: ControlKind;
  /** For the controls that draw edges: the crease angle and the size under which a body is a dot (default: control.ts EDGE_DEFAULTS). */
  readonly edges?: Partial<EdgeOptions>;
  /** How the depth becomes grey, for the controls that draw it (default: minmax) and how the control video is compressed (default: h264). */
  readonly depthMap?: DepthMap;
  readonly codec?: ControlCodec;
  /** Also make, for every window, the pack's beauty frames as a video (`init.mp4`): the model starts from it (workflow.ts `withBeautyInit`). */
  readonly init?: boolean;
  /** Keep a pack already prepared in `out` for the same request instead of rendering it again. */
  readonly reuse?: boolean;
  readonly progress?: (line: string) => void;
}

/** One window of the clip: the job's own control video and reference frame, and which frames of the clip it is. */
export interface PreparedWindow {
  readonly index: number;
  /** The places in the whole clip of the window's first and last frame (the next window's first is this one's last). */
  readonly first: number;
  readonly last: number;
  /** The flight frames of the window. */
  readonly indexes: readonly number[];
  readonly dir: string;
  readonly controlFile: string;
  /** The reference image of the window; null with no reference (`refFrame: 'none'`). */
  readonly refFile: string | null;
  readonly controlSha256: string;
  readonly refSha256: string | null;
  /** The beauty video of the window, with `init` (else null). */
  readonly initFile: string | null;
  readonly initSha256: string | null;
  /** The place in the window of the frame `refFile` is, and that frame's number in the flight (null when the reference is not a frame of the pack). */
  readonly refPosition: number | null;
  readonly refFlightFrame: number | null;
  /** For the `clip` depth map: the depths this window's scale ends at. */
  readonly clipDepth: ClipDepth | null;
}

export interface Prepared {
  readonly dir: string;
  readonly packDir: string;
  /** The windows; with one, the files below are its files. With several, the first window's (see `windows` for the others). */
  readonly windows: readonly PreparedWindow[];
  readonly controlFile: string;
  readonly refFile: string | null;
  readonly indexes: readonly number[];
  readonly width: number;
  readonly height: number;
  readonly fps: number;
  readonly seed: number;
  readonly controlSha256: string;
  readonly refSha256: string | null;
  /** The pack's own content hash (city's manifest): the same seed and size give the same one. */
  readonly packHash: string;
  /** What the control video shows, and for the controls that draw edges, how. */
  readonly control: ControlKind;
  readonly edges: EdgeOptions | null;
  /** How the depth is mapped to grey (null for the control that does not draw the depth), how the video is compressed, and for `clip` the depths its scale ends at. */
  readonly depthMap: DepthMap | null;
  readonly codec: ControlCodec;
  readonly clipDepth: ClipDepth | null;
  /** True when every window has its beauty video (`init.mp4`). */
  readonly init: boolean;
  /** The place in its window of the frame `ref.png` is (0 is the first), and that frame's number in the flight: null when the reference is not a frame of the pack. */
  readonly refPosition: number | null;
  readonly refFlightFrame: number | null;
  /** What the reference image is: a frame of the pack, none, or a picture from outside (and what is known of it). */
  readonly reference: { readonly kind: 'frame' | 'none' | 'image'; readonly external: ExternalImage | null };
  /** True when the pack, the control video and the reference frame of this request were all in `out` and were kept. */
  readonly reused: boolean;
  /** True when the pack was kept (the control video and the reference frame are made again when the request for them changed). */
  readonly packReused: boolean;
}

/**
 * Which flight frames a clip of `count` frames is made of: spread evenly over the whole flight; or, with a `stride` or a `from`, every
 * stride-th frame (1 if only `from` is given) starting at `from` (0 if only the stride is). Pure.
 */
export function pickFrames(count: number, flightFrames: number = FLIGHT_FRAMES, stride?: number, from?: number): number[] {
  if (!Number.isInteger(count) || count < 1) throw new RangeError(`a clip needs at least one frame, got ${count}`);
  if (from !== undefined && (!Number.isInteger(from) || from < 0 || from >= flightFrames)) throw new RangeError(`--from is a flight frame, 0 to ${flightFrames - 1}, got ${from}`);
  if (stride !== undefined || from !== undefined) {
    const step = stride ?? 1;
    const start = from ?? 0;
    if (!Number.isInteger(step) || step < 1) throw new RangeError(`the stride is a whole number of frames, 1 or more, got ${step}`);
    if (start + (count - 1) * step >= flightFrames) {
      throw new RangeError(`${count} frames at a stride of ${step} from frame ${start} run past the ${flightFrames}-frame flight (the last would be frame ${start + (count - 1) * step})`);
    }
    return Array.from({ length: count }, (_, k) => start + k * step);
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
  throw new RangeError(`--ref-frame wants first, mid, k<n> (a place in the clip), a flight frame number or none, got '${text}'`);
}

/**
 * Cuts a clip of `total` frames into `count` consecutive windows that share their boundary frame: window j runs from place
 * j * each to (j + 1) * each of the clip, `each` + 1 frames, so (total - 1) must be a multiple of `count`. Joined without the first
 * frame of every window after the first, they give the clip again. Pure.
 */
export function planWindows(total: number, count: number): { first: number; last: number }[] {
  if (!Number.isInteger(count) || count < 1) throw new RangeError(`--windows is a number of windows, 1 or more, got ${count}`);
  if (!Number.isInteger(total) || total < 1 + count) throw new RangeError(`a clip of ${total} frames is too short to cut into ${count} windows of two frames or more`);
  if ((total - 1) % count !== 0) throw new RangeError(`a clip of ${total} frames does not cut into ${count} windows that share their boundary frame: (frames - 1) must be a multiple of ${count}`);
  const each = (total - 1) / count;
  return Array.from({ length: count }, (_, j) => ({ first: j * each, last: (j + 1) * each }));
}

const sha = (bytes: Uint8Array | string): string => createHash('sha256').update(bytes).digest('hex');
const pad = (i: number): string => `f${String(i).padStart(4, '0')}.png`;

/** The city's control command, run as a process: it owns the browser, and a failure there is a failure there. */
async function renderPack(opts: PrepareOptions, indexes: readonly number[], packDir: string): Promise<void> {
  const script = createRequire(import.meta.url).resolve('@masia-media-lab/city/control');
  const args = [
    '--experimental-strip-types', script, '--out', packDir, '--seed', String(opts.seed), '--width', String(opts.width), '--height', String(opts.height),
    '--flight', 'mini', '--only', indexes.join(','),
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
  /** The place in a window of the reference frame (0 when the reference is not a frame of the pack: see `reference`). */
  readonly ref: number;
  /** Absent: a frame of the pack. Else no reference at all, or a picture from outside, told by the hash of its file. */
  readonly reference?: { readonly kind: 'none' } | { readonly kind: 'image'; readonly sha256: string };
  /** Absent in a prepared.json written before the control could be chosen: the depth. */
  readonly control?: ControlKind;
  /** Only for the controls that draw edges. */
  readonly edges?: EdgeOptions;
  /** Absent in a prepared.json written before these could be chosen: minmax and h264. */
  readonly depthMap?: DepthMap;
  readonly codec?: ControlCodec;
  /** Absent: one window. */
  readonly windows?: number;
  /** Absent: no beauty video. */
  readonly init?: boolean;
}

/** A mapping as one string, with what a file written before a knob existed did by default filled in: two mappings make the same files when their keys are equal. */
const mappingKey = (m: MappingRequest): string => {
  const kind = m.control ?? 'depth';
  return JSON.stringify([
    m.floor, m.fps, m.ref, kind,
    kind === 'depth' ? null : [m.edges?.creaseDeg ?? null, m.edges?.lodRadiusPx ?? null, ...((m.edges?.facetPx ?? 0) > 0 ? [m.edges!.facetPx] : [])], // facetPx only when asked for: a mapping made before the knob existed keeps its key
    kind === 'edges' ? null : (m.depthMap ?? 'minmax'), // the control that draws no depth has no use for its map
    m.codec ?? 'h264',
    m.windows ?? 1,
    ...(m.init ? ['init'] : []), // appended only when asked for: a mapping made before the knob existed keeps its key
    ...(m.reference ? [m.reference.kind === 'none' ? 'ref:none' : `ref:image:${m.reference.sha256}`] : []), // likewise
  ]);
};

/** What came out for one window. */
interface WindowFile {
  readonly controlSha256: string;
  /** Null with no reference. */
  readonly refSha256: string | null;
  /** The hash of the window's beauty video, with `init`. */
  readonly initSha256?: string;
  /** The depths a `clip` depth map ends at: derived from the pack, kept so the contact sheet need not read the whole window again. */
  readonly clipDepth?: ClipDepth;
}

interface PreparedFile {
  readonly request: PackRequest;
  readonly mapping: MappingRequest;
  /** The first (or only) window's files, as the first version of this file had them. */
  readonly controlSha256: string;
  readonly refSha256: string | null;
  readonly packHash: string;
  readonly clipDepth?: ClipDepth;
  /** With more than one window: every window's files, the first included. */
  readonly windowFiles?: readonly WindowFile[];
}

/**
 * Reads prepared.json, including the first version of it: there the request held the fps and the floor too and nothing said which
 * frame was the reference (the first). A directory prepared by an earlier version reads as the request it was made for.
 */
function readPrepared(raw: string): PreparedFile {
  const had = JSON.parse(raw) as { request: PackRequest & { fps: number; floor: number }; mapping?: MappingRequest; controlSha256: string; refSha256: string | null; packHash: string; clipDepth?: ClipDepth; windowFiles?: WindowFile[] };
  const { seed, indexes, width, height } = had.request;
  return {
    request: { seed, indexes, width, height },
    mapping: had.mapping ?? { floor: had.request.floor, fps: had.request.fps, ref: 0 },
    controlSha256: had.controlSha256,
    refSha256: had.refSha256,
    packHash: had.packHash,
    ...(had.clipDepth ? { clipDepth: had.clipDepth } : {}),
    ...(had.windowFiles ? { windowFiles: had.windowFiles } : {}),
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

/** The depths a clip-wide depth map ends at: read from every frame of the window. */
function clipDepthOfPack(pack: Pack, indexes: readonly number[]): Promise<ClipDepth> {
  return clipDepthOf(
    indexes.map((frame) => pack.range.get(frame)!),
    async (k) => decodePng(await readFile(join(pack.dir, 'depth', pad(indexes[k]!)))).samples,
  );
}

/** The beauty frames of a window, the bytes of the pack's PNGs in order. */
async function* beautyPngs(pack: Pack, indexes: readonly number[]): AsyncGenerator<Uint8Array> {
  for (const frame of indexes) yield new Uint8Array(await readFile(join(pack.dir, 'beauty', pad(frame))));
}

/** What making one window's files gave. */
interface Made {
  controlFile: string;
  refFile: string | null;
  initFile: string | null;
  controlSha256: string;
  refSha256: string | null;
  initSha256: string | null;
  clipDepth: ClipDepth | null;
}

/** What the model is given as its reference image: a frame of the pack (its place in the window), nothing, or a picture from outside (the file). */
type ReferencePlan = { readonly kind: 'frame'; readonly place: number } | { readonly kind: 'none' } | { readonly kind: 'image'; readonly file: string };

/** The control video, the reference image (a frame, or the picture fitted to the size, or none) and (with `init`) the beauty video of one window, made from the pack. */
async function makeFiles(dir: string, pack: Pack, indexes: readonly number[], fps: number, ref: ReferencePlan, spec: Omit<ControlSpec, 'clip'>, codec: ControlCodec, init: boolean, say: (line: string) => void): Promise<Made> {
  const controlFile = join(dir, 'control.mp4');
  const refPath = join(dir, 'ref.png');
  await mkdir(dir, { recursive: true });
  let clipDepth: ClipDepth | null = null;
  if (spec.kind !== 'edges' && spec.depthMap === 'clip') {
    say('reading the whole clip for the scale of its depth');
    clipDepth = await clipDepthOfPack(pack, indexes);
  }
  say(`making the ${spec.kind} control video${codec === 'lossless' ? ' (lossless)' : ''}`);
  await encodeControlVideo(controlGreys({ ...spec, clip: clipDepth }, pack, indexes), pack.width, pack.height, fps, controlFile, codec);
  let refFile: string | null = refPath;
  if (ref.kind === 'frame') {
    await copyFile(join(pack.dir, 'beauty', pad(indexes[ref.place]!)), refPath);
  } else if (ref.kind === 'image') {
    say('fitting the reference picture to the size');
    await fitReferenceImage(ref.file, refPath, pack.width, pack.height);
  } else {
    refFile = null;
    await rm(refPath, { force: true }); // one an earlier request made is not this request's
  }
  const initFile = init ? join(dir, 'init.mp4') : null;
  if (initFile) {
    say('making the beauty video the model starts from');
    await encodePngVideo(beautyPngs(pack, indexes), fps, initFile);
  } else {
    await rm(join(dir, 'init.mp4'), { force: true }); // one an earlier request made is not this request's
  }
  return { controlFile, refFile, initFile, controlSha256: sha(await readFile(controlFile)), refSha256: refFile ? sha(await readFile(refFile)) : null, initSha256: initFile ? sha(await readFile(initFile)) : null, clipDepth };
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
  const indexes = pickFrames(opts.frames, FLIGHT_FRAMES, opts.stride, opts.from);
  const count = opts.windows ?? 1;
  const spans = count === 1 ? [{ first: 0, last: indexes.length - 1 }] : planWindows(indexes.length, count); // one window is the whole clip, even of one frame
  const windowIndexes = (j: number): number[] => indexes.slice(spans[j]!.first, spans[j]!.last + 1);
  if (opts.refImage !== undefined && opts.refFrame !== undefined) throw new RangeError('--ref-image and --ref-frame both say what the reference image is: give one');
  const askedRef = opts.refFrame ?? (count > 1 ? 'mid' : 'first');
  // a picture from outside is read here, before anything is rendered: a file that is not one is refused at once. With several windows it is every window's reference.
  const external: ExternalImage | null = opts.refImage !== undefined ? await readReferenceImage(resolve(opts.refImage)) : null;
  const none = external === null && askedRef.trim() === 'none';
  if (count > 1 && external === null && !none && /^\d+$/.test(askedRef.trim())) throw new RangeError(`with --windows the reference is chosen in each window: --ref-frame first, mid or k<n>, not a flight frame number (${askedRef})`);
  const plan: ReferencePlan = external ? { kind: 'image', file: resolve(opts.refImage as string) } : none ? { kind: 'none' } : { kind: 'frame', place: refPosition(askedRef, windowIndexes(0)) };
  const ref = plan.kind === 'frame' ? plan.place : null;
  const kind: ControlKind = opts.control ?? 'depth';
  const edges: EdgeOptions = { ...EDGE_DEFAULTS, ...opts.edges };
  if (!(edges.creaseDeg > 0 && edges.creaseDeg < 180)) throw new RangeError(`the crease angle is in degrees, above 0 and under 180, got ${edges.creaseDeg}`);
  if (!(edges.lodRadiusPx >= 0)) throw new RangeError(`the size under which a body is a dot is 0 or more pixels, got ${edges.lodRadiusPx}`);
  if (!((edges.facetPx ?? 0) >= 0)) throw new RangeError(`the facet width from which a small turn is a crease is 0 or more pixels, got ${edges.facetPx}`);
  const depthMap: DepthMap = opts.depthMap ?? 'minmax';
  const codec: ControlCodec = opts.codec ?? 'h264';
  const init = opts.init ?? false;
  const dir = resolve(opts.out);
  const packDir = join(dir, 'pack');
  const request: PackRequest = { seed: opts.seed, indexes, width: opts.width, height: opts.height };
  const mapping: MappingRequest = {
    floor: CONTROL_FLOOR, fps: opts.fps, ref: ref ?? 0, ...(external ? { reference: { kind: 'image' as const, sha256: external.sha256 } } : plan.kind === 'none' ? { reference: { kind: 'none' as const } } : {}), control: kind, ...(kind === 'depth' ? {} : { edges }), ...(kind === 'edges' ? {} : { depthMap }), codec, ...(count > 1 ? { windows: count } : {}), ...(init ? { init } : {}),
  };
  const spec = { kind, edges, depthMap };
  await mkdir(dir, { recursive: true });
  const dirOf = (j: number): string => (count === 1 ? dir : join(dir, `window-${j}`));

  const result = (made: readonly Made[], packHash: string, reused: boolean, packReused: boolean): Prepared => {
    const windows: PreparedWindow[] = made.map((m, j) => ({
      index: j, first: spans[j]!.first, last: spans[j]!.last, indexes: windowIndexes(j), dir: dirOf(j),
      controlFile: m.controlFile, refFile: m.refFile, initFile: m.initFile, controlSha256: m.controlSha256, refSha256: m.refSha256, initSha256: m.initSha256,
      refPosition: ref, refFlightFrame: ref === null ? null : windowIndexes(j)[ref]!, clipDepth: m.clipDepth,
    }));
    const w0 = windows[0]!;
    return {
      dir, packDir, windows, controlFile: w0.controlFile, refFile: w0.refFile, indexes, width: opts.width, height: opts.height, fps: opts.fps, seed: opts.seed,
      controlSha256: w0.controlSha256, refSha256: w0.refSha256, packHash, control: kind, edges: kind === 'depth' ? null : edges, depthMap: kind === 'edges' ? null : depthMap, codec,
      clipDepth: w0.clipDepth, init, refPosition: ref, refFlightFrame: w0.refFlightFrame, reference: { kind: plan.kind, external }, reused, packReused,
    };
  };
  const write = async (made: readonly Made[], packHash: string): Promise<void> => {
    const [m0] = made;
    const file: PreparedFile = {
      request, mapping, controlSha256: m0!.controlSha256, refSha256: m0!.refSha256, packHash, ...(m0!.clipDepth ? { clipDepth: m0!.clipDepth } : {}),
      ...(count > 1 || init ? { windowFiles: made.map((m) => ({ controlSha256: m.controlSha256, refSha256: m.refSha256, ...(m.initSha256 ? { initSha256: m.initSha256 } : {}), ...(m.clipDepth ? { clipDepth: m.clipDepth } : {}) })) } : {}),
    };
    await writeFile(join(dir, 'prepared.json'), `${JSON.stringify(file, null, 2)}\n`);
  };
  const makeAll = async (pack: Pack): Promise<Made[]> => {
    const made: Made[] = [];
    for (let j = 0; j < count; j += 1) {
      if (count > 1) say(`window ${j + 1} of ${count}: frames ${spans[j]!.first} to ${spans[j]!.last} of the clip`);
      made.push(await makeFiles(dirOf(j), pack, windowIndexes(j), opts.fps, plan, spec, codec, init, say));
    }
    return made;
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
      const needsClip = kind !== 'edges' && depthMap === 'clip';
      const files: readonly WindowFile[] = had.windowFiles ?? [{ controlSha256: had.controlSha256, refSha256: had.refSha256, ...(had.clipDepth ? { clipDepth: had.clipDepth } : {}) }];
      const kept: Made[] | null = await (async () => {
        if (mappingKey(had.mapping) !== mappingKey(mapping) || files.length !== count) return null;
        const out: Made[] = [];
        for (let j = 0; j < count; j += 1) {
          const controlFile = join(dirOf(j), 'control.mp4');
          const refFile = plan.kind === 'none' ? null : join(dirOf(j), 'ref.png');
          const initFile = init ? join(dirOf(j), 'init.mp4') : null;
          const [c, r, i] = await Promise.all([readFile(controlFile), refFile ? readFile(refFile) : Promise.resolve(null), initFile ? readFile(initFile) : Promise.resolve(null)]).then((v) => v, () => [null, null, null] as const);
          const w = files[j]!;
          if (c === null || (refFile !== null && (r === null || sha(r) !== w.refSha256)) || sha(c) !== w.controlSha256 || (needsClip && w.clipDepth === undefined)) return null;
          if (initFile && (i === null || w.initSha256 === undefined || sha(i) !== w.initSha256)) return null;
          out.push({ controlFile, refFile, initFile, controlSha256: w.controlSha256, refSha256: refFile ? w.refSha256 : null, initSha256: initFile ? (w.initSha256 ?? null) : null, clipDepth: w.clipDepth ?? null });
        }
        return out;
      })();
      if (kept) {
        say(count > 1 ? 'the pack and the files of every window of this request are already here: kept' : 'the pack, the control video and the reference frame of this request are already here: kept');
        return result(kept, had.packHash, true, true);
      }
      say(count > 1 ? 'the pack of this request is already here: kept; making the control videos and the reference frames again' : 'the pack of this request is already here: kept; making the control video and the reference frame again');
      const made = await makeAll(await readPack(packDir));
      await write(made, had.packHash);
      return result(made, had.packHash, false, true);
    }
  }

  say(`rendering the control pack: ${indexes.length} frames of the flight, ${opts.width}x${opts.height}, seed ${opts.seed}`);
  await clearPackDir(packDir);
  if (count > 1) {
    // an earlier run's windows are not this request's: a window-<j> folder this request does not make would be mistaken for one
    for (const name of await readdir(dir)) if (/^window-\d+$/.test(name)) await rm(join(dir, name), { recursive: true, force: true });
  }
  await renderPack(opts, indexes, packDir);
  const pack = await readPack(packDir);
  if (pack.width !== opts.width || pack.height !== opts.height || JSON.stringify(pack.written) !== JSON.stringify(indexes)) {
    throw new Error(`the pack in ${packDir} is not the one asked for: ${pack.width}x${pack.height}, frames ${pack.written.join(',')}`);
  }
  const manifest = JSON.parse(await readFile(join(packDir, 'manifest.json'), 'utf8')) as { flightFrames?: number; contentHash?: string };
  if (manifest.flightFrames !== FLIGHT_FRAMES) throw new Error(`the city's flight has ${String(manifest.flightFrames)} frames, this chapter was written for ${FLIGHT_FRAMES}: update FLIGHT_FRAMES`);

  const made = await makeAll(pack);
  const packHash = manifest.contentHash ?? '';
  await write(made, packHash);
  return result(made, packHash, false, false);
}

/** The window a place in the clip belongs to for the contact sheet: a boundary frame is the earlier window's last, the first frame of the clip is the first window's. */
export function windowOfPlace(windows: readonly { first: number; last: number }[], k: number): number {
  for (let j = 0; j < windows.length; j += 1) if (k <= windows[j]!.last) return j;
  return windows.length - 1;
}

/** The 8-bit control frames of a prepared pack, recomputed from it: for the contact sheet, which shows what the model was given. */
export async function controlFramesOf(prepared: Prepared, positions: readonly number[]): Promise<Uint8Array[]> {
  const pack = await readPack(prepared.packDir);
  const out: Uint8Array[] = [];
  for (const k of positions) {
    const w = prepared.windows[windowOfPlace(prepared.windows, k)]!;
    const spec: ControlSpec = { kind: prepared.control, edges: prepared.edges ?? EDGE_DEFAULTS, depthMap: prepared.depthMap ?? 'minmax', clip: w.clipDepth };
    out.push(await controlGrey(spec, pack, prepared.indexes[k]!));
  }
  return out;
}
