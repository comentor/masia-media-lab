/**
 * `verify <dir>`: does a dataset folder hold what its card says, and do its numbers agree with each other?
 *
 * Five groups of checks, every one of them on the folder alone (no browser, no world is rebuilt):
 *
 *   hashes        the card's manifest sha256, each line's meta.json sha256, each meta.json's file list and sha256s; the
 *                 folder holds exactly those files, and the seeds are the ones the dataset seed derives
 *   images        size, bit depth and colour type of every PNG; the mask palette is the legend's
 *   camera        rigid matrices, cameraToWorld = worldToCamera^-1, the eye, target and up a three.js lookAt would give that
 *                 matrix, the intrinsics of the field of view, and every eye and target equal to the seeded path's
 *   coverage      depth, normals and masks cover the same pixels; normals are unit length; ids are in the legend
 *   reprojection  depth against the cameras: frame k is lifted to 3D through its depth and camera and projected into frame
 *                 k + 1, where the depth k + 1 holds must be the depth the cameras predict (`camera.ts` `pairStats`)
 *
 * The reprojection thresholds were measured, not guessed: see `thresholds.ts`.
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { decodeDepth, intrinsicsOf, type PackIntrinsics } from '@masia-media-lab/city/pack';
import { decodePng, type PngImage } from '@masia-media-lab/city/png';
import type { Vec3 } from '@masia-media-lab/city/vec3';
import { invertRigid, lookAtWorldToCamera, pairStats, rigidity, type DepthView, type PairStats } from './camera.ts';
import { decodeNormal8, FORMAT, FORMAT_VERSION, frameFile, NORMAL8_ZERO, pathSeedOf, SIGNALS, WORLDS, worldSeedOf, type WorldName } from './format.ts';
import { moveAt, type Move } from './path.ts';
import { contentHashOf, listFiles, readManifest, sha256, type FileEntry, type ManifestLine } from './seal.ts';
import { THRESHOLDS } from './thresholds.ts';

export { MEASURED_CLEAN, THRESHOLDS } from './thresholds.ts';

export const CHECKS = ['hashes', 'images', 'camera', 'coverage', 'reprojection'] as const;
export type Check = (typeof CHECKS)[number];

export interface Failure {
  readonly check: Check;
  readonly clip: string | null;
  readonly message: string;
}

export interface ClipReport {
  readonly clip: string;
  readonly pairs: readonly PairStats[];
  /** The worst pair's numbers. */
  readonly minInlierShare: number;
  readonly maxMedianRelError: number;
  readonly minIdAgreement: number;
  readonly maxNormalLengthError: number;
  /** Pairs with fewer than `THRESHOLDS.minChecked` checked pixels, which were counted and not judged. */
  readonly thinPairs: number;
  /** Pixels where depth, normals and masks disagree on coverage. */
  readonly coverageMismatches: number;
}

export interface VerifyReport {
  readonly ok: boolean;
  readonly failures: readonly Failure[];
  readonly clips: readonly ClipReport[];
  readonly manifestSha256: string | null;
}

interface CameraFrame {
  readonly frame: number;
  readonly t: number;
  readonly near: number;
  readonly far: number;
  readonly K: readonly number[];
  readonly eye: Vec3;
  readonly target: Vec3;
  readonly up: Vec3;
  readonly distanceM: number;
  readonly worldToCamera: readonly number[];
  readonly cameraToWorld: readonly number[];
}

interface CameraFile {
  readonly fps: number;
  readonly intrinsics: PackIntrinsics;
  readonly frames: readonly CameraFrame[];
}

interface MetaFile {
  readonly format: string;
  readonly version: number;
  readonly clip: string;
  readonly world: WorldName;
  readonly index: number;
  readonly seeds: { readonly dataset: number; readonly world: number; readonly path: number };
  readonly fps: number;
  readonly frames: number;
  readonly size: { readonly width: number; readonly height: number };
  readonly path: Move;
  readonly masks: { readonly legend: readonly { readonly id: number; readonly color: string }[] };
  readonly files: readonly FileEntry[];
  readonly contentHash: string;
}

