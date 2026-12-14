/**
 * The swappable part of a neural pass: the model. A model is ONE file, `src/adapters/<id>.ts`, whose default export is a `ModelAdapter`:
 *
 *   needsEnv   the environment variables it needs (an API key). A key is read from the environment, else from the keys file the editor's
 *              Keys panel writes (outside the project folder; @masia-media-lab/keys), and is handed to the model in `JobOptions.env`, in this
 *              process only. Without one the model is refused before anything is sent, with the variable's name and where it can go.
 *   submit     start a job from a control pack (`pack.ts`); what it gives back is the job, as JSON (it is written to the run's job.json)
 *   poll       ask about the job: still running, failed, or done with a video (an mp4's bytes) or its frames (PNG bytes, one a frame)
 *   release    optional: after a job, done or failed, give back what it held (the local worker frees the card)
 *   cancel     optional: stop a job the pass stopped waiting for
 *
 * The pass finds the file by its name, so a model is added by adding its file and nothing else. Everything around the model (reading the
 * pack, waiting on the job, the checks, the record) is the pass's own (`pass.ts`); the command picks a model by id: `--adapter <id>`.
 *
 *   comfy-wan   WAN 2.2 Fun Control through a ComfyUI on this machine (adapters/comfy-wan.ts); asks it to free the card after the job
 *   fake        no model and no GPU: the pack's own frames, re-graded with a seeded grain (adapters/fake.ts), for tests and CI
 *   replicate   a hosted LTX-Video: with control, the IC-LoRA that follows a depth (or edge) video; without, the distilled text-to-video
 *   runway      Runway's API: with control, video-to-video of the pack's frames (Aleph 2.0, or Seedance 2.5 Flash in edit mode);
 *               without, image-to-video from frame 0 (Gen-4.5, or Seedance 2.5 Flash)
 *   topaz       a hosted video upscale of a clip already made (not a generator): on, the clip upscaled and set back to the pack's size;
 *               off, the clip as it is. Answers "does post-processing keep the geometry"
 *
 * Every model may be asked for `control: 'off'` (hosted.ts): the same job without the pack's control layers, for the bench (bench.ts).
 */
