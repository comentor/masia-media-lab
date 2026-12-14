/**
 * One render: a flight path through the Blender container to PNG frames, to an mp4 when the output ends in .mp4, or to a control pack
 * with `pack` (the city's pack format: beauty, depth, normals, ids, camera.json and manifest.json; see src/pack.ts).
 */
import { existsSync } from 'node:fs';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { FlightFramesSchema, FlightKeysSchema, RECORD_FPS, parseFlightFrames, sampleFlightKeys, type FlightFrames } from '@masia-media-lab/spec';
import { fetchAsset, readManifest, repoRoot, sha256File } from './assets.ts';
import { dockerRunArgs, dockerStatus, ensureImage, hostUser, imageTag, run, SCENE_DIR, type Mount } from './docker.ts';
import { packLens, packSceneSchema, writePack, type PackWritten } from './pack.ts';

export const SCENES = { island: { script: 'island.py', world: 'island-world', defaultPath: 'island/flights/film.json' } } as const;
export type SceneId = keyof typeof SCENES;

export interface RenderOptions {
  scene: SceneId;
  path: string;
  out: string;
  /** A world model file instead of the scene's asset (the container test uses a small synthetic one). */
  world?: string;
  from?: number;
  to?: number;
  only?: number[];
  size: { w: number; h: number };
  samples: number;
  gpu: boolean;
  cpus: number;
  memory: string;
  threads?: number;
  /** Write a control pack into `out` instead of plain frames. */
  pack?: boolean;
  log?: (line: string) => void;
}

export interface RenderResult {
  image: string;
  imageId: string;
  frames: { i: number; s: number; file: string }[];
  setupS: number;
  blender: string;
  mp4?: string;
  pack?: PackWritten;
}

export class RenderSetupError extends Error {}

/**
 * A path file's frames: frames as they are, or keys (what the explorer's "Save to scene" keeps, or a hand-written path) sampled
 * at RECORD_FPS. Keys must name their lens on a key (`fovDeg`); their `shiftY` goes to every frame.
 */
export function framesOfPathJson(json: unknown): { path: FlightFrames; sampled: boolean } {
  if (FlightFramesSchema.safeParse(json).success) return { path: parseFlightFrames(json), sampled: false };
  const keys = FlightKeysSchema.safeParse(json);
  if (!keys.success) {
    try {
      parseFlightFrames(json);
    } catch (e) {
      throw new RenderSetupError(`${(e as Error).message} (nor flight keys: ${keys.error.issues[0]?.message ?? 'not keys'})`);
    }
  }
  const doc = keys.data!;
  const lens = doc.keys.find((k) => k.fovDeg !== undefined)?.fovDeg;
  if (lens === undefined) throw new RenderSetupError('flight keys must name their lens: give the first key a fovDeg');
  return { path: sampleFlightKeys(doc, RECORD_FPS, lens), sampled: true };
}

/** The frame indices a render covers (all of them, a range or a list), checked against the path. */
export function frameSelection(path: FlightFrames, o: Pick<RenderOptions, 'from' | 'to' | 'only'>): number[] {
  const n = path.frames.length;
  let idx: number[];
  if (o.only && o.only.length) {
    if (o.from !== undefined || o.to !== undefined) throw new RenderSetupError('--only and --from / --to do not go together');
    idx = [...new Set(o.only)].sort((a, b) => a - b);
  } else {
    const first = o.from ?? 0;
    const last = o.to ?? n - 1;
    if (last < first) throw new RenderSetupError(`--to ${last} is before --from ${first}`);
    idx = Array.from({ length: last - first + 1 }, (_, k) => first + k);
  }
  const bad = idx.filter((i) => !Number.isInteger(i) || i < 0 || i >= n);
  if (bad.length) throw new RenderSetupError(`frames ${bad.slice(0, 5).join(', ')} are outside the path (0..${n - 1})`);
  return idx;
}

