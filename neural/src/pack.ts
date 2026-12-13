/**
 * The control pack of any engine: what a neural pass reads, whoever drew it. The city writes one (`city/src/control.ts`); an engine that
 * draws in 2D writes one too, with fewer layers. On disk:
 *
 *   manifest.json      { pack, engine?, fps?, frames: { written: [n, ...] }, size: { width, height },
 *                        encodings?: { masks | ids: { legend: [{ id, name }] } }, files: [{ path, bytes, sha256 }], contentHash }
 *   frames/fNNNN.png   the engine's own picture of frame NNNN                         (the city calls the folder beauty/)
 *   masks/fNNNN.png    one id per pixel: 8-bit grey or a palette index; or a colour,  (the city: ids/)
 *                      one colour a body, black for nothing solid
 *   depth/fNNNN.png    optional: 16-bit codes, 0 nothing solid, 1..65535 log-encoded between the frame's near and far
 *   normals/fNNNN.png  optional: 16-bit RGB, the view-space normal
 *   camera.json        { frames: [{ frame, near, far, ... }] }: needed with depth/, optional without
 *
 * `files` lists every file but the manifest, each with its sha256; `contentHash` is the sha256 of the lines "<path> <sha256>" in path order,
 * joined by a newline (the city's rule). Reading a pack checks all of it. The id named `sky` in the legend is nothing solid (0 when there is
 * no legend). A pack without depth gives the shape gate the outlines of its masks only: see `gateView`.
 */
import { createHash } from 'node:crypto';
import { copyFile, mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { crc32, deflateSync } from 'node:zlib';
import { decodePng, type PngPixels } from '@masia-media-lab/gates';

export const PACK_CONTRACT = 'control-pack';
export const PACK_CONTRACT_VERSION = 1;

/** The four picture layers, and the folder names each is found under (the contract's first, then the city's). */
export const LAYER_DIRS = {
  frames: ['frames', 'beauty'],
  masks: ['masks', 'ids'],
  depth: ['depth'],
  normals: ['normals'],
} as const;
export type Layer = keyof typeof LAYER_DIRS;

export interface ControlPack {
  readonly dir: string;
  /** Which engine drew it: `manifest.engine`, else `manifest.pack` (the city's says `city-control-pack`). */
  readonly engine: string;
  /** The rate the frames are meant to play at, when the manifest says one. */
  readonly fps: number | null;
  readonly width: number;
  readonly height: number;
  /** The frame numbers the pack holds, in order: the clip's frame i answers written[i]. */
  readonly written: readonly number[];
  /** The folder of each layer, or null for a layer the pack does not have. */
  readonly layers: { readonly frames: string; readonly masks: string; readonly depth: string | null; readonly normals: string | null };
  readonly camera: boolean;
  /** The mask id of nothing solid. */
  readonly skyId: number;
  readonly contentHash: string;
  /** What the shape gate can read from it: the depth and the masks, or the masks alone. */
  readonly reads: 'depth+masks' | 'masks';
}

export class PackError extends Error {}

export const frameName = (n: number): string => `f${String(n).padStart(4, '0')}.png`;
export const framePath = (pack: ControlPack, layer: Layer, n: number): string => {
  const dir = pack.layers[layer];
  if (dir === null) throw new PackError(`${pack.dir} has no ${layer}`);
  return join(pack.dir, dir, frameName(n));
};

const sha = (bytes: Uint8Array | string): string => createHash('sha256').update(bytes).digest('hex');
export const contentHashOf = (files: readonly { path: string; sha256: string }[]): string =>
  sha([...files].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0)).map((f) => `${f.path} ${f.sha256}`).join('\n'));

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

async function json(file: string): Promise<Record<string, unknown>> {
  try {
    return JSON.parse(await readFile(file, 'utf8')) as Record<string, unknown>;
  } catch (error) {
    throw new PackError(`${file}: ${(error as Error).message}`);
  }
}

/**
 * Reads and checks a pack: the manifest's frames and size, the layers it has, every file listed against its sha256 and size, every frame of
 * every layer listed, the content hash, and camera.json where there is depth. Throws a `PackError` that says what is wrong.
 */
