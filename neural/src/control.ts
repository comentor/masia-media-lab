/**
 * The control video: a flight's depth, as the picture a depth-conditioned video model reads.
 *
 * The pack's depth is 16-bit and logarithmic, exact, with code 0 for "no geometry". A control video is 8-bit and relative: near is
 * bright, far is dark, nothing is black, the way a monocular depth estimator draws it. The step between the two is
 *
 *     v = FLOOR + (1/z - 1/zFar) / (1/zNear - 1/zFar) * (255 - FLOOR)        for a pixel with geometry
 *     v = 0                                                                  for sky (code 0)
 *
 * where zNear and zFar are the nearest and farthest depths IN THAT FRAME. Inverse depth, not depth, because a depth network's own
 * output is closer to disparity: a surface twice as near is twice as bright, and the far field is compressed instead of the near one.
 * The FLOOR (32) keeps the farthest solid thing above the sky, so a distant sphere is not read as a hole. The normalisation is per
 * frame, so a flight that starts 57 m from a sphere and ends 51 km from the whole city keeps the same contrast throughout; the price is
 * that a frame's brightness is not comparable with the next one's, and the control video can pump where the nearest surface jumps.
 *
 * Depth is one of four things the control video can be (`--control`). A depth map of a sphere is a smooth grey disc: it has no outline
 * and no facets, which is what a depth-conditioned model is then free to draw anything over. So the geometry's EDGES can be the control
 * instead, white lines about two pixels wide on black (`geometryEdges`): the outline of every body (an id boundary or a depth jump, the
 * edges the shape gate holds the output against) and the creases where a flat-shaded surface turns by more than a set angle, so a
 * faceted sphere keeps its facets. A body that covers only a few pixels is drawn as a small filled dot, with no facets, because its
 * creases would be a smear. `depth-edges` is the larger of the edges and 0.6 times the depth; `edges-over-depth` is the depth with
 * the edges drawn black over it.
 */
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { decodeDepth, DEPTH_CODE_NONE } from '@masia-media-lab/city/pack';
import { apartTest, DEFAULTS, truthOf } from '@masia-media-lab/gates';

export const CONTROL_FLOOR = 32;

/** One depth frame (16-bit codes) to one 8-bit control frame. */
export function controlFrame(depth: Uint16Array, near: number, far: number, floor: number = CONTROL_FLOOR): Uint8Array {
  let lo = 65536;
  let hi = 0;
  for (let i = 0; i < depth.length; i += 1) {
    const c = depth[i]!;
    if (c === DEPTH_CODE_NONE) continue;
    if (c < lo) lo = c;
    if (c > hi) hi = c;
  }
  const out = new Uint8Array(depth.length);
  if (hi === 0) return out; // all sky
  const inverse = (code: number): number => 1 / decodeDepth(code, near, far);
  const dNear = inverse(lo);
  const dFar = inverse(hi);
  const span = dNear - dFar;
  // one value per code in range: a frame has a million pixels and at most 65535 codes
  const lut = new Uint8Array(hi + 1);
  for (let c = lo; c <= hi; c += 1) lut[c] = span > 0 ? Math.round(floor + ((inverse(c) - dFar) / span) * (255 - floor)) : 255;
  for (let i = 0; i < depth.length; i += 1) {
    const c = depth[i]!;
    if (c !== DEPTH_CODE_NONE) out[i] = lut[c]!;
  }
  return out;
}

/** What the control video shows: the depth, the geometry's edges alone, or the two together (see the top of this file). */
export const CONTROL_KINDS = ['depth', 'edges', 'depth-edges', 'edges-over-depth'] as const;
export type ControlKind = (typeof CONTROL_KINDS)[number];
export const isControlKind = (value: string): value is ControlKind => (CONTROL_KINDS as readonly string[]).includes(value);

export interface EdgeOptions {
  /** A flat-shaded surface turning by more than this many degrees between two pixels is a crease. */
  readonly creaseDeg: number;
  /** A body whose screen radius (half its larger extent) is under this many pixels is drawn as a dot, not outlined. 0 turns the dots off. */
  readonly lodRadiusPx: number;
}

export const EDGE_DEFAULTS: EdgeOptions = { creaseDeg: 20, lodRadiusPx: 6 };

/** One frame of the pack, decoded: what `geometryEdges` reads. `normals` is the pack's 16-bit view-space normal, three samples a pixel. */
export interface EdgeInput {
  readonly width: number;
  readonly height: number;
  readonly depth: Uint16Array;
  readonly ids: Uint8Array;
  readonly normals: Uint16Array;
  readonly near: number;
  readonly far: number;
  readonly skyId: number;
}

const NORMAL_ZERO = 32768; // city/src/pack.ts NORMAL_CODE_ZERO: no geometry decodes to the zero vector
const NORMAL_SPAN = 32767;