export async function render(o: RenderOptions): Promise<RenderResult> {
  const log = o.log ?? console.log;
  const scene = SCENES[o.scene];
  if (!scene) throw new RenderSetupError(`unknown scene ${String(o.scene)}; known: ${Object.keys(SCENES).join(', ')}`);
  const pathFile = resolve(o.path);
  const { path, sampled } = framesOfPathJson(JSON.parse(await readFile(pathFile, 'utf8')));
  if (path.scene !== o.scene) throw new RenderSetupError(`${pathFile} is a path of the scene "${path.scene}", not "${o.scene}"`);
  const idx = frameSelection(path, o);
  const mp4 = /\.mp4$/i.test(o.out);
  if (mp4 && idx.some((v, k) => k > 0 && v !== idx[k - 1]! + 1)) throw new RenderSetupError('an mp4 needs a contiguous range of frames: use --from / --to, not --only');
  if (mp4 && o.pack) throw new RenderSetupError('--pack writes a folder, not an mp4');
  const sceneFile = join(SCENE_DIR, `${o.scene}.json`);
  const sceneCfg = o.pack ? packSceneSchema.parse(JSON.parse(await readFile(sceneFile, 'utf8'))) : null;
  if (o.pack) {
    try {
      packLens(path, idx);
    } catch (e) {
      throw new RenderSetupError((e as Error).message);
    }
  }

  const docker = dockerStatus();
  if (!docker.ok) throw new RenderSetupError(docker.reason);

  let world = o.world ? resolve(o.world) : undefined;
  let worldAsset: { file: string; sha256: string } | undefined;
  if (!world) {
    const asset = (await readManifest()).find((a) => a.id === scene.world);
    if (!asset) throw new RenderSetupError(`blender/assets.json has no ${scene.world}`);
    world = await fetchAsset(asset, { log: (l) => log(`asset   ${l}`) });
    worldAsset = { file: asset.url, sha256: asset.sha256 };
  }
  if (!existsSync(world)) throw new RenderSetupError(`the world model ${world} is not there`);

  const image = imageTag();
  const imageId = await ensureImage(image, log);
  const outDir = mp4 ? `${resolve(o.out)}.frames` : resolve(o.out);
  await mkdir(outDir, { recursive: true });
  if (o.pack) await rm(join(outDir, '.raw'), { recursive: true, force: true });
  // keys go into the container as the frames they sample to: the scene script reads frames
  const framesFile = sampled ? join(outDir, '.flight-frames.json') : pathFile;
  if (sampled) await writeFile(framesFile, JSON.stringify(path));
  const mounts: Mount[] = [
    { src: SCENE_DIR, dst: '/scene', readonly: true },
    { src: world, dst: '/world/world.glb', readonly: true },
    { src: framesFile, dst: '/path/flight.json', readonly: true },
    { src: outDir, dst: '/out' },
  ];
  const threads = o.threads ?? Math.max(1, Math.round(o.cpus));
  const sel = o.only && o.only.length ? ['--only', idx.join(',')] : ['--from', String(idx[0]), '--to', String(idx[idx.length - 1])];
  const args = [
    'blender', '-b', '--factory-startup', '--python-exit-code', '1', '--python', `/scene/${scene.script}`, '--',
    '--path', '/path/flight.json', '--world', '/world/world.glb', '--out', '/out', ...sel,
    '--size', `${o.size.w}x${o.size.h}`, '--samples', String(o.samples),
    '--device', o.gpu ? 'OPTIX' : 'CPU', '--threads', String(threads), ...(o.pack ? ['--pack'] : []),
  ];
  const frames: RenderResult['frames'] = [];
  let setupS = 0;
  let blender = '';
  let classified: Record<string, number> = {};
  log(`render  ${idx.length} frame(s) of ${basename(pathFile)} at ${o.size.w}x${o.size.h}, ${o.samples} samples, ${o.gpu ? 'GPU (OptiX)' : `CPU x${threads}`} -> ${outDir}`);
  await run('docker', dockerRunArgs({ image, mounts, cpus: o.cpus, memory: o.memory, gpu: o.gpu, user: hostUser(), args }), (line) => {
    const m = /^MML_(FRAME|SETUP) (\{.*\})$/.exec(line);
    if (!m) return;
    const v = JSON.parse(m[2]!) as { i?: number; s: number; blender?: string; classified?: Record<string, number> };
    if (m[1] === 'SETUP') {
      setupS = v.s;
      blender = v.blender ?? '';
      classified = v.classified ?? {};
      log(`setup   ${v.s} s (Blender ${blender})`);
    } else {
      const name = o.pack ? join('beauty', `f${String(v.i).padStart(4, '0')}.png`) : `frame_${String(v.i).padStart(4, '0')}.png`;
      frames.push({ i: v.i!, s: v.s, file: join(outDir, name) });
      log(`frame   ${v.i}: ${v.s} s (${frames.length}/${idx.length})`);
    }
  });
  if (frames.length !== idx.length) throw new Error(`Blender reported ${frames.length} of ${idx.length} frames`);

  const result: RenderResult = { image, imageId, frames, setupS, blender };
  if (o.pack && sceneCfg) {
    const label = (file: string): string => {
      const rel = relative(repoRoot(), file);
      return rel.startsWith('..') || resolve(rel) === rel ? basename(file) : rel.split(sep).join('/');
    };
    result.pack = await writePack({
      outDir, path, written: idx, width: o.size.w, height: o.size.h, scene: sceneCfg, classified, blender,
      samples: o.samples, device: o.gpu ? 'OPTIX' : 'CPU',
      sources: {
        world: worldAsset ?? { file: label(world), sha256: await sha256File(world) },
        flight: { file: label(pathFile), sha256: await sha256File(pathFile) },
        scene: { file: label(sceneFile), sha256: await sha256File(sceneFile) },
      },
    });
    log(`pack    ${result.pack.files.length} files, content hash ${result.pack.contentHash.slice(0, 16)} -> ${outDir}`);
  }
  if (mp4) {
    const target = resolve(o.out);
    await run('docker', dockerRunArgs({
      image, mounts: [{ src: outDir, dst: '/out' }], user: hostUser(), cpus: o.cpus, memory: o.memory,
      args: ['ffmpeg', '-y', '-loglevel', 'error', '-framerate', String(path.fps), '-start_number', String(idx[0]), '-i', '/out/frame_%04d.png',
        '-frames:v', String(idx.length), '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '18', '-movflags', '+faststart', '/out/render.mp4'],
    }));
    await mkdir(dirname(target), { recursive: true });
    await rename(join(outDir, 'render.mp4'), target);
    result.mp4 = target;
    log(`mp4     ${target}`);
  }
  return result;
}

export function defaultPathFor(scene: SceneId): string {
  return join(repoRoot(), SCENES[scene].defaultPath);
}
