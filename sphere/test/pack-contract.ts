import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { DEPTH_CODE_NONE, NORMAL_CODE_ZERO, PACK_VERSION, applyM4, decodeDepth, decodeNormalComponent } from '@masia-media-lab/city/pack';
import { decodePng } from '@masia-media-lab/city/png';

/**
 * The control-pack contract as one check, for any pack the shared harness writes: the city's, the island's, the sphere's. It is
 * what the city's own tests assert of its pack, minus what only the city's geometry can say (its hero sphere): the files and
 * their hashes, the encodings, the camera record, and that the three passes agree pixel by pixel. It returns the problems as
 * sentences, so one call says everything that is wrong at once; the sphere's tests run it on a sphere pack and on a city pack.
 */
export interface ContractReport {
  readonly problems: readonly string[];
  readonly frames: number;
  readonly solidPixels: number;
  readonly skyPixels: number;
  /** The worst |length - 1| of a normal over every pixel with geometry. */
  readonly worstNormalLength: number;
}

interface Manifest {
  pack: string;
  version: number;
  fps: number;
  flightFrames: number;
  frames: { first: number; last: number; count: number; written: number[] };
  size: { width: number; height: number };
  encodings: { ids: { legend: { id: number; name: string; color: string }[]; blendedPixels: number } };
  files: { path: string; bytes: number; sha256: string }[];
  contentHash: string;
}

interface CameraFile {
  convention: Record<string, string>;
  fps: number;
  intrinsics: { width: number; height: number; fovYDeg: number; focalPx: number; principalPointPx: [number, number]; aspect: number };
  frames: { frame: number; t: number; near: number; far: number; distanceM: number; eye: number[]; target: number[]; up: number[]; worldToCamera: number[] }[];
}

/** The keys every manifest the harness writes has, in this order; a scene adds its own between `version` and `fps` and after `encodings`. */
const SHARED_KEYS = ['pack', 'version', 'fps', 'flightFrames', 'frames', 'size', 'units', 'encodings', 'files', 'contentHash'];
const PASSES = ['beauty', 'depth', 'normals', 'ids'];
const CONVENTION_KEYS = ['spaces', 'worldToCamera', 'pixels', 'projection', 'units'];

const sha = (b: Uint8Array | string): string => createHash('sha256').update(b).digest('hex');
const pad = (i: number): string => `f${String(i).padStart(4, '0')}.png`;

function walk(dir: string, base = ''): string[] {
  const out: string[] = [];
  for (const e of readdirSync(join(dir, base), { withFileTypes: true })) {
    const rel = base ? `${base}/${e.name}` : e.name;
    if (e.isDirectory()) out.push(...walk(dir, rel));
    else out.push(rel);
  }
  return out;
}