const CARD_SHA = /Manifest sha256 `([0-9a-f]{64})`/;

const close = (a: number, b: number, tol: number): boolean => Math.abs(a - b) <= tol;
const maxDiff = (a: readonly number[], b: readonly number[]): number => a.reduce((m, v, k) => Math.max(m, Math.abs(v - (b[k] as number))), 0);
const scaleOf = (p: readonly number[]): number => Math.max(1, Math.hypot(p[0] as number, p[1] as number, p[2] as number));

function readJson<T>(path: string): T {
  return JSON.parse(readFileSync(path, 'utf8')) as T;
}

/** The expected file list of a clip: camera.json and four PNGs a frame. */
export function expectedFiles(frames: number): string[] {
  const out = ['camera.json'];
  for (const s of SIGNALS) for (let i = 0; i < frames; i += 1) out.push(`${s}/${frameFile(i)}`);
  return out.sort();
}

/** Check the folder's hash chain, top down; returns the manifest lines it could read. */
function checkHashes(root: string, fail: (check: Check, clip: string | null, message: string) => void): { lines: ManifestLine[]; manifestSha256: string | null } {
  const manifestPath = join(root, 'manifest.jsonl');
  const cardPath = join(root, 'DATACARD.md');
  if (!existsSync(manifestPath)) {
    fail('hashes', null, 'manifest.jsonl is missing');
    return { lines: [], manifestSha256: null };
  }
  const manifestSha256 = sha256(readFileSync(manifestPath));
  if (!existsSync(cardPath)) fail('hashes', null, 'DATACARD.md is missing');
  else {
    const stated = CARD_SHA.exec(readFileSync(cardPath, 'utf8'))?.[1];
    if (stated !== manifestSha256) fail('hashes', null, `DATACARD.md states manifest sha256 ${stated ?? '(none)'}, the file's is ${manifestSha256}`);
  }
  const lines = readManifest(root);
  const clips = new Set(lines.map((l) => l.clip));
  if (clips.size !== lines.length) fail('hashes', null, 'manifest.jsonl names a clip twice');
  for (const name of readdirSync(root)) {
    if (name !== 'manifest.jsonl' && name !== 'DATACARD.md' && !clips.has(name)) fail('hashes', null, `${name} is in the folder but not in the manifest`);
  }
  for (const line of lines) {
    const dir = join(root, line.clip);
    const metaPath = join(root, line.meta);
    if (line.meta !== `${line.clip}/meta.json` || !existsSync(metaPath)) {
      fail('hashes', line.clip, `meta.json is missing (${line.meta})`);
      continue;
    }
    const metaBytes = readFileSync(metaPath);
    if (sha256(metaBytes) !== line.metaSha256) fail('hashes', line.clip, `meta.json sha256 is ${sha256(metaBytes)}, the manifest says ${line.metaSha256}`);
    const meta = JSON.parse(metaBytes.toString('utf8')) as MetaFile;
    const listed = new Map(meta.files.map((f) => [f.path, f]));
    const present = listFiles(dir).filter((p) => p !== 'meta.json');
    const expected = expectedFiles(line.frames);
    for (const p of expected) if (!listed.has(p)) fail('hashes', line.clip, `${p} is not listed in meta.json`);
    for (const p of listed.keys()) if (!expected.includes(p)) fail('hashes', line.clip, `meta.json lists ${p}, which a clip does not have`);
    for (const p of present) if (!listed.has(p)) fail('hashes', line.clip, `${p} is in the clip but not in meta.json`);
    for (const f of meta.files) {
      const path = join(dir, f.path);
      if (!existsSync(path)) {
        fail('hashes', line.clip, `${f.path} is missing`);
        continue;
      }
      const bytes = readFileSync(path);
      if (bytes.length !== f.bytes || sha256(bytes) !== f.sha256) fail('hashes', line.clip, `${f.path} does not match its sha256 in meta.json`);
    }
    if (contentHashOf(meta.files) !== meta.contentHash || meta.contentHash !== line.contentHash) fail('hashes', line.clip, 'content hash of meta.json disagrees with its file list or with the manifest');
    if (line.bytes !== meta.files.reduce((n, f) => n + f.bytes, 0) + metaBytes.length) fail('hashes', line.clip, `manifest says ${line.bytes} bytes, the files hold another count`);
    if (meta.format !== FORMAT || meta.version !== FORMAT_VERSION) fail('hashes', line.clip, `meta.json is format ${meta.format} v${meta.version}, not ${FORMAT} v${FORMAT_VERSION}`);
    const same: [string, unknown, unknown][] = [
      ['clip', meta.clip, line.clip], ['world', meta.world, line.world], ['index', meta.index, line.index], ['frames', meta.frames, line.frames],
      ['width', meta.size.width, line.width], ['height', meta.size.height, line.height], ['fps', meta.fps, line.fps],
      ['dataset seed', meta.seeds.dataset, line.datasetSeed], ['world seed', meta.seeds.world, line.worldSeed],
    ];
    for (const [what, a, b] of same) if (a !== b) fail('hashes', line.clip, `${what}: meta.json says ${String(a)}, the manifest ${String(b)}`);
    if (!(WORLDS as readonly string[]).includes(line.world)) fail('hashes', line.clip, `unknown world ${line.world}`);
    else {
      if (meta.seeds.world !== worldSeedOf(meta.seeds.dataset, meta.world, meta.index)) fail('hashes', line.clip, 'the world seed is not the one the dataset seed derives');
      if (meta.seeds.path !== pathSeedOf(meta.seeds.dataset, meta.world, meta.index)) fail('hashes', line.clip, 'the path seed is not the one the dataset seed derives');
    }
  }
  return { lines, manifestSha256 };
}

