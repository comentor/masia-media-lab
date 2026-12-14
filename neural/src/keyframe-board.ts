/**
 * The keyframes of one scene on disk, and what the `keyframes` command does to them (keyframes-cli.ts, KEYFRAMES.md). A board is a folder:
 *
 *   keyframes.json                 { kind: 'keyframes', version, pack: { dir, contentHash, engine, fps }, track }: `track` is what a scene keeps
 *   candidates/<keyframe>/<id>.png the pictures image models made for a keyframe
 *   segments/<segment>/pack/       the stretch of the control pack between two keyframes, as a pack of its own (what the video model reads)
 *   segments/<segment>/<run>/      a take of the segment: the pass's run (frames/, run.json) and segment.json (the seams)
 *   stitched/                      the picked takes, one after the other, each seam frame once: frames/, stitched.json, output.mp4
 *
 * Everything that decides (what can run, what went stale) is the contract's (keyframes.ts); this file reads and writes, runs the models
 * and the gates, and keeps the hashes honest: an approved picture is read back and refused when it is not the bytes that were approved.
 */
import { createHash } from 'node:crypto';
import { copyFile, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { pngFilesOf } from '@masia-media-lab/gates';
import { decodePng as decodeRgba, type Rgba } from '@masia-media-lab/gen';
import { adapterOf, type AdapterConfig } from './adapter.ts';
import { contactSheet, sheetPng } from './contact.ts';
import { encodeFramesToMp4 } from './control.ts';
import { imageAdapterOf } from './image-adapter.ts';
import { keyframeShape, seamOf } from './keyframe-gates.ts';
import {
  canRun, inTime, planSegments, runPassed, runStale, segmentState, staleSegments, trackProblems, whyNotRun,
  type Candidate, type Keyframe, type KeyframeTrack, type SeamNumbers, type Segment, type SegmentRun,
} from './keyframes.ts';
import { frameName, framePath, readControlPack, writeControlPack, type ControlPack } from './pack.ts';
import { runPass } from './pass.ts';

export const BOARD_FILE = 'keyframes.json';

export interface Board {
  readonly kind: 'keyframes';
  readonly version: 1;
  /** The control pack: its folder (relative to the board, or absolute), its content hash, its engine, and the rate its frame numbers run at. */
  readonly pack: { readonly dir: string; readonly contentHash: string; readonly engine: string; readonly fps: number };
  readonly track: KeyframeTrack;
}

export type Stale = readonly { readonly id: string; readonly reasons: readonly string[] }[];

const sha = (b: Uint8Array): string => createHash('sha256').update(b).digest('hex');
const exists = (p: string): Promise<boolean> => stat(p).then(() => true, () => false);

export async function readBoard(dir: string): Promise<Board> {
  const file = join(dir, BOARD_FILE);
  if (!(await exists(file))) throw new Error(`${resolve(dir)} has no ${BOARD_FILE}: start one with \`keyframes plan <pack> --at <ms,...>\``);
  const b = JSON.parse(await readFile(file, 'utf8')) as Board;
  if (b.kind !== 'keyframes' || b.version !== 1 || !b.track) throw new Error(`${file} is not a keyframes board`);
  const problems = trackProblems(b.track);
  if (problems.length > 0) throw new Error(`${file}: ${problems.join('; ')}`);
  return b;
}

export async function writeBoard(dir: string, board: Board): Promise<void> {
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, BOARD_FILE), `${JSON.stringify(board, null, 2)}\n`);
}

/** The board's pack, read and checked, refused when it is no longer the pack the board was planned on. */
export async function packOf(dir: string, board: Board): Promise<ControlPack> {
  const packDir = isAbsolute(board.pack.dir) ? board.pack.dir : join(dir, board.pack.dir);
  const pack = await readControlPack(packDir);
  if (pack.contentHash !== board.pack.contentHash) throw new Error(`${packDir} is not the pack the keyframes were planned on (its content hash changed): plan them again on it`);
  return pack;
}

/** The pack frame at `tMs`: frame round(tMs * fps / 1000), which the pack must hold. */
export function frameAt(pack: ControlPack, fps: number, tMs: number): number {
  const n = Math.round((tMs * fps) / 1000);
  if (pack.written.includes(n)) return n;
  const below = [...pack.written].filter((w) => w < n).pop();
  const above = pack.written.find((w) => w > n);
  const ms = (w: number): string => `${Math.round((w * 1000) / fps)} ms`;
  throw new Error(`the pack has no frame at ${tMs} ms (frame ${n} at ${fps} fps); the nearest it holds are ${[below, above].filter((w) => w !== undefined).map((w) => `${w} (${ms(w!)})`).join(' and ')}`);
}