export function packContract(dir: string): ContractReport {
  const problems: string[] = [];
  const bad = (m: string): void => { if (problems.length < 40) problems.push(m); };
  const m = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8')) as Manifest;
  const cam = JSON.parse(readFileSync(join(dir, 'camera.json'), 'utf8')) as CameraFile;

  // -- the manifest's shape ---------------------------------------------------------------------------------------------------
  const keys = Object.keys(m);
  const shared = keys.filter((k) => SHARED_KEYS.includes(k));
  if (shared.join() !== SHARED_KEYS.join()) bad(`manifest keys ${shared.join(', ')} are not the shared ${SHARED_KEYS.join(', ')} in that order`);
  if (keys.indexOf('fps') < keys.indexOf('version') || keys.at(-1) !== 'contentHash' || keys.at(-2) !== 'files') bad('manifest: version before fps, files and contentHash last');
  if (m.version !== PACK_VERSION) bad(`manifest version ${m.version}, the harness writes ${PACK_VERSION}`);
  if (!/-control-pack$/.test(m.pack)) bad(`manifest pack "${m.pack}" is not a "<scene>-control-pack"`);

  // -- files and hashes -------------------------------------------------------------------------------------------------------
  const written = m.frames.written;
  const expected = ['camera.json', ...written.flatMap((i) => PASSES.map((k) => `${k}/${pad(i)}`))].sort();
  const listed = m.files.map((f) => f.path);
  if (listed.join() !== [...listed].sort().join()) bad('manifest files are not sorted by path');
  if ([...listed].sort().join() !== expected.join()) bad(`manifest lists ${listed.length} files, the frames written make ${expected.length}`);
  const onDisk = walk(dir).filter((p) => p !== 'manifest.json').sort();
  if (onDisk.join() !== expected.join()) bad(`the pack directory holds ${onDisk.length} files besides the manifest, ${expected.length} expected`);
  for (const f of m.files) {
    const bytes = readFileSync(join(dir, f.path));
    if (bytes.length !== f.bytes) bad(`${f.path}: ${bytes.length} bytes, the manifest says ${f.bytes}`);
    if (sha(bytes) !== f.sha256) bad(`${f.path}: sha256 differs from the manifest's`);
  }
  if (sha(m.files.map((f) => `${f.path} ${f.sha256}`).join('\n')) !== m.contentHash) bad('contentHash is not the sha256 of the file list');

  // -- frames ---------------------------------------------------------------------------------------------------------------
  const sorted = [...new Set(written)].sort((a, b) => a - b);
  if (sorted.join() !== written.join()) bad('frames.written is not sorted and unique');
  if (m.frames.count !== written.length || m.frames.first !== written[0] || m.frames.last !== written.at(-1)) bad('frames first/last/count disagree with written');
  if ((written.at(-1) as number) >= m.flightFrames) bad(`frame ${written.at(-1)} is past flightFrames ${m.flightFrames}`);

  // -- the camera record ------------------------------------------------------------------------------------------------------
  if (Object.keys(cam.convention).join() !== CONVENTION_KEYS.join()) bad(`camera.json convention keys ${Object.keys(cam.convention).join(', ')}`);
  if (cam.fps !== m.fps) bad('camera.json fps differs from the manifest');
  const intr = cam.intrinsics;
  const { width, height } = m.size;
  if (intr.width !== width || intr.height !== height) bad('intrinsics size differs from the manifest');
  const tanHalf = Math.tan((intr.fovYDeg * Math.PI) / 360);
  if (Math.abs(intr.focalPx - height / 2 / tanHalf) > 1e-9 * intr.focalPx) bad('focalPx is not (height / 2) / tan(fovY / 2)');
  if (intr.principalPointPx[0] !== width / 2 || intr.principalPointPx[1] !== height / 2 || Math.abs(intr.aspect - width / height) > 1e-12) bad('principal point is not the centre, or aspect is not width / height');
  if (cam.frames.map((f) => f.frame).join() !== written.join()) bad('camera.json frames are not the frames written');
  for (const f of cam.frames) {
    const at = `camera frame ${f.frame}`;
    if (Math.abs(f.t - f.frame / m.fps) > 1e-9) bad(`${at}: t ${f.t} is not frame / fps`);
    if (!(f.near > 0 && f.far > f.near)) bad(`${at}: near ${f.near}, far ${f.far}`);
    const w = f.worldToCamera;
    // A rigid world-to-view matrix: an orthonormal rotation of determinant 1, the eye at the origin, the target straight ahead (-Z).
    const col = (c: number): number[] => [w[c * 4] as number, w[c * 4 + 1] as number, w[c * 4 + 2] as number];
    const [a, b, c] = [col(0), col(1), col(2)];
    const dot = (u: number[], v: number[]): number => (u[0] as number) * (v[0] as number) + (u[1] as number) * (v[1] as number) + (u[2] as number) * (v[2] as number);
    const ortho = Math.max(Math.abs(dot(a, a) - 1), Math.abs(dot(b, b) - 1), Math.abs(dot(c, c) - 1), Math.abs(dot(a, b)), Math.abs(dot(a, c)), Math.abs(dot(b, c)));
    const det = (a[0] as number) * ((b[1] as number) * (c[2] as number) - (b[2] as number) * (c[1] as number))
      - (b[0] as number) * ((a[1] as number) * (c[2] as number) - (a[2] as number) * (c[1] as number))
      + (c[0] as number) * ((a[1] as number) * (b[2] as number) - (a[2] as number) * (b[1] as number));
    const affine = Math.max(Math.abs(w[3] as number), Math.abs(w[7] as number), Math.abs(w[11] as number), Math.abs((w[15] as number) - 1));
    if (ortho > 1e-6 || Math.abs(det - 1) > 1e-6 || affine > 1e-9) bad(`${at}: worldToCamera is not a rigid transform`);
    const eye = applyM4(w, f.eye as [number, number, number]);
    const scale = Math.max(1, f.distanceM);
    if (Math.hypot(...eye) > 1e-6 * scale) bad(`${at}: worldToCamera does not put the eye at the origin`);
    const tgt = applyM4(w, f.target as [number, number, number]);
    if (Math.hypot(tgt[0], tgt[1], tgt[2] + f.distanceM) > 1e-6 * scale) bad(`${at}: the target is not ${f.distanceM} m down -Z`);
  }

  // -- the pictures, pixel by pixel -------------------------------------------------------------------------------------------
  const legend = m.encodings.ids.legend;
  if (legend.some((e, k) => e.id !== k)) bad('legend ids are not 0, 1, 2, ... in order');
  const skyId = legend.find((e) => e.name === 'sky')?.id;
  if (skyId === undefined) bad('the legend has no "sky"');
  const palette = legend.map((e) => parseInt(e.color.slice(1), 16));
  if (m.encodings.ids.blendedPixels !== 0) bad(`blendedPixels is ${m.encodings.ids.blendedPixels}, not 0`);
  let solidPixels = 0;
  let skyPixels = 0;
  let worstNormalLength = 0;
  for (const f of cam.frames) {
    const read = (k: string) => decodePng(readFileSync(join(dir, k, pad(f.frame))));
    const beauty = read('beauty');
    const depth = read('depth');
    const normals = read('normals');
    const ids = read('ids');
    const at = `frame ${f.frame}`;
    const sized = (img: { width: number; height: number }) => img.width === width && img.height === height;
    const before = problems.length;
    if (!sized(beauty) || beauty.depth !== 8 || (beauty.channels !== 3 && beauty.channels !== 4)) bad(`${at}: beauty is not an 8-bit RGB(A) PNG of ${width}x${height}`);
    if (!sized(depth) || depth.depth !== 16 || depth.channels !== 1) bad(`${at}: depth is not a 16-bit grey PNG of ${width}x${height}`);
    if (!sized(normals) || normals.depth !== 16 || normals.channels !== 3) bad(`${at}: normals are not a 16-bit RGB PNG of ${width}x${height}`);
    if (!sized(ids) || ids.depth !== 8 || ids.channels !== 1 || !ids.palette) bad(`${at}: ids are not an 8-bit indexed PNG of ${width}x${height}`);
    else if (ids.palette.join() !== palette.join()) bad(`${at}: the ids palette is not the legend's colours`);
    if (problems.length > before) continue;
    for (let p = 0; p < width * height; p += 1) {
      const id = ids.samples[p] as number;
      const code = depth.samples[p] as number;
      const n = [0, 1, 2].map((c) => normals.samples[p * 3 + c] as number);
      if (id >= legend.length) { bad(`${at}: pixel ${p} has id ${id}, which the legend does not name`); continue; }
      if (id === skyId) {
        skyPixels += 1;
        if (code !== DEPTH_CODE_NONE) bad(`${at}: sky pixel ${p} has a depth`);
        if (n.some((v) => v !== NORMAL_CODE_ZERO)) bad(`${at}: sky pixel ${p} has a normal`);
        continue;
      }
      solidPixels += 1;
      const z = decodeDepth(code, f.near, f.far);
      if (code === DEPTH_CODE_NONE || z < f.near * (1 - 1e-9) || z > f.far * (1 + 1e-9)) bad(`${at}: pixel ${p} (id ${id}) has no depth inside near..far`);
      worstNormalLength = Math.max(worstNormalLength, Math.abs(Math.hypot(...n.map(decodeNormalComponent)) - 1));
    }
  }
  // A component steps by 1 / 32767, so a length cannot be truer than a few of those.
  if (worstNormalLength >= 3 / (NORMAL_CODE_ZERO - 1)) bad(`a normal is ${worstNormalLength.toExponential(2)} off unit length`);
  if (solidPixels === 0) bad('no pixel of any frame has geometry');
  return { problems, frames: cam.frames.length, solidPixels, skyPixels, worstNormalLength };
}