import { mkdir, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { encodePng, framesOfClip } from '@masia-media-lab/gen';
import { keysFile, missingKeyHelp, resolveKey } from '@masia-media-lab/keys';
import type { ControlPack } from './pack.ts';

/** The command's settings for a model (`--url`, `--model`, `--set key=value`, ...), each model reading the ones it knows. */
export type AdapterConfig = Readonly<Record<string, string | number | boolean | undefined>>;

/** What every call of a model is given. */
export interface JobOptions {
  /** A folder the model may keep its own files in (the control video, what it downloaded). */
  readonly out: string;
  readonly seed: number;
  /** The rate the clip is meant to play at. */
  readonly fps: number;
  readonly prompt?: string;
  /**
   * A segment between two approved keyframes (keyframes.ts): the PNG the clip starts on and the PNG it ends on. Only a model that says
   * `ends: true` takes them; the pass gives none.
   */
  readonly firstFrame?: Uint8Array;
  readonly lastFrame?: Uint8Array;
  readonly config: AdapterConfig;
  /** The variables `needsEnv` names (from the environment or the keys file): nothing else of the environment. */
  readonly env: Readonly<Record<string, string>>;
  /** Aborted at the job's deadline: pass it on to every request. */
  readonly signal: AbortSignal;
  readonly progress: (line: string) => void;
}

/** What `poll` answers. A `done` job gives the clip as an mp4 (`video`) or as its frames (`frames`), one of the two. */
export type JobAnswer =
  | { readonly state: 'running'; readonly progress?: number }
  | { readonly state: 'failed'; readonly error: string }
  | { readonly state: 'done'; readonly video?: Uint8Array; readonly frames?: readonly Uint8Array[]; readonly notes?: readonly string[]; readonly cost?: Cost };

/**
 * What a job cost, as the provider bills it: dollars or the provider's credits, and how the number was come to (the provider's own figure,
 * or its price list times what it measured). A model that runs on this machine bills nothing and leaves it out.
 */
export interface Cost {
  readonly amount: number;
  readonly unit: 'usd' | 'credits';
  readonly basis: string;
}

/** What a model says of itself, for the record and `--list-adapters`. */
export interface ModelInfo {
  /** The model it runs, as the record names it. */
  readonly model: string;
  /** What it needs to run: a GPU worker at an address, a key, or nothing. */
  readonly needs: 'gpu-worker' | 'api-key' | 'nothing';
  /** Whether the same pack and seed give the same bytes. */
  readonly deterministic: boolean;
  readonly what: string;
  /** Whether it starts and ends the clip on a first and a last frame it is given (`JobOptions.firstFrame` / `lastFrame`). */
  readonly ends?: boolean;
  /**
   * How it takes the steps of a steered clip (steer.ts): whether it starts a step on the frame it is given (`JobOptions.firstFrame`, the
   * last frame of the step before) with the control still on, the fewest new frames a step may add, and the number those are a multiple
   * of. Unsaid: the model is not run in steps.
   */
  readonly steps?: StepTerms;
}

/** What a model says of the steps of a steered clip it can take (`ModelInfo.steps`). */
export interface StepTerms {
  readonly start: boolean;
  readonly minNew: number;
  readonly multipleOf: number;
}

/** A model, as its file exports it (default export). `Job` is whatever it needs to ask about the job later, as JSON. */
export interface ModelAdapter<Job = unknown> {
  readonly id: string;
  readonly needsEnv: readonly string[];
  /** Throws on a setting it cannot take, so a bad one is refused before the run. */
  describe(config: AdapterConfig): ModelInfo;
  submit(controlPack: ControlPack, opts: JobOptions): Promise<Job>;
  poll(job: Job, opts: JobOptions): Promise<JobAnswer>;
  release?(job: Job, opts: JobOptions): Promise<string | undefined>;
  cancel?(job: Job, opts: JobOptions): Promise<void>;
}

export interface AdapterInfo extends ModelInfo {
  readonly id: string;
  /** The names of the variables it reads (never their values). */
  readonly needsEnv: readonly string[];
}

export interface RunOptions {
  /** The model's folder (the pass gives it `<out>/adapter`); job.json is written there. */
  readonly out: string;
  readonly seed: number;
  readonly fps: number;
  readonly prompt?: string;
  /** The first and the last frame of a segment between approved keyframes, for a model that takes them (`ends`). */
  readonly firstFrame?: Uint8Array;
  readonly lastFrame?: Uint8Array;
  readonly progress?: (line: string) => void;
}

export interface RunResult {
  readonly model: string;
  /** PNG bytes, one per frame of the clip, in its order. */
  readonly frames: readonly Uint8Array[];
  readonly wallTimeS: number;
  /** What goes on the record about the run (the job, whether the card was freed). */
  readonly notes: readonly string[];
  /** What the job cost, when the model bills (`Cost`); null for one that runs here. */
  readonly cost: Cost | null;
}

/** A model made with its settings: what the pass runs. */
export interface NeuralAdapter {
  readonly id: string;
  describe(): AdapterInfo;
  run(controlPack: ControlPack, opts: RunOptions): Promise<RunResult>;
}

/** A model that needs a key neither the environment nor the keys file has. Nothing was sent. */
export class NoKeyError extends Error {
  readonly missing: readonly string[];
  constructor(id: string, missing: readonly string[], file: string = keysFile()) {
    super(`${id}: no key: ${missingKeyHelp(missing, file)}`);
    this.name = 'NoKeyError';
    this.missing = missing;
  }
}

const ID = /^[a-z0-9][a-z0-9-]{0,31}$/;
const OWN_DIR = fileURLToPath(new URL('./adapters/', import.meta.url));
const REGISTRY = new Map<string, { model: ModelAdapter; from: string }>();
let builtIn: Promise<string[]> | null = null;

/** Adds a model. An id is taken once: the same id again, from another file or none, is an error, not a replacement. */
export function registerAdapter(model: ModelAdapter, from = '(registered in code)'): void {
  const m = model as Partial<ModelAdapter> | null;
  if (!m || typeof m !== 'object' || typeof m.id !== 'string' || !ID.test(m.id)) throw new Error(`${from}: a model's default export has an id, short and lower-case`);
  if (!Array.isArray(m.needsEnv) || !m.needsEnv.every((n) => typeof n === 'string' && /^[A-Z_][A-Z0-9_]*$/.test(n))) throw new Error(`${from}: needsEnv lists the names of environment variables`);
  for (const f of ['describe', 'submit', 'poll'] as const) if (typeof m[f] !== 'function') throw new Error(`${from}: a model has ${f}()`);
  const had = REGISTRY.get(m.id);
  if (had && had.from === from && from !== '(registered in code)') return;
  if (had) throw new Error(`the adapter "${m.id}" is registered already (${had.from})`);
  REGISTRY.set(m.id, { model, from });
}

/** Reads every model file of a folder: `<id>.ts` (or `.js`) whose default export is the model of that id. Gives back the ids it read. */
export async function loadAdapters(dir: string): Promise<string[]> {
  const ids: string[] = [];
  for (const f of (await readdir(dir)).sort()) {
    const m = /^([a-z0-9][a-z0-9-]{0,31})\.(ts|js)$/.exec(f);
    if (!m) continue;
    const file = join(dir, f);
    const model = ((await import(pathToFileURL(file).href)) as { default?: ModelAdapter }).default;
    if (!model || model.id !== m[1]) throw new Error(`${file}: the default export is the model "${m[1]}" (got ${model ? `"${String(model.id)}"` : 'none'})`);
    registerAdapter(model, file);
    ids.push(m[1]!);
  }
  return ids;
}

const ready = (): Promise<string[]> => (builtIn ??= loadAdapters(OWN_DIR));

export async function adapterIds(): Promise<string[]> {
  await ready();
  return [...REGISTRY.keys()].sort();
}

/** The model of that id, made with that config (checked here, before any run). An unknown id is an error that names the known ones. */
export async function adapterOf(id: string, config: AdapterConfig = {}): Promise<NeuralAdapter> {
  await ready();
  const entry = REGISTRY.get(id);
  if (!entry) throw new Error(`no adapter "${id}": the adapters are ${(await adapterIds()).join(', ')}`);
  return runnerOf(entry.model, config);
}

const positive = (v: unknown, name: string, fallback: number): number => {
  const n = v === undefined ? fallback : Number(v);
  if (!(n > 0) || !Number.isFinite(n)) throw new Error(`${name} is a number over 0, got ${String(v)}`);
  return n;
};
const pause = (ms: number, signal: AbortSignal): Promise<void> => new Promise((resolve) => {
  const t = setTimeout(resolve, ms);
  signal.addEventListener('abort', () => { clearTimeout(t); resolve(); }, { once: true });
});
/** How many poll errors in a row that say they may be retried (`retryable: true`, as gen's `ProviderError` does) are waited out. */
const POLL_RETRIES = 5;

/** The clip a model gave back as an mp4 (or gen's fake clip), as PNG frames the size of the pack. */
async function framesOfVideo(id: string, video: Uint8Array, pack: ControlPack): Promise<Uint8Array[]> {
  const frames = await framesOfClip(video, { width: pack.width });
  const off = frames.find((f) => f.width !== pack.width || f.height !== pack.height);
  if (off) throw new Error(`${id}: the clip is ${off.width}x${off.height} at the pack's width, the pack is ${pack.width}x${pack.height}: another aspect ratio`);
  return frames.map((f) => encodePng(f));
}

/**
 * The run of a model: the key checked, the job submitted and written to job.json, asked about every `pollMs` (3000) until it is done,
 * fails, or `timeoutMin` (45) has gone by; then released. A job the pass stops waiting for is cancelled when the model can.
 */
export function runnerOf(model: ModelAdapter, config: AdapterConfig): NeuralAdapter {
  const about = model.describe(config);
  const pollMs = positive(config['pollMs'], 'pollMs', 3000);
  const timeoutMin = positive(config['timeoutMin'], 'timeoutMin', 45);
  return {
    id: model.id,
    describe: () => ({ id: model.id, needsEnv: [...model.needsEnv], ...about }),
    async run(pack, opts): Promise<RunResult> {
      const t = Date.now();
      const found = await Promise.all(model.needsEnv.map(async (n) => [n, (await resolveKey(n, process.env))?.value] as const));
      const missing = found.filter(([, v]) => v === undefined).map(([n]) => n);
      if (missing.length > 0) throw new NoKeyError(model.id, missing);
      const env = Object.fromEntries(found) as Record<string, string>;
      const signal = AbortSignal.timeout(timeoutMin * 60_000);
      const say = opts.progress ?? (() => undefined);
      const ends = { ...(opts.firstFrame !== undefined ? { firstFrame: opts.firstFrame } : {}), ...(opts.lastFrame !== undefined ? { lastFrame: opts.lastFrame } : {}) };
      const job: JobOptions = { out: opts.out, seed: opts.seed, fps: opts.fps, ...(opts.prompt !== undefined ? { prompt: opts.prompt } : {}), ...ends, config, env, signal, progress: say };
      await mkdir(opts.out, { recursive: true });
      const handle = await model.submit(pack, job);
      await writeFile(join(opts.out, 'job.json'), `${JSON.stringify({ adapter: model.id, submittedAt: new Date(t).toISOString(), job: handle }, null, 2)}\n`);
      const notes: string[] = [];
      let finished = false;
      try {
        for (let misses = 0; ; ) {
          let answer: JobAnswer;
          try {
            answer = await model.poll(handle, job);
            misses = 0;
          } catch (err) {
            if (signal.aborted || (err as { retryable?: unknown }).retryable !== true || ++misses > POLL_RETRIES) throw err;
            say(`${model.id}: asking again (${(err as Error).message})`);
            answer = { state: 'running' };
          }
          if (answer.state === 'failed') {
            finished = true;
            throw new Error(`${model.id}: the job failed: ${answer.error}`);
          }
          if (answer.state === 'done') {
            finished = true;
            if ((answer.video === undefined) === (answer.frames === undefined)) throw new Error(`${model.id}: a done job gives a video or its frames, one of the two`);
            const frames = answer.frames ?? (await framesOfVideo(model.id, answer.video!, pack));
            notes.push(...(answer.notes ?? []));
            return { model: about.model, frames, wallTimeS: Math.round((Date.now() - t) / 100) / 10, notes, cost: answer.cost ?? null };
          }
          if (signal.aborted) throw new Error(`${model.id}: no answer after ${timeoutMin} min; the job is in ${join(opts.out, 'job.json')}`);
          await pause(pollMs, signal);
        }
      } finally {
        if (!finished && model.cancel) await model.cancel(handle, { ...job, signal: AbortSignal.timeout(30_000) }).catch(() => undefined);
        if (model.release) {
          const said = await model.release(handle, { ...job, signal: AbortSignal.timeout(30_000) }).catch((err: unknown) => `could not release the job (${err instanceof Error ? err.message : String(err)})`);
          if (said) {
            notes.push(said);
            say(said);
          }
        }
      }
    },
  };
}