const keyframeOf = (track: KeyframeTrack, id: string): Keyframe => {
  const k = track.keyframes.find((x) => x.id === id);
  if (!k) throw new Error(`there is no keyframe "${id}"; the keyframes are ${track.keyframes.map((x) => x.id).join(', ') || '(none)'}`);
  return k;
};
const segmentOf = (track: KeyframeTrack, id: string): Segment => {
  const s = track.segments.find((x) => x.id === id);
  if (!s) throw new Error(`there is no segment "${id}"; the segments are ${track.segments.map((x) => x.id).join(', ') || '(none)'}`);
  return s;
};
/** The track with some keyframes replaced and its segments planned again; and what that made stale. */
function replan(track: KeyframeTrack, keyframes: readonly Keyframe[], segments: readonly Segment[] = track.segments): { track: KeyframeTrack; stale: Stale } {
  const next = planSegments(keyframes, track, segments);
  return { track: { ...track, keyframes: inTime(keyframes), segments: next }, stale: staleSegments(track.segments, next) };
}
const unique = (base: string, taken: readonly string[]): string => {
  if (!taken.includes(base)) return base;
  for (let i = 2; ; i += 1) if (!taken.includes(`${base}-${i}`)) return `${base}-${i}`;
};

// -- plan -------------------------------------------------------------------------------------------------------------------------

export interface PlanOptions {
  readonly pack: string;
  /** The keyframes' times, ms. */
  readonly at: readonly number[];
  /** The rate of the pack's frame numbers (default the manifest's). */
  readonly fps?: number;
  readonly model?: string;
  readonly prompt?: string;
  /** The id of the scene's artifact that is the control pack (default `control-pack`). */
  readonly controlPack?: string;
}

/**
 * Starts a board, or moves one to these times (and this pack): a keyframe already at a time keeps its candidates and its approval while the
 * pack frame under it is the same picture; a time that is new gets a keyframe `kf-<ms>`, one left out is dropped with its segments.
 */
export async function planBoard(dir: string, o: PlanOptions): Promise<{ board: Board; added: string[]; removed: string[]; reset: string[]; stale: Stale }> {
  const pack = await readControlPack(o.pack);
  const fps = o.fps ?? pack.fps;
  if (fps === null || fps === undefined || !(fps > 0)) throw new Error(`${pack.dir}: the manifest says no fps: give the rate of its frame numbers with --fps`);
  const times = [...new Set(o.at)].sort((a, b) => a - b);
  if (times.length < 2) throw new Error('keyframes: two times or more (a segment runs between two keyframes)');
  if (!times.every((t) => Number.isInteger(t) && t >= 0)) throw new Error('keyframes: the times are whole milliseconds, 0 or more');
  const had = (await exists(join(dir, BOARD_FILE))) ? await readBoard(dir) : null;
  const track: KeyframeTrack = had?.track ?? { controlPack: o.controlPack ?? 'control-pack', model: o.model ?? '', prompt: o.prompt ?? '', keyframes: [], segments: [] };
  const added: string[] = [];
  const reset: string[] = [];
  const frames = new Set<number>();
  const keyframes: Keyframe[] = [];
  for (const tMs of times) {
    const frame = frameAt(pack, fps, tMs);
    if (frames.has(frame)) throw new Error(`two keyframes on pack frame ${frame}: ${times.filter((t) => Math.round((t * fps) / 1000) === frame).join(' and ')} ms`);
    frames.add(frame);
    const control = { pack: pack.contentHash, frame, sha256: sha(await readFile(framePath(pack, 'frames', frame))) };
    const old = track.keyframes.find((k) => k.tMs === tMs);
    if (!old) {
      added.push(`kf-${tMs}`);
      keyframes.push({ id: `kf-${tMs}`, tMs, control, candidates: [] });
    } else if (old.control.sha256 !== control.sha256) {
      if (old.candidates.length > 0) reset.push(old.id);
      keyframes.push({ id: old.id, tMs, control, candidates: [] });
    } else {
      keyframes.push({ ...old, control });
    }
  }
  const removed = track.keyframes.filter((k) => !times.includes(k.tMs)).map((k) => k.id);
  const base = { ...track, ...(o.model !== undefined ? { model: o.model } : {}), ...(o.prompt !== undefined ? { prompt: o.prompt } : {}), ...(o.controlPack !== undefined ? { controlPack: o.controlPack } : {}) };
  const { track: next, stale } = replan(base, keyframes);
  const board: Board = { kind: 'keyframes', version: 1, pack: { dir: relative(resolve(dir), pack.dir).split('\\').join('/') || '.', contentHash: pack.contentHash, engine: pack.engine, fps }, track: next };
  await writeBoard(dir, board);
  return { board, added, removed, reset, stale };
}