export async function readControlPack(dir: string): Promise<ControlPack> {
  const root = resolve(dir);
  const m = (await json(join(root, 'manifest.json'))) as {
    pack?: unknown; engine?: unknown; fps?: unknown;
    frames?: { written?: unknown }; size?: { width?: unknown; height?: unknown };
    encodings?: { masks?: { legend?: unknown }; ids?: { legend?: unknown } };
    files?: unknown; contentHash?: unknown;
  };
  const written = m.frames?.written;
  if (!Array.isArray(written) || written.length === 0 || !written.every((n) => Number.isInteger(n) && n >= 0)) throw new PackError(`${root}: manifest.json has no frames.written (frame numbers, at least one)`);
  if (new Set(written).size !== written.length) throw new PackError(`${root}: manifest.json lists a frame twice`);
  const width = m.size?.width;
  const height = m.size?.height;
  if (!Number.isInteger(width) || !Number.isInteger(height) || (width as number) < 8 || (height as number) < 8) throw new PackError(`${root}: manifest.json has no size (width and height, whole numbers)`);
  if (!Array.isArray(m.files) || m.files.length === 0) throw new PackError(`${root}: manifest.json lists no files with their sha256`);

  const layers: Record<Layer, string | null> = { frames: null, masks: null, depth: null, normals: null };
  for (const layer of Object.keys(LAYER_DIRS) as Layer[]) {
    for (const name of LAYER_DIRS[layer]) {
      if (await exists(join(root, name))) {
        layers[layer] = name;
        break;
      }
    }
  }
  if (layers.frames === null) throw new PackError(`${root} has no frames/ (or beauty/): the engine's own picture of each frame`);
  if (layers.masks === null) throw new PackError(`${root} has no masks/ (or ids/): one id per pixel of each frame`);
  const camera = await exists(join(root, 'camera.json'));
  if (layers.depth !== null && !camera) throw new PackError(`${root} has depth/ but no camera.json: the depth codes are read between each frame's near and far`);

  const listed = new Map<string, { bytes?: number; sha256: string }>();
  for (const f of m.files as Array<{ path?: unknown; bytes?: unknown; sha256?: unknown }>) {
    if (typeof f?.path !== 'string' || typeof f.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(f.sha256)) throw new PackError(`${root}: a file of manifest.json has no path or sha256`);
    if (f.path.includes('..') || f.path.startsWith('/') || f.path.includes('\\')) throw new PackError(`${root}: manifest.json lists "${f.path}", which is not a path inside the pack`);
    listed.set(f.path, { sha256: f.sha256, ...(typeof f.bytes === 'number' ? { bytes: f.bytes } : {}) });
  }
  for (const layer of Object.keys(LAYER_DIRS) as Layer[]) {
    const name = layers[layer];
    if (name === null) continue;
    for (const n of written as number[]) if (!listed.has(`${name}/${frameName(n)}`)) throw new PackError(`${root}: manifest.json does not list ${name}/${frameName(n)}`);
  }
  if (camera && !listed.has('camera.json')) throw new PackError(`${root}: manifest.json does not list camera.json`);
  for (const [path, want] of listed) {
    let bytes: Uint8Array;
    try {
      bytes = await readFile(join(root, path));
    } catch {
      throw new PackError(`${root}: ${path} is listed but not there`);
    }
    if (want.bytes !== undefined && bytes.length !== want.bytes) throw new PackError(`${root}: ${path} is ${bytes.length} bytes, the manifest says ${want.bytes}`);
    if (sha(bytes) !== want.sha256) throw new PackError(`${root}: ${path} does not match its sha256 in the manifest`);
  }
  const contentHash = contentHashOf([...listed].map(([path, f]) => ({ path, sha256: f.sha256 })));
  if (m.contentHash !== undefined && m.contentHash !== contentHash) throw new PackError(`${root}: the manifest's contentHash is not the hash of its files`);

  if (camera) {
    const cam = (await json(join(root, 'camera.json'))) as { frames?: Array<{ frame?: unknown; near?: unknown; far?: unknown }> };
    const ranged = new Set((cam.frames ?? []).filter((f) => typeof f.near === 'number' && typeof f.far === 'number' && f.near > 0 && f.far > f.near).map((f) => f.frame));
    if (layers.depth !== null) for (const n of written as number[]) if (!ranged.has(n)) throw new PackError(`${root}: camera.json has no near and far for frame ${n}`);
  }
  const legend = (m.encodings?.masks?.legend ?? m.encodings?.ids?.legend) as Array<{ id?: unknown; name?: unknown }> | undefined;
  const sky = Array.isArray(legend) ? legend.find((e) => e?.name === 'sky') : undefined;
  return {
    dir: root,
    engine: typeof m.engine === 'string' ? m.engine : typeof m.pack === 'string' ? m.pack : 'unknown',
    fps: typeof m.fps === 'number' && m.fps > 0 ? m.fps : null,
    width: width as number,
    height: height as number,
    written: written as number[],
    layers: { frames: layers.frames, masks: layers.masks, depth: layers.depth, normals: layers.normals },
    camera,
    skyId: typeof sky?.id === 'number' ? sky.id : 0,
    contentHash,
    reads: layers.depth !== null ? 'depth+masks' : 'masks',
  };
}

