/**
 * An image model for a keyframe: ONE file, `src/adapters/image/<id>.ts`, whose default export is an `ImageAdapter`, as a video model is one
 * file in `src/adapters/` (adapter.ts). It is handed the pack frame at the keyframe and makes one picture of it:
 *
 *   needsEnv   the environment variables it needs (an API key): read from the environment, a provider's key else from the keys file
 *              (the keys package), and handed to the model in `env`
 *   submit     start a job from the control frame (the frame's picture, mask, depth, normals as files of the pack); gives back the job
 *   poll       ask about the job: still running, failed, or done with the image (PNG bytes, the pack's size)
 *   release    optional: after a job, give back what it held
 *   cancel     optional: stop a job the command stopped waiting for
 *
 * Everything around the model (the key, job.json, the waiting, the deadline) is the video runner's own (`runnerOf` in adapter.ts): an image
 * model is run as a model whose clip is one frame. The image models of this build are in `adapters/image/`; `fake` is the one with no model.
 */
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { runnerOf, type AdapterConfig, type AdapterInfo, type JobOptions, type ModelAdapter, type ModelInfo } from './adapter.ts';
import { framePath, type ControlPack } from './pack.ts';

/** The pack frame a keyframe stands on, as an image model reads it: the pack, the frame's number, and its files. */
export interface ControlFrame {
  readonly pack: ControlPack;
  readonly frame: number;
  readonly files: { readonly picture: string; readonly masks: string; readonly depth: string | null; readonly normals: string | null };
}

export type ImageAnswer =
  | { readonly state: 'running'; readonly progress?: number }
  | { readonly state: 'failed'; readonly error: string }
  | { readonly state: 'done'; readonly image: Uint8Array; readonly notes?: readonly string[] };

export interface ImageAdapter<Job = unknown> {
  readonly id: string;
  readonly needsEnv: readonly string[];
  /** Throws on a setting it cannot take. */
  describe(config: AdapterConfig): ModelInfo;
  submit(control: ControlFrame, opts: JobOptions): Promise<Job>;
  poll(job: Job, opts: JobOptions): Promise<ImageAnswer>;
  release?(job: Job, opts: JobOptions): Promise<string | undefined>;
  cancel?(job: Job, opts: JobOptions): Promise<void>;
}

/** The control frame of a pack's frame `n`. */
export function controlFrameOf(pack: ControlPack, n: number): ControlFrame {
  if (!pack.written.includes(n)) throw new Error(`${pack.dir} has no frame ${n}`);
  return {
    pack,
    frame: n,
    files: {
      picture: framePath(pack, 'frames', n),
      masks: framePath(pack, 'masks', n),
      depth: pack.layers.depth !== null ? framePath(pack, 'depth', n) : null,
      normals: pack.layers.normals !== null ? framePath(pack, 'normals', n) : null,
    },
  };
}

/** An image model run on one frame of a pack. */
export interface ImageRunner {
  readonly id: string;
  describe(): AdapterInfo;
  /** Makes one picture of pack frame `frame`: the PNG bytes, the model as the record names it, the notes. `out` gets job.json. */
  run(pack: ControlPack, frame: number, opts: { readonly out: string; readonly seed: number; readonly fps: number; readonly prompt?: string; readonly progress?: (line: string) => void }): Promise<{ readonly image: Uint8Array; readonly model: string; readonly notes: readonly string[] }>;
}

/** The image model as a model whose clip is the one frame, so the video runner (key, job.json, polling, deadline, cancel) runs it. */
function asClipModel<Job>(image: ImageAdapter<Job>, frame: number): ModelAdapter<Job> {
  return {
    id: image.id,
    needsEnv: image.needsEnv,
    describe: (config) => image.describe(config),
    submit: (pack, opts) => image.submit(controlFrameOf(pack, frame), opts),
    async poll(job, opts) {
      const a = await image.poll(job, opts);
      return a.state === 'done' ? { state: 'done', frames: [a.image], ...(a.notes ? { notes: a.notes } : {}) } : a;
    },
    ...(image.release ? { release: (job: Job, opts: JobOptions) => image.release!(job, opts) } : {}),
    ...(image.cancel ? { cancel: (job: Job, opts: JobOptions) => image.cancel!(job, opts) } : {}),
  };
}

export function imageRunnerOf(image: ImageAdapter, config: AdapterConfig): ImageRunner {
  const info = runnerOf(asClipModel(image, -1), config).describe();
  return {
    id: image.id,
    describe: () => info,
    async run(pack, frame, opts) {
      const r = await runnerOf(asClipModel(image, frame), config).run(pack, opts);
      if (r.frames.length !== 1) throw new Error(`${image.id}: gave back ${r.frames.length} pictures for one keyframe`);
      return { image: r.frames[0]!, model: r.model, notes: r.notes };
    },
  };
}

const ID = /^[a-z0-9][a-z0-9-]{0,31}$/;
const OWN_DIR = fileURLToPath(new URL('./adapters/image/', import.meta.url));
const REGISTRY = new Map<string, { image: ImageAdapter; from: string }>();
let builtIn: Promise<string[]> | null = null;

/** Adds an image model. An id is taken once. */
export function registerImageAdapter(image: ImageAdapter, from = '(registered in code)'): void {
  const m = image as Partial<ImageAdapter> | null;
  if (!m || typeof m !== 'object' || typeof m.id !== 'string' || !ID.test(m.id)) throw new Error(`${from}: an image model's default export has an id, short and lower-case`);
  if (!Array.isArray(m.needsEnv) || !m.needsEnv.every((n) => typeof n === 'string' && /^[A-Z_][A-Z0-9_]*$/.test(n))) throw new Error(`${from}: needsEnv lists the names of environment variables`);
  for (const f of ['describe', 'submit', 'poll'] as const) if (typeof m[f] !== 'function') throw new Error(`${from}: an image model has ${f}()`);
  const had = REGISTRY.get(m.id);
  if (had && had.from === from && from !== '(registered in code)') return;
  if (had) throw new Error(`the image adapter "${m.id}" is registered already (${had.from})`);
  REGISTRY.set(m.id, { image, from });
}

/** Reads every image model file of a folder (`<id>.ts` or `.js`, default export the model of that id). Gives back the ids it read. */
export async function loadImageAdapters(dir: string): Promise<string[]> {
  const ids: string[] = [];
  for (const f of (await readdir(dir)).sort()) {
    const m = /^([a-z0-9][a-z0-9-]{0,31})\.(ts|js)$/.exec(f);
    if (!m) continue;
    const file = join(dir, f);
    const image = ((await import(pathToFileURL(file).href)) as { default?: ImageAdapter }).default;
    if (!image || image.id !== m[1]) throw new Error(`${file}: the default export is the image model "${m[1]}" (got ${image ? `"${String(image.id)}"` : 'none'})`);
    registerImageAdapter(image, file);
    ids.push(m[1]!);
  }
  return ids;
}

const ready = (): Promise<string[]> => (builtIn ??= loadImageAdapters(OWN_DIR));

export async function imageAdapterIds(): Promise<string[]> {
  await ready();
  return [...REGISTRY.keys()].sort();
}

/** The image model of that id, made with that config. An unknown id is an error that names the known ones. */
export async function imageAdapterOf(id: string, config: AdapterConfig = {}): Promise<ImageRunner> {
  await ready();
  const entry = REGISTRY.get(id);
  if (!entry) throw new Error(`no image adapter "${id}": the image adapters are ${(await imageAdapterIds()).join(', ')}`);
  return imageRunnerOf(entry.image, config);
}