// -- propose and approve ----------------------------------------------------------------------------------------------------------

export interface ProposeOptions {
  readonly adapter: string;
  readonly config?: AdapterConfig;
  /** How many candidates, one a seed from `seed` up (default 1). */
  readonly count?: number;
  readonly seed?: number;
  readonly prompt?: string;
  /** Propose for an approved keyframe: its approval is dropped (and the segments that touch it go stale). */
  readonly reopen?: boolean;
  readonly progress?: (line: string) => void;
}

/** Asks an image model for candidates of one keyframe, reads each with the shape gate against the pack frame, and adds them. */
export async function propose(dir: string, keyframeId: string, o: ProposeOptions): Promise<{ board: Board; candidates: Candidate[]; stale: Stale }> {
  const board = await readBoard(dir);
  const pack = await packOf(dir, board);
  const kf = keyframeOf(board.track, keyframeId);
  if (kf.approved !== undefined && o.reopen !== true) {
    throw new Error(`${kf.id} is approved (${kf.approved}, sha256 ${kf.approvedSha256!.slice(0, 12)}): an approved picture is not made again. Reopen it (--reopen) to propose more and approve another`);
  }
  const count = o.count ?? 1;
  if (!Number.isInteger(count) || count < 1 || count > 16) throw new Error(`the count is 1 to 16 candidates, got ${count}`);
  const runner = await imageAdapterOf(o.adapter, o.config ?? {});
  const prompt = o.prompt ?? board.track.prompt;
  const candidates: Candidate[] = [];
  const taken = kf.candidates.map((c) => c.id);
  for (let i = 0; i < count; i += 1) {
    const seed = (o.seed ?? 1) + i;
    const id = unique(`${runner.id}-s${seed}`, [...taken, ...candidates.map((c) => c.id)]);
    const made = await runner.run(pack, kf.control.frame, { out: join(dir, 'candidates', kf.id, `${id}.job`), seed, fps: board.pack.fps, prompt, ...(o.progress ? { progress: o.progress } : {}) });
    // the record names the picture with forward slashes on every system, as it names a run's video
    const image = `candidates/${kf.id}/${id}.png`;
    await writeFile(join(dir, image), made.image);
    const shape = await keyframeShape(pack, kf.control.frame, made.image, join(dir, 'gate-pack'));
    candidates.push({ id, image, sha256: sha(made.image), model: made.model, seed, prompt, gates: { shape } });
  }
  const { approved: _a, approvedSha256: _h, ...open } = kf;
  const nextKf: Keyframe = { ...(o.reopen === true ? open : kf), candidates: [...kf.candidates, ...candidates] };
  const { track, stale } = replan(board.track, board.track.keyframes.map((k) => (k.id === kf.id ? nextKf : k)));
  const next = { ...board, track };
  await writeBoard(dir, next);
  return { board: next, candidates, stale };
}

/** The picture of a candidate, read back and checked against its hash. */
async function pictureOf(dir: string, kf: Keyframe, candidate: Candidate, want = candidate.sha256): Promise<Uint8Array> {
  const bytes = new Uint8Array(await readFile(join(dir, candidate.image)));
  if (sha(bytes) !== want) throw new Error(`${kf.id}: ${candidate.image} is not the picture that was ${want === kf.approvedSha256 ? 'approved' : 'proposed'} (its sha256 is ${sha(bytes).slice(0, 12)}, the record says ${want.slice(0, 12)})`);
  return bytes;
}