/** What an engine hands over to make a pack: PNG bytes per layer, one per frame of `written`, in that order. */
export interface PackInput {
  readonly engine: string;
  readonly fps?: number;
  readonly width: number;
  readonly height: number;
  readonly written: readonly number[];
  readonly frames: readonly Uint8Array[];
  readonly masks: readonly Uint8Array[];
  readonly depth?: readonly Uint8Array[];
  readonly normals?: readonly Uint8Array[];
  /** Needed with depth: each frame's near and far, and whatever else the engine keeps of its camera. */
  readonly camera?: { readonly frames: readonly { readonly frame: number; readonly near: number; readonly far: number }[] } & Record<string, unknown>;
  readonly legend?: readonly { readonly id: number; readonly name: string }[];
  /** More for the manifest (what the engine wants to say about its encodings, its seed). */
  readonly extra?: Record<string, unknown>;
}

/** Writes a pack by the contract above, with its manifest of hashes. Gives back the content hash. */
export async function writeControlPack(dir: string, p: PackInput): Promise<string> {
  const n = p.written.length;
  for (const [layer, list] of Object.entries({ frames: p.frames, masks: p.masks, depth: p.depth, normals: p.normals })) {
    if (list !== undefined && list.length !== n) throw new PackError(`${layer}: ${list.length} pictures for ${n} frames`);
  }
  if (p.depth && !p.camera) throw new PackError('a pack with depth needs camera.json: each frame\'s near and far');
  const root = resolve(dir);
  const files: { path: string; bytes: number; sha256: string }[] = [];
  const put = async (path: string, bytes: Uint8Array): Promise<void> => {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), bytes);
    files.push({ path, bytes: bytes.length, sha256: sha(bytes) });
  };
  for (const [layer, list] of [['frames', p.frames], ['masks', p.masks], ['depth', p.depth], ['normals', p.normals]] as const) {
    if (!list) continue;
    for (let i = 0; i < n; i += 1) await put(`${layer}/${frameName(p.written[i]!)}`, list[i]!);
  }
  if (p.camera) await put('camera.json', Buffer.from(`${JSON.stringify(p.camera, null, 2)}\n`));
  files.sort((a, b) => (a.path < b.path ? -1 : 1));
  const contentHash = contentHashOf(files);
  const manifest = {
    pack: PACK_CONTRACT,
    version: PACK_CONTRACT_VERSION,
    engine: p.engine,
    ...(p.fps !== undefined ? { fps: p.fps } : {}),
    frames: { count: n, written: p.written },
    size: { width: p.width, height: p.height },
    layers: ['frames', 'masks', ...(p.depth ? ['depth'] : []), ...(p.normals ? ['normals'] : [])],
    encodings: { masks: { legend: p.legend ?? [{ id: 0, name: 'sky' }] } },
    ...(p.extra ?? {}),
    files,
    contentHash,
  };
  await writeFile(join(root, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  return contentHash;
}

/** An 8-bit grey PNG (filter 0 on every row): the masks and the empty depth of a gate view. */
export function grey8Png(width: number, height: number, pixels: Uint8Array): Uint8Array {
  const raw = Buffer.alloc((width + 1) * height);
  for (let y = 0; y < height; y += 1) raw.set(pixels.subarray(y * width, (y + 1) * width), y * (width + 1) + 1);
  const chunk = (type: string, body: Uint8Array): Buffer => {
    const head = Buffer.alloc(8);
    head.writeUInt32BE(body.length, 0);
    head.write(type, 4, 'latin1');
    const tail = Buffer.alloc(4);
    tail.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), body])) >>> 0, 0);
    return Buffer.concat([head, body, tail]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 0; // grey
  return new Uint8Array(Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]));
}