/**
 * The lines of one frame: 1 where there is one. The outline of every body comes from the shape gate's own truth (so what the control
 * shows is what the gate asks for); to it are added the creases of flat-shaded surfaces, and a body smaller than `lodRadiusPx` loses
 * its lines and becomes a filled dot of 3 to 5 pixels. A `body` here is a run of neighbouring solid pixels of one id and one depth: the
 * pack has ids per kind of thing, not per instance, so the instances are told apart the way the gate tells them apart.
 */
export function geometryEdges(input: EdgeInput, opts: EdgeOptions = EDGE_DEFAULTS, depthJump: number = DEFAULTS.shapeDepthJump): Uint8Array {
  const { width, height, normals } = input;
  const n = width * height;
  if (normals.length !== n * 3) throw new RangeError(`the normals hold ${normals.length} samples, a ${width}x${height} frame needs ${n * 3}`);
  const { edges, solid } = truthOf(input, depthJump);
  const out = Uint8Array.from(edges);
  const apart = apartTest(input, depthJump);
  const cosCrease = Math.cos((opts.creaseDeg * Math.PI) / 180);

  // creases, and the bodies (union-find over neighbouring pixels that are not apart)
  const parent = new Int32Array(n);
  for (let p = 0; p < n; p += 1) parent[p] = p;
  const find = (p: number): number => {
    let r = p;
    while (parent[r] !== r) r = parent[r]!;
    while (parent[p] !== r) {
      const next = parent[p]!;
      parent[p] = r;
      p = next;
    }
    return r;
  };
  // the normals as unit vectors, once: a pixel whose normal is not a direction (no geometry, or a degenerate primitive) is not valid
  const unit = new Float32Array(n * 3);
  const valid = new Uint8Array(n);
  for (let p = 0; p < n; p += 1) {
    const x = (normals[p * 3]! - NORMAL_ZERO) / NORMAL_SPAN;
    const y = (normals[p * 3 + 1]! - NORMAL_ZERO) / NORMAL_SPAN;
    const z = (normals[p * 3 + 2]! - NORMAL_ZERO) / NORMAL_SPAN;
    const len = Math.hypot(x, y, z);
    if (len < 0.5) continue;
    valid[p] = 1;
    unit[p * 3] = x / len;
    unit[p * 3 + 1] = y / len;
    unit[p * 3 + 2] = z / len;
  }
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const p = y * width + x;
      if (!solid[p]) continue;
      for (const q of [x + 1 < width ? p + 1 : -1, y + 1 < height ? p + width : -1]) {
        if (q < 0 || !solid[q] || apart(p, q)) continue;
        parent[find(q)] = find(p);
        if (valid[p] && valid[q] && unit[p * 3]! * unit[q * 3]! + unit[p * 3 + 1]! * unit[q * 3 + 1]! + unit[p * 3 + 2]! * unit[q * 3 + 2]! < cosCrease) {
          out[p] = 1;
          out[q] = 1;
        }
      }
    }
  }
  if (opts.lodRadiusPx <= 0) return out;

  // each body's extent; the small ones are replaced by a dot
  const minX = new Int32Array(n).fill(width);
  const maxX = new Int32Array(n).fill(-1);
  const minY = new Int32Array(n).fill(height);
  const maxY = new Int32Array(n).fill(-1);
  const area = new Uint32Array(n);
  const sumX = new Float64Array(n);
  const sumY = new Float64Array(n);
  const root = new Int32Array(n).fill(-1);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const p = y * width + x;
      if (!solid[p]) continue;
      const r = find(p);
      root[p] = r;
      area[r] = area[r]! + 1;
      sumX[r] = sumX[r]! + x + 0.5;
      sumY[r] = sumY[r]! + y + 0.5;
      if (x < minX[r]!) minX[r] = x;
      if (x > maxX[r]!) maxX[r] = x;
      if (y < minY[r]!) minY[r] = y;
      if (y > maxY[r]!) maxY[r] = y;
    }
  }
  for (let r = 0; r < n; r += 1) {
    if (area[r] === 0 || root[r] !== r) continue;
    const extent = Math.max(maxX[r]! - minX[r]! + 1, maxY[r]! - minY[r]! + 1) / 2;
    if (extent >= opts.lodRadiusPx) continue;
    for (let y = Math.max(0, minY[r]! - 1); y <= Math.min(height - 1, maxY[r]! + 1); y += 1) {
      for (let x = Math.max(0, minX[r]! - 1); x <= Math.min(width - 1, maxX[r]! + 1); x += 1) {
        const p = y * width + x;
        if (root[p] === r || !solid[p]) out[p] = 0;
      }
    }
    const cx = sumX[r]! / area[r]!;
    const cy = sumY[r]! / area[r]!;
    const radius = Math.min(2.5, Math.max(1.5, extent));
    for (let y = Math.max(0, Math.floor(cy - radius)); y <= Math.min(height - 1, Math.ceil(cy + radius)); y += 1) {
      for (let x = Math.max(0, Math.floor(cx - radius)); x <= Math.min(width - 1, Math.ceil(cx + radius)); x += 1) {
        if ((x + 0.5 - cx) ** 2 + (y + 0.5 - cy) ** 2 <= radius * radius) out[y * width + x] = 1;
      }
    }
  }
  return out;
}