/** Approves one candidate of a keyframe: the approval is the candidate's id and its picture's sha256. A candidate that failed the shape gate only with `acceptFailed`. */
export async function approve(dir: string, keyframeId: string, candidateId: string, o: { readonly acceptFailed?: boolean } = {}): Promise<{ board: Board; stale: Stale }> {
  const board = await readBoard(dir);
  const kf = keyframeOf(board.track, keyframeId);
  const c = kf.candidates.find((x) => x.id === candidateId);
  if (!c) throw new Error(`${kf.id} has no candidate "${candidateId}"; its candidates are ${kf.candidates.map((x) => x.id).join(', ') || '(none): propose some first'}`);
  if (c.gates.shape.status === 'FAIL' && o.acceptFailed !== true) {
    throw new Error(`${c.id} failed the shape gate (${c.gates.shape.correlation} under its bar of ${c.gates.shape.bar}): approve it only with --accept-failed`);
  }
  await pictureOf(dir, kf, c);
  const { track, stale } = replan(board.track, board.track.keyframes.map((k) => (k.id === kf.id ? { ...k, approved: c.id, approvedSha256: c.sha256 } : k)));
  const next = { ...board, track };
  await writeBoard(dir, next);
  return { board: next, stale };
}

// -- a segment ---------------------------------------------------------------------------------------------------------------------

/** The stretch of a pack between two of its frames, both included, written as a pack of its own (once: kept while it is the same stretch). */
export async function slicePack(pack: ControlPack, from: number, to: number, out: string, fps: number): Promise<ControlPack> {
  const marker = { of: pack.contentHash, from, to };
  const markerFile = join(out, 'slice.json');
  if ((await exists(markerFile)) && (await readFile(markerFile, 'utf8')) === `${JSON.stringify(marker)}\n`) return readControlPack(out);
  await rm(out, { recursive: true, force: true });
  const written = pack.written.filter((n) => n >= from && n <= to);
  const layer = async (l: 'frames' | 'masks' | 'depth' | 'normals'): Promise<Uint8Array[] | undefined> =>
    pack.layers[l] === null ? undefined : Promise.all(written.map(async (n) => new Uint8Array(await readFile(framePath(pack, l, n)))));
  const manifest = JSON.parse(await readFile(join(pack.dir, 'manifest.json'), 'utf8')) as { encodings?: { masks?: { legend?: { id: number; name: string }[] }; ids?: { legend?: { id: number; name: string }[] } } };
  const legend = manifest.encodings?.masks?.legend ?? manifest.encodings?.ids?.legend;
  const camera = pack.camera ? (JSON.parse(await readFile(join(pack.dir, 'camera.json'), 'utf8')) as { frames: { frame: number; near: number; far: number }[] }) : undefined;
  const [frames, masks, depth, normals] = await Promise.all([layer('frames'), layer('masks'), layer('depth'), layer('normals')]);
  await writeControlPack(out, {
    engine: pack.engine, fps, width: pack.width, height: pack.height, written, frames: frames!, masks: masks!,
    ...(depth ? { depth } : {}), ...(normals ? { normals } : {}),
    ...(camera ? { camera: { ...camera, frames: camera.frames.filter((f) => written.includes(f.frame)) } } : {}),
    ...(legend ? { legend } : {}),
    extra: { sliceOf: marker },
  });
  await writeFile(markerFile, `${JSON.stringify(marker)}\n`);
  return readControlPack(out);
}

export interface SegmentRunOptions {
  readonly adapter: string;
  readonly config?: AdapterConfig;
  readonly seed?: number;
  /** The segment's prompt from now on (default: what it has). */
  readonly prompt?: string;
  readonly runId?: string;
  /** Pick the run when it passed (default yes). */
  readonly pick?: boolean;
  /** Encode output.mp4 (needs ffmpeg; default no: the frames are what the stitch reads). */
  readonly video?: boolean;
  readonly progress?: (line: string) => void;
}

export interface SegmentRunResult {
  readonly board: Board;
  readonly run: SegmentRun;
  readonly passed: boolean;
  readonly picked: boolean;
  /** What changed the segment's own inputs (another model, another prompt) and so made its earlier runs stale. */
  readonly settings: readonly string[];
}

/**
 * Runs a video model over a segment: refused unless both ends are approved and the model takes a first and a last frame; the approved
 * pictures are read back and checked against their hashes; the model is given the pack's stretch, the first and the last picture; the run
 * is read by the shape gate (against the stretch), the flicker gate and the seam gate at both ends, and kept with the inputs it was made on.
 */