/**
 * A mask as ids, one byte a pixel. A grey or palette mask of 8 bits is its own ids. Anything else (a colour, 16 bits) is numbered: black (all
 * samples 0) is `skyId`, every other value gets the next id in the order of its value. The numbering is the frame's own, which is enough:
 * the gate asks only whether two pixels have the same id, and whether a pixel is sky.
 */
export function maskIds(img: PngPixels, skyId: number): Uint8Array {
  const { width, height, channels, samples } = img;
  const count = width * height;
  if (channels === 1 && img.depth === 8) return Uint8Array.from(samples.subarray(0, count));
  const colour = channels >= 3 ? 3 : 1; // alpha is not a body
  const keys = new Array<string>(count);
  const distinct = new Set<string>();
  for (let p = 0; p < count; p += 1) {
    const k = Array.from(samples.subarray(p * channels, p * channels + colour)).join(',');
    keys[p] = k;
    distinct.add(k);
  }
  const black = Array.from({ length: colour }, () => '0').join(',');
  const order = [...distinct].filter((k) => k !== black).sort();
  if (order.length > 254) throw new PackError(`a mask has ${order.length} colours: at most 254 bodies a frame`);
  const id = new Map<string, number>([[black, skyId]]);
  let next = 0;
  for (const k of order) {
    if (next === skyId) next += 1;
    id.set(k, next);
    next += 1;
  }
  return Uint8Array.from(keys, (k) => id.get(k)!);
}

/**
 * The pack as the shape gate reads it (`readPack` of the gates: beauty/, ids/, depth/, camera.json): the pack itself when it is laid out so,
 * else a view of it written to `dir`, made once per content hash. A pack without depth gets a depth of code 0 on every pixel, which the gate
 * reads as no geometry: no depth edge is drawn, and the geometry's edges are the outlines of the masks, nothing else. Without camera.json
 * each frame gets a near and far that nothing reads.
 */
export async function gateView(pack: ControlPack, dir: string): Promise<string> {
  if (pack.layers.frames === 'beauty' && pack.layers.masks === 'ids' && pack.layers.depth !== null && pack.camera) return pack.dir;
  const root = resolve(dir);
  const manifestFile = join(root, 'manifest.json');
  if (await exists(manifestFile)) {
    const had = (await json(manifestFile)) as { of?: unknown };
    if (had.of === pack.contentHash) return root;
  }
  await mkdir(join(root, 'beauty'), { recursive: true });
  await mkdir(join(root, 'ids'), { recursive: true });
  await mkdir(join(root, 'depth'), { recursive: true });
  const empty = grey8Png(pack.width, pack.height, new Uint8Array(pack.width * pack.height));
  for (const n of pack.written) {
    await copyFile(framePath(pack, 'frames', n), join(root, 'beauty', frameName(n)));
    const mask = decodePng(await readFile(framePath(pack, 'masks', n)));
    if (mask.width !== pack.width || mask.height !== pack.height) throw new PackError(`${pack.dir}: mask ${n} is ${mask.width}x${mask.height}, the pack ${pack.width}x${pack.height}`);
    if (mask.channels === 1 && mask.depth === 8) await copyFile(framePath(pack, 'masks', n), join(root, 'ids', frameName(n)));
    else await writeFile(join(root, 'ids', frameName(n)), grey8Png(pack.width, pack.height, maskIds(mask, pack.skyId)));
    if (pack.layers.depth !== null) await copyFile(framePath(pack, 'depth', n), join(root, 'depth', frameName(n)));
    else await writeFile(join(root, 'depth', frameName(n)), empty);
  }
  if (pack.camera) await copyFile(join(pack.dir, 'camera.json'), join(root, 'camera.json'));
  else await writeFile(join(root, 'camera.json'), `${JSON.stringify({ note: 'no camera in the pack: a near and far nothing reads', frames: pack.written.map((frame) => ({ frame, near: 1, far: 2 })) })}\n`);
  await writeFile(
    manifestFile,
    `${JSON.stringify({ pack: 'gate-view', of: pack.contentHash, reads: pack.reads, frames: { written: pack.written }, size: { width: pack.width, height: pack.height }, encodings: { ids: { legend: [{ id: pack.skyId, name: 'sky' }] } } }, null, 2)}\n`,
  );
  return root;
}