/** The lines as a control frame: white on black. */
export function edgeFrame(edges: Uint8Array): Uint8Array {
  const out = new Uint8Array(edges.length);
  for (let i = 0; i < edges.length; i += 1) if (edges[i]) out[i] = 255;
  return out;
}

/** The control frame of a kind that draws the edges over, or with, a depth control frame `depthGrey` (from `controlFrame`). */
export function combineEdges(kind: 'depth-edges' | 'edges-over-depth', depthGrey: Uint8Array, edges: Uint8Array): Uint8Array {
  if (depthGrey.length !== edges.length) throw new RangeError(`the depth frame has ${depthGrey.length} pixels, the edges ${edges.length}`);
  const out = new Uint8Array(edges.length);
  for (let i = 0; i < edges.length; i += 1) {
    if (kind === 'depth-edges') out[i] = edges[i] ? 255 : Math.round(0.6 * depthGrey[i]!);
    else out[i] = edges[i] ? 0 : depthGrey[i]!;
  }
  return out;
}

export const FFMPEG = process.env['FFMPEG'] || 'ffmpeg';

/**
 * Encodes grey frames to an H.264 mp4: crf 10, yuv420p, one thread and no version stamp, so the same frames give the same bytes with
 * the same ffmpeg build (x264's output depends on its thread count and the muxer writes its own version unless told not to).
 * The frames are piped as raw video, so they may be named and numbered however the pack names them.
 */
export async function encodeControlVideo(frames: Iterable<Uint8Array> | AsyncIterable<Uint8Array>, width: number, height: number, fps: number, file: string): Promise<void> {
  const args = [
    '-hide_banner', '-v', 'error', '-nostats', '-y',
    '-f', 'rawvideo', '-pix_fmt', 'gray', '-s', `${width}x${height}`, '-r', String(fps), '-i', '-',
    '-an', '-c:v', 'libx264', '-preset', 'medium', '-crf', '10', '-pix_fmt', 'yuv420p', '-threads', '1',
    '-fflags', '+bitexact', '-flags:v', '+bitexact', '-map_metadata', '-1', file,
  ];
  const child = spawn(FFMPEG, args, { stdio: ['pipe', 'ignore', 'pipe'] });
  let err = '';
  child.stderr.on('data', (d: Buffer) => {
    err += d.toString('utf8');
  });
  const closed = new Promise<number>((resolve, reject) => {
    child.on('error', (e: NodeJS.ErrnoException) => reject(new Error(e.code === 'ENOENT' ? 'ffmpeg not found: install it or set FFMPEG to its path' : e.message)));
    child.on('close', (code) => resolve(code ?? -1));
  });
  child.stdin.on('error', () => undefined); // a dead ffmpeg is reported by its exit code below, not by EPIPE
  for await (const frame of frames) {
    if (!child.stdin.write(frame)) await Promise.race([once(child.stdin, 'drain'), closed]);
  }
  child.stdin.end();
  const code = await closed;
  if (code !== 0) throw new Error(`ffmpeg failed encoding ${file} (exit ${code}): ${err.trim().split('\n').slice(-3).join(' | ')}`);
}

/** The frames of a clip as a numbered PNG sequence become one mp4 (the model's output): crf 12, yuv420p, same bitexact settings. */
export async function encodeFramesToMp4(pattern: string, fps: number, file: string): Promise<void> {
  const child = spawn(
    FFMPEG,
    ['-hide_banner', '-v', 'error', '-nostats', '-y', '-framerate', String(fps), '-i', pattern, '-an', '-c:v', 'libx264', '-preset', 'medium', '-crf', '12', '-pix_fmt', 'yuv420p', '-threads', '1', '-fflags', '+bitexact', '-flags:v', '+bitexact', '-map_metadata', '-1', file],
    { stdio: ['ignore', 'ignore', 'pipe'] },
  );
  let err = '';
  child.stderr.on('data', (d: Buffer) => {
    err += d.toString('utf8');
  });
  const code = await new Promise<number>((resolve, reject) => {
    child.on('error', (e: NodeJS.ErrnoException) => reject(new Error(e.code === 'ENOENT' ? 'ffmpeg not found: install it or set FFMPEG to its path' : e.message)));
    child.on('close', (c) => resolve(c ?? -1));
  });
  if (code !== 0) throw new Error(`ffmpeg failed encoding ${file} (exit ${code}): ${err.trim().split('\n').slice(-3).join(' | ')}`);
}