export async function runSegment(dir: string, segmentId: string, o: SegmentRunOptions): Promise<SegmentRunResult> {
  const board = await readBoard(dir);
  const pack = await packOf(dir, board);
  let seg = segmentOf(board.track, segmentId);
  if (!canRun(seg)) throw new Error(`${seg.id} cannot run: ${whyNotRun(seg).join('; ')}`);
  const adapter = await adapterOf(o.adapter, o.config ?? {});
  const info = adapter.describe();
  if (info.ends !== true) throw new Error(`${info.id} does not take a first and a last frame: a segment between approved keyframes needs a model that does (fake-ends, or a model whose describe() says ends: true)`);
  const settings: string[] = [];
  // The track's model is what new segments start with; the first model run on it becomes that when none was planned.
  let track = board.track.model === '' ? { ...board.track, model: info.model } : board.track;
  const prompt = o.prompt ?? seg.inputs.prompt;
  if (info.model !== seg.inputs.model || prompt !== seg.inputs.prompt) {
    const moved: Segment = { ...seg, inputs: { ...seg.inputs, model: info.model, prompt } };
    const re = replan(track, track.keyframes, track.segments.map((s) => (s.id === seg.id ? moved : s)));
    settings.push(...re.stale.flatMap((s) => s.reasons));
    track = re.track;
    seg = segmentOf(track, seg.id);
  }
  const from = keyframeOf(track, seg.from);
  const to = keyframeOf(track, seg.to);
  const firstFrame = await pictureOf(dir, from, from.candidates.find((c) => c.id === from.approved)!, from.approvedSha256);
  const lastFrame = await pictureOf(dir, to, to.candidates.find((c) => c.id === to.approved)!, to.approvedSha256);
  const segDir = join(dir, 'segments', seg.id);
  const slice = await slicePack(pack, seg.inputs.frames[0], seg.inputs.frames[1], join(segDir, 'pack'), board.pack.fps);
  const seed = o.seed ?? 1;
  const runId = o.runId ?? unique(`${adapter.id}-s${seed}`, seg.runs.map((r) => r.id));
  if (seg.runs.some((r) => r.id === runId)) throw new Error(`${seg.id} already has a run "${runId}"`);
  const runDir = join(segDir, runId);
  const journal = await runPass({
    pack: slice.dir, adapter: o.adapter, adapterConfig: o.config ?? {}, out: runDir, seed, runId, fps: board.pack.fps, prompt,
    firstFrame, lastFrame, video: o.video === true, ...(o.progress ? { progress: o.progress } : {}),
  });
  const files = await pngFilesOf(join(runDir, 'frames'));
  const first = seamOf(new Uint8Array(await readFile(files[0]!)), firstFrame, `${seg.id} frame 0 -> ${from.id} approved`);
  const last = seamOf(new Uint8Array(await readFile(files.at(-1)!)), lastFrame, `${seg.id} frame ${files.length - 1} -> ${to.id} approved`);
  await writeFile(join(runDir, 'segment.json'), `${JSON.stringify({ kind: 'keyframes-segment-run', segment: seg.id, run: runId, inputs: seg.inputs, inputsHash: seg.inputsHash, seams: { first: first.gate, last: last.gate } }, null, 2)}\n`);
  const run: SegmentRun = {
    id: runId,
    model: journal.model,
    seed,
    video: `${relative(dir, runDir).split('\\').join('/')}/${journal.files.video ?? 'frames/'}`,
    frames: files.length,
    inputs: seg.inputs,
    inputsHash: seg.inputsHash,
    gates: { shape: journal.record.gates.shape, seam: { first: first.numbers, last: last.numbers }, ...(journal.record.gates.flicker ? { flicker: journal.record.gates.flicker } : {}) },
  };
  const passed = runPassed(run);
  const picked = passed && o.pick !== false;
  const withRun: Segment = { ...seg, runs: [...seg.runs, run], ...(picked ? { pick: run.id } : {}) };
  const next = { ...board, track: { ...track, segments: track.segments.map((s) => (s.id === seg.id ? withRun : s)) } };
  await writeBoard(dir, next);
  return { board: next, run, passed, picked, settings };
}

// -- status -------------------------------------------------------------------------------------------------------------------------

const s1 = (ms: number): string => `${(ms / 1000).toFixed(2)} s`;