function checkCamera(cam: CameraFile, meta: MetaFile, fail: (message: string) => void): void {
  const { width, height } = meta.size;
  const intr = cam.intrinsics;
  const want = intrinsicsOf(width, height, intr.fovYDeg);
  if (intr.width !== width || intr.height !== height) fail(`intrinsics are for ${intr.width}x${intr.height}, the frames are ${width}x${height}`);
  for (const k of ['focalPx', 'focalMm', 'aspect'] as const) if (!close(intr[k], want[k], 1e-9 * Math.max(1, want[k]))) fail(`intrinsics ${k} ${intr[k]} is not the field of view's ${want[k]}`);
  if (!close(intr.principalPointPx[0], width / 2, 1e-9) || !close(intr.principalPointPx[1], height / 2, 1e-9)) fail('the principal point is not the image centre');
  if (cam.fps !== meta.fps) fail(`camera.json fps ${cam.fps}, meta.json ${meta.fps}`);
  if (cam.frames.length !== meta.frames) fail(`camera.json has ${cam.frames.length} frames, meta.json ${meta.frames}`);
  const K = [intr.focalPx, 0, intr.principalPointPx[0], 0, intr.focalPx, intr.principalPointPx[1], 0, 0, 1];
  cam.frames.forEach((f, i) => {
    const at = `frame ${i}`;
    if (f.frame !== i || !close(f.t, i / meta.fps, 1e-6)) fail(`${at}: frame number or time is off`);
    if (!(f.near > 0 && f.far > f.near)) fail(`${at}: near ${f.near}, far ${f.far}`);
    if (maxDiff(f.K, K) > 1e-9 * intr.focalPx) fail(`${at}: K is not the intrinsics' matrix`);
    const s = scaleOf(f.eye);
    const r = rigidity(f.worldToCamera);
    if (r.orthoError > THRESHOLDS.rigid || !close(r.det, 1, THRESHOLDS.rigid)) fail(`${at}: worldToCamera is not a rigid motion (error ${r.orthoError.toExponential(2)}, det ${r.det})`);
    const inv = invertRigid(f.worldToCamera);
    const rot = (m: readonly number[]): number[] => [0, 1, 2, 4, 5, 6, 8, 9, 10].map((k) => m[k] as number);
    const tr = (m: readonly number[]): number[] => [m[12] as number, m[13] as number, m[14] as number];
    if (maxDiff(rot(inv), rot(f.cameraToWorld)) > THRESHOLDS.rigid || maxDiff(tr(inv), tr(f.cameraToWorld)) > THRESHOLDS.position * s) fail(`${at}: cameraToWorld is not the inverse of worldToCamera`);
    if (maxDiff(tr(f.cameraToWorld), f.eye) > THRESHOLDS.position * s) fail(`${at}: the eye is not where the matrix puts the camera`);
    const look = lookAtWorldToCamera(f.eye, f.target, f.up);
    if (maxDiff(rot(look), rot(f.worldToCamera)) > THRESHOLDS.rigid || maxDiff(tr(look), tr(f.worldToCamera)) > THRESHOLDS.position * s) fail(`${at}: the matrix does not look from the eye at the target with that up`);
    if (!close(f.distanceM, Math.hypot(f.target[0] - f.eye[0], f.target[1] - f.eye[1], f.target[2] - f.eye[2]), 1e-3)) fail(`${at}: distanceM is not the eye-to-target distance`);
    const m = moveAt(meta.path, i / meta.fps);
    if (maxDiff(m.eye, f.eye) > 1e-9 * s || maxDiff(m.look, f.target) > 1e-9 * scaleOf(f.target)) fail(`${at}: the eye or target is not the seeded path's (meta.json path)`);
  });
}