/** The board as two tables: the keyframes (what each has, what is approved) and the segments (what can run, what is current, what went stale and why). */
export function statusOf(board: Board): string {
  const t = board.track;
  const kfs = t.keyframes.map((k) => {
    const a = k.candidates.find((c) => c.id === k.approved);
    const passed = k.candidates.filter((c) => c.gates.shape.status === 'PASS').length;
    return `| ${k.id} | ${s1(k.tMs)} | ${k.control.frame} | ${k.candidates.length} (${passed} pass the shape gate) | ${a ? `${a.id}, ${a.gates.shape.correlation} against ${a.gates.shape.bar}, sha256 ${k.approvedSha256!.slice(0, 12)}` : 'not approved'} |`;
  });
  const segs = t.segments.map((s) => {
    const st = segmentState(s);
    const pick = s.runs.find((r) => r.id === s.pick);
    const n = s.inputs.frames[1] - s.inputs.frames[0] + 1;
    const stale = s.runs.filter((r) => runStale(s, r).length > 0).length;
    return `| ${s.id} | ${s.inputs.frames[0]}-${s.inputs.frames[1]} (${n}) | ${s.inputs.model || '-'} | ${s.runs.length}${stale > 0 ? ` (${stale} stale)` : ''} | ${pick ? `${pick.id}: shape ${pick.gates.shape.status}, seams ${pick.gates.seam.first.meanAbs} / ${pick.gates.seam.last.meanAbs}` : '-'} | ${st.state}${st.reasons.length > 0 ? `: ${st.reasons.join('; ')}` : ''} |`;
  });
  return [
    `pack ${board.pack.engine} ${board.pack.contentHash.slice(0, 12)} at ${board.pack.fps} fps; model ${t.model || '(none yet)'}`,
    '',
    '| Keyframe | Time | Pack frame | Candidates | Approved |',
    '|---|---|---|---|---|',
    ...kfs,
    '',
    '| Segment | Pack frames | Model | Runs | Pick | State |',
    '|---|---|---|---|---|---|',
    ...segs,
  ].join('\n');
}

// -- stitch -------------------------------------------------------------------------------------------------------------------------

export interface StitchResult {
  readonly dir: string;
  readonly frames: number;
  readonly segments: readonly { readonly id: string; readonly run: string; readonly frames: number }[];
  /** At each keyframe between two segments: the last frame of the one before against the first of the one after (the frame left out). */
  readonly seams: readonly { readonly at: string; readonly numbers: SeamNumbers }[];
  readonly video: string | null;
}

/**
 * The picked takes of every segment, one after the other, as one clip: the first segment whole, every next one from its second frame, so
 * the frame on a keyframe is there once (the clip has the sum of the segments' frames less one a seam). Every segment must be current (a
 * pick of its inputs that passed); `acceptFailed` lets a pick that failed a check in, never a stale one.
 */
export async function stitch(dir: string, o: { readonly out?: string; readonly video?: boolean; readonly acceptFailed?: boolean } = {}): Promise<StitchResult> {
  const board = await readBoard(dir);
  const segs = board.track.segments;
  if (segs.length === 0) throw new Error('there are no segments to stitch');
  const blocked = segs.map((s) => ({ s, st: segmentState(s) })).filter(({ st }) => st.state !== 'current' && !(st.state === 'failed' && o.acceptFailed === true));
  if (blocked.length > 0) throw new Error(`not every segment has a current pick: ${blocked.map(({ s, st }) => `${s.id} is ${st.state}${st.reasons.length > 0 ? ` (${st.reasons.join('; ')})` : ''}`).join('; ')}`);
  const out = resolve(o.out ?? join(dir, 'stitched'));
  await rm(join(out, 'frames'), { recursive: true, force: true });
  await mkdir(join(out, 'frames'), { recursive: true });
  let n = 0;
  const used: { id: string; run: string; frames: number }[] = [];
  const seams: { at: string; numbers: SeamNumbers }[] = [];
  let lastFile: string | null = null;
  for (const [i, s] of segs.entries()) {
    const run = s.runs.find((r) => r.id === s.pick)!;
    const files = await pngFilesOf(join(dir, 'segments', s.id, run.id, 'frames'));
    if (files.length !== run.frames) throw new Error(`${s.id}/${run.id} has ${files.length} frames on disk, its record ${run.frames}`);
    if (i > 0 && lastFile !== null) seams.push({ at: s.from, numbers: seamOf(new Uint8Array(await readFile(lastFile)), new Uint8Array(await readFile(files[0]!)), `${segs[i - 1]!.id} -> ${s.id}`).numbers });
    for (const f of i === 0 ? files : files.slice(1)) await copyFile(f, join(out, 'frames', frameName(n++)));
    used.push({ id: s.id, run: run.id, frames: files.length });
    lastFile = files.at(-1)!;
  }
  let video: string | null = null;
  if (o.video === true) {
    await encodeFramesToMp4(join(out, 'frames', 'f%04d.png'), board.pack.fps, join(out, 'output.mp4'));
    video = join(out, 'output.mp4');
  }
  const result: StitchResult = { dir: out, frames: n, segments: used, seams, video };
  await writeFile(join(out, 'stitched.json'), `${JSON.stringify({ kind: 'keyframes-stitched', fps: board.pack.fps, ...result, dir: undefined }, null, 2)}\n`);
  return result;
}

// -- the sheet ----------------------------------------------------------------------------------------------------------------------

const GREEN: readonly [number, number, number] = [70, 190, 90];
const RED: readonly [number, number, number] = [215, 70, 60];
const GREY: readonly [number, number, number] = [90, 90, 96];

/** The picture with a border of that colour, thick enough to read `px` wide once the picture is `cellWidth` wide. */
function framed(img: Rgba, rgb: readonly [number, number, number], cellWidth: number, px = 4): Rgba {
  const t = Math.max(1, Math.round((px * img.width) / cellWidth));
  const data = new Uint8Array(img.data);
  for (let y = 0; y < img.height; y += 1) {
    for (let x = 0; x < img.width; x += 1) {
      if (x >= t && y >= t && x < img.width - t && y < img.height - t) continue;
      data.set([rgb[0], rgb[1], rgb[2], 255], (y * img.width + x) * 4);
    }
  }
  return { width: img.width, height: img.height, data };
}

/**
 * The board as one picture, no labels: a row per keyframe (the pack frame, then its candidates: green the approved one, red one that failed
 * the shape gate, grey the rest), then a row per segment (five frames of its pick, from its first to its last; green the two that sit on the
 * approved pictures), then the stitched clip at eight moments when it has been stitched (green the frames on a keyframe). KEYFRAMES.md says
 * what each row is.
 */
export async function sheet(dir: string, file: string, cellWidth = 200): Promise<string> {
  const board = await readBoard(dir);
  const pack = await packOf(dir, board);
  const read = async (p: string): Promise<Rgba> => decodeRgba(new Uint8Array(await readFile(p)));
  const rows: Rgba[][] = [];
  for (const k of board.track.keyframes) {
    const row = [framed(await read(framePath(pack, 'frames', k.control.frame)), GREY, cellWidth, 1)];
    for (const c of k.candidates) row.push(framed(await read(join(dir, c.image)), c.id === k.approved ? GREEN : c.gates.shape.status === 'FAIL' ? RED : GREY, cellWidth));
    rows.push(row);
  }
  for (const s of board.track.segments) {
    const run = s.runs.find((r) => r.id === s.pick);
    if (!run) continue;
    const files = await pngFilesOf(join(dir, 'segments', s.id, run.id, 'frames'));
    const at = [...new Set([0, 1, 2, 3, 4].map((q) => Math.round((q * (files.length - 1)) / 4)))];
    rows.push(await Promise.all(at.map(async (i) => framed(await read(files[i]!), i === 0 || i === files.length - 1 ? GREEN : GREY, cellWidth, i === 0 || i === files.length - 1 ? 4 : 1))));
  }
  const stitched = join(dir, 'stitched', 'stitched.json');
  if (await exists(stitched)) {
    const st = JSON.parse(await readFile(stitched, 'utf8')) as { frames: number; segments: { frames: number }[] };
    const keyAt = new Set<number>([0]);
    let edge = 0;
    for (const s of st.segments) keyAt.add((edge += s.frames - 1));
    const at = [...new Set(Array.from({ length: 8 }, (_, q) => Math.round((q * (st.frames - 1)) / 7)))];
    rows.push(await Promise.all(at.map(async (i) => framed(await read(join(dir, 'stitched', 'frames', frameName(i))), keyAt.has(i) ? GREEN : GREY, cellWidth, keyAt.has(i) ? 4 : 1))));
  }
  await writeFile(file, sheetPng(contactSheet(rows, cellWidth, 6)));
  return file;
}