const sameImage = (img: PngImage, width: number, height: number, depth: number, channels: number, indexed: boolean): string | null =>
  img.width !== width || img.height !== height || img.depth !== depth || img.channels !== channels || (img.palette !== null) !== indexed
    ? `${img.width}x${img.height} ${img.depth}-bit ${img.channels}-channel${img.palette ? ' indexed' : ''}, wanted ${width}x${height} ${depth}-bit ${channels}-channel${indexed ? ' indexed' : ''}`
    : null;

/** Check one clip's images, coverage and reprojection; the hash chain is checked before. */
function checkClip(root: string, line: ManifestLine, fail: (check: Check, message: string) => void): ClipReport {
  const dir = join(root, line.clip);
  const meta = readJson<MetaFile>(join(dir, 'meta.json'));
  const cam = readJson<CameraFile>(join(dir, 'camera.json'));
  checkCamera(cam, meta, (m) => fail('camera', m));
  const { width, height } = meta.size;
  const legend = meta.masks.legend.map((e) => parseInt(e.color.slice(1), 16));
  const intr = cam.intrinsics;
  const pairs: PairStats[] = [];
  let mismatches = 0;
  let normalErr = 0;
  let thin = 0;
  let prev: DepthView | null = null;
  const frames = Math.min(meta.frames, cam.frames.length);
  for (let i = 0; i < frames; i += 1) {
    const read = (s: string): PngImage | null => {
      const p = join(dir, s, frameFile(i));
      return existsSync(p) ? decodePng(new Uint8Array(readFileSync(p))) : null;
    };
    const rgb = read('frames');
    const dep = read('depth');
    const nor = read('normals');
    const ids = read('masks');
    if (!rgb || !dep || !nor || !ids) {
      fail('images', `frame ${i}: a file is missing`);
      prev = null;
      continue;
    }
    const bad = [
      ['frames', sameImage(rgb, width, height, 8, 3, false)], ['depth', sameImage(dep, width, height, 16, 1, false)],
      ['normals', sameImage(nor, width, height, 8, 3, false)], ['masks', sameImage(ids, width, height, 8, 1, true)],
    ].filter(([, e]) => e !== null);
    for (const [s, e] of bad) fail('images', `${s}/${frameFile(i)}: ${e}`);
    if (bad.length > 0) {
      prev = null;
      continue;
    }
    if (ids.palette?.length !== legend.length || ids.palette.some((c, k) => c !== legend[k])) fail('images', `masks/${frameFile(i)}: the palette is not the legend's colours`);
    const f = cam.frames[i] as CameraFrame;
    const depth = new Float64Array(width * height);
    let frameMismatch = 0;
    for (let p = 0; p < width * height; p += 1) {
      const code = dep.samples[p] as number;
      const id = ids.samples[p] as number;
      const n = [nor.samples[p * 3] as number, nor.samples[p * 3 + 1] as number, nor.samples[p * 3 + 2] as number];
      const hasNormal = n.some((c) => c !== NORMAL8_ZERO);
      if (id >= legend.length) fail('coverage', `masks/${frameFile(i)}: id ${id} is not in the legend`);
      if ((code !== 0) !== (id !== 0) || (code !== 0) !== hasNormal) frameMismatch += 1;
      if (hasNormal) normalErr = Math.max(normalErr, Math.abs(Math.hypot(...n.map(decodeNormal8)) - 1));
      depth[p] = decodeDepth(code, f.near, f.far);
    }
    if (frameMismatch > 0) fail('coverage', `frame ${i}: ${frameMismatch} pixels where depth, normals and mask disagree on whether there is geometry`);
    mismatches += frameMismatch;
    const view: DepthView = { depth, ids: Uint8Array.from(ids.samples), worldToCamera: f.worldToCamera, cameraToWorld: f.cameraToWorld };
    if (prev) {
      const s = pairStats(intr, prev, view, i - 1, THRESHOLDS.tolerance);
      pairs.push(s);
      const at = `frames ${i - 1} -> ${i}`;
      if (s.checked < THRESHOLDS.minChecked) thin += 1;
      else if (s.inlierShare < THRESHOLDS.minInlierShare) fail('reprojection', `${at}: ${(100 * s.inlierShare).toFixed(1)} % of ${s.checked} pixels within ${THRESHOLDS.tolerance} relative depth error, under ${100 * THRESHOLDS.minInlierShare} %`);
      if (s.checked >= THRESHOLDS.minChecked && s.medianRelError > THRESHOLDS.maxMedianRelError) fail('reprojection', `${at}: median relative depth error ${s.medianRelError.toExponential(2)}, over ${THRESHOLDS.maxMedianRelError}`);
      if (s.checked >= THRESHOLDS.minChecked && s.idAgreement < THRESHOLDS.minIdAgreement) fail('reprojection', `${at}: ${(100 * s.idAgreement).toFixed(1)} % of pixels land on their own id, under ${100 * THRESHOLDS.minIdAgreement} %`);
    }
    prev = view;
  }
  if (pairs.length > 0 && thin === pairs.length) fail('reprojection', `no pair of frames has ${THRESHOLDS.minChecked} pixels inside a surface to check depth against the cameras`);
  if (normalErr > THRESHOLDS.normalLength) fail('coverage', `a normal is ${normalErr.toFixed(4)} off unit length`);
  const judged = pairs.filter((p) => p.checked >= THRESHOLDS.minChecked);
  const worst = <K extends 'inlierShare' | 'medianRelError' | 'idAgreement'>(k: K, pick: (a: number, b: number) => number, none: number): number =>
    judged.length === 0 ? none : judged.map((p) => p[k]).reduce((a, b) => pick(a, b));
  return {
    clip: line.clip,
    pairs,
    minInlierShare: worst('inlierShare', Math.min, 1),
    maxMedianRelError: worst('medianRelError', Math.max, 0),
    minIdAgreement: worst('idAgreement', Math.min, 1),
    maxNormalLengthError: normalErr,
    coverageMismatches: mismatches,
    thinPairs: thin,
  };
}

export function verifyDataset(root: string): VerifyReport {
  const failures: Failure[] = [];
  const { lines, manifestSha256 } = checkHashes(root, (check, clip, message) => failures.push({ check, clip, message }));
  const clips: ClipReport[] = [];
  for (const line of lines) {
    if (!existsSync(join(root, line.clip, 'meta.json')) || !existsSync(join(root, line.clip, 'camera.json'))) {
      failures.push({ check: 'hashes', clip: line.clip, message: 'meta.json or camera.json is missing; the clip was not read' });
      continue;
    }
    clips.push(checkClip(root, line, (check, message) => failures.push({ check, clip: line.clip, message })));
  }
  return { ok: failures.length === 0, failures, clips, manifestSha256 };
}
