/**
 * The local path, and the first model on the one-file interface (adapter.ts): WAN 2.2 Fun Control through a ComfyUI on this machine
 * (127.0.0.1:8188 unless told otherwise), the same graph and request `neural:run` uses (workflow.ts), sent through gen's local provider.
 * It needs no key (`needsEnv` is empty). What it gives the model is made from the pack, whichever engine drew it: the control video from
 * the depth (`controlFrame`, the default control of the chapter) or, for a pack without depth, from the outlines of its masks drawn white
 * on black; the reference image is the pack's first frame. After the job, done or failed (`release`), it asks the worker to free the card
 * (`POST /free`, unload the models and free the memory), so a run leaves the GPU as it found it.
 *
 * A step of a steered clip (steer.ts) is given the frame it goes on from (`firstFrame`): the 14B with its control video on starts on it
 * (`withStartFrame`: the picture is the reference and the start frame both); the 5B, or the 14B without control, refuses it. A step adds
 * 4k new frames (the graph takes 4k + 1 with the frame it starts on).
 *
 * `control: off` is the other side of a control bench (`bench.ts`): the same graph and request with the control video left out
 * (`withoutControl`), so the model has the reference frame and the prompt only. `lightning: true` (14B only) is the 4-step LoRAs of
 * `neural:run --lightning`, at their 4 steps and cfg 1 unless `steps` says otherwise.
 */
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { decodePng } from '@masia-media-lab/gates';
import { createLocalGpuProvider, sha256, type JobHandle, type Provider, type ProviderJob } from '@masia-media-lab/gen';
import type { AdapterConfig, ModelAdapter } from '../adapter.ts';
import { controlFrame, edgeFrame, encodeControlVideo } from '../control.ts';
import { framePath, maskIds, PackError, type ControlPack } from '../pack.ts';
import { controlOf, type ControlSwitch } from '../hosted.ts';
import { isModel, LIGHTNING_FILES, LIGHTNING_SAMPLING, loadWorkflow, NEGATIVE_PROMPT, PROFILES, PROMPT, restyleRequest, type ModelName, type RestyleSpec } from '../workflow.ts';

export const COMFY_URL = 'http://127.0.0.1:8188';

/** The body of `POST /free`: unload every model and free the memory the worker holds. */
export const FREE_BODY = { unload_models: true, free_memory: true } as const;

/**
 * Asks the worker to free the card. Never throws: a worker that does not answer, or answers with an error, is said in the sentence it gives
 * back, which goes on the run's record. A run is not failed for it.
 */
export async function freeWorker(url: string, timeoutMs = 15_000): Promise<string> {
  try {
    const res = await fetch(new URL('/free', url), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(FREE_BODY), signal: AbortSignal.timeout(timeoutMs) });
    await res.arrayBuffer().catch(() => undefined);
    return res.ok ? `asked the worker to free the card: it answered ${res.status}` : `asked the worker to free the card: it answered ${res.status}, so the card may still hold the models`;
  } catch (err) {
    return `could not ask the worker to free the card (${err instanceof Error ? err.message : String(err)})`;
  }
}

/** The outlines of a mask (`maskIds`, one id a pixel): 1 where a pixel's right or lower neighbour has another id. What a pack without depth gives the model. */
export function maskOutline(ids: Uint8Array, width: number, height: number): Uint8Array {
  const out = new Uint8Array(width * height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const p = y * width + x;
      if (x + 1 < width && ids[p] !== ids[p + 1]) out[p] = out[p + 1] = 1;
      if (y + 1 < height && ids[p] !== ids[p + width]) out[p] = out[p + width] = 1;
    }
  }
  return out;
}

/** The control frames of a pack, one per frame, 8-bit grey: from the depth when it has one, else from the outlines of the masks. */
export async function controlFramesOfPack(pack: ControlPack): Promise<Uint8Array[]> {
  const range = new Map<number, { near: number; far: number }>();
  if (pack.layers.depth !== null) {
    const cam = JSON.parse(await readFile(join(pack.dir, 'camera.json'), 'utf8')) as { frames: Array<{ frame: number; near: number; far: number }> };
    for (const f of cam.frames) range.set(f.frame, { near: f.near, far: f.far });
  }
  const out: Uint8Array[] = [];
  for (const n of pack.written) {
    if (pack.layers.depth !== null) {
      const d = decodePng(await readFile(framePath(pack, 'depth', n)));
      if (d.channels !== 1 || d.depth !== 16) throw new PackError(`${pack.dir}: depth ${n} is not a 16-bit grey PNG`);
      const r = range.get(n)!;
      out.push(controlFrame(d.samples, r.near, r.far));
    } else {
      const m = decodePng(await readFile(framePath(pack, 'masks', n)));
      out.push(edgeFrame(maskOutline(maskIds(m, pack.skyId), m.width, m.height)));
    }
  }
  return out;
}

export interface ComfyWanConfig {
  readonly url: string;
  readonly model: ModelName;
  readonly steps: number;
  /** Ask the worker to free the card after the run (default yes). */
  readonly free: boolean;
  /** The control video given (on, the default) or left out (off). */
  readonly control: ControlSwitch;
  /** 14B only: the 4-step lightx2v LoRAs on both models. */
  readonly lightning: boolean;
}

export function comfyWanConfigOf(config: AdapterConfig): ComfyWanConfig {
  const model = String(config['model'] ?? '5b');
  if (!isModel(model)) throw new Error(`comfy-wan: the model is 5b or 14b, got "${model}"`);
  const lightning = config['lightning'] === true || config['lightning'] === 'true';
  if (lightning && model !== '14b') throw new Error('comfy-wan: lightning is the 4-step LoRAs of the 14B pair: it goes with model 14b');
  const steps = Number(config['steps'] ?? (lightning ? LIGHTNING_SAMPLING.steps : PROFILES[model].sampling.steps));
  if (!Number.isInteger(steps) || steps < 1 || steps > 100) throw new Error(`comfy-wan: steps is a whole number, 1 to 100, got ${String(config['steps'])}`);
  const url = String(config['url'] ?? COMFY_URL);
  try {
    new URL(url);
  } catch {
    throw new Error(`comfy-wan: "${url}" is not an address`);
  }
  return { url, model, steps, free: config['free'] !== false && config['free'] !== 'false', control: controlOf('comfy-wan', config), lightning };
}

/** What the pass keeps of a job on the worker (job.json): enough to ask about it again. */
export interface ComfyWanJob {
  readonly handle: JobHandle;
  readonly url: string;
  readonly model: string;
  readonly steps: number;
  readonly frames: number;
  readonly control: 'depth' | 'mask outlines' | 'none';
  /** Whether the clip was started on a frame it was given (a step of a steered clip). */
  readonly start?: boolean;
}

const workerAt = (url: string): Provider => createLocalGpuProvider({ live: true, dialect: 'comfy', url });

const comfyWan: ModelAdapter<ComfyWanJob> = {
  id: 'comfy-wan',
  needsEnv: [],
  describe(config) {
    const c = comfyWanConfigOf(config);
    return {
      model: PROFILES[c.model].id + (c.lightning ? '+lightx2v-4steps' : '') + (c.control === 'off' ? '+no-control' : ''),
      needs: 'gpu-worker',
      deterministic: false,
      steps: { start: c.model === '14b' && c.control === 'on', minNew: 4, multipleOf: 4 },
      what: `WAN 2.2 Fun Control ${c.model.toUpperCase()} through the ComfyUI at ${c.url}, ${c.steps} steps${c.lightning ? ' with the 4-step LoRAs' : ''}; ${c.control === 'off' ? 'no control video (the reference frame and the prompt only)' : "the control video from the pack's depth, or from its masks' outlines"}; ${c.free ? 'frees the card after the run' : 'leaves the models loaded'}`,
    };
  },
  async submit(pack, opts) {
    const c = comfyWanConfigOf(opts.config);
    const profile = PROFILES[c.model];
    const n = pack.written.length;
    if ((n - 1) % 4 !== 0) throw new Error(`comfy-wan: the graph takes 4k + 1 frames (1, 5, 9, ... 81), the pack has ${n}`);
    let control: Uint8Array | null = null;
    if (c.control === 'on') {
      const controlFile = join(opts.out, 'control.mp4');
      await encodeControlVideo(await controlFramesOfPack(pack), pack.width, pack.height, opts.fps, controlFile);
      control = new Uint8Array(await readFile(controlFile));
    }
    if (opts.firstFrame !== undefined) {
      if (c.model !== '14b' || c.control !== 'on') throw new Error('comfy-wan: a clip started on a given frame is the 14B with its control video on (model 14b, control on)');
      const f = decodePng(opts.firstFrame);
      if (f.width !== pack.width || f.height !== pack.height) throw new Error(`comfy-wan: the start frame is ${f.width}x${f.height}, the pack ${pack.width}x${pack.height}`);
    }
    const ref = opts.firstFrame ?? new Uint8Array(await readFile(framePath(pack, 'frames', pack.written[0]!)));
    const spec: RestyleSpec = {
      seed: opts.seed, width: pack.width, height: pack.height, frames: n, fps: opts.fps,
      steps: c.steps, cfg: c.lightning ? LIGHTNING_SAMPLING.cfg : profile.sampling.cfg, shift: profile.sampling.shift, sampler: profile.sampling.sampler, scheduler: profile.sampling.scheduler,
      prompt: opts.prompt ?? PROMPT, negative: NEGATIVE_PROMPT, model: c.model,
      models: c.lightning ? { ...profile.files, loraHigh: LIGHTNING_FILES.high, loraLow: LIGHTNING_FILES.low } : profile.files,
      ...(c.lightning ? { lightning: true } : {}),
      ...(control === null ? { noControl: true } : {}),
      ...(opts.firstFrame !== undefined ? { startFrame: true } : {}),
    };
    const bytes = new Map<string, Uint8Array>([[sha256(ref), ref]]);
    if (control) bytes.set(sha256(control), control);
    const req = restyleRequest(spec, await loadWorkflow(c.model), { name: 'ref.png', sha256: sha256(ref), bytes: ref.length }, control ? { name: 'control.mp4', sha256: sha256(control), bytes: control.length } : null);
    const job: ProviderJob = {
      id: req.id, kind: req.kind, model: req.model, params: req.params ?? {}, seed: req.seed ?? null,
      files: Object.fromEntries(Object.entries(req.inputs ?? {}).map(([k, a]) => [k, { sha256: a.sha256, data: bytes.get(a.sha256)!, name: a.name }])),
      ...(req.prompt !== undefined ? { prompt: req.prompt } : {}),
    };
    opts.progress(`submitting ${n} frames to ${c.url}, ${c.steps} steps, seed ${opts.seed}${control ? '' : ', no control video'}${opts.firstFrame !== undefined ? ', started on the frame given' : ''}`);
    const handle = await workerAt(c.url).submit(job, { signal: opts.signal });
    return { handle, url: c.url, model: profile.id, steps: c.steps, frames: n, control: control === null ? 'none' : pack.layers.depth !== null ? 'depth' : 'mask outlines', ...(opts.firstFrame !== undefined ? { start: true } : {}) };
  },
  async poll(job, opts) {
    const worker = workerAt(job.url);
    const s = await worker.poll(job.handle, { signal: opts.signal });
    if (s.state === 'failed' || s.state === 'canceled') return { state: 'failed', error: s.error ?? s.state };
    if (s.state !== 'succeeded') return { state: 'running', ...(s.progress !== undefined ? { progress: s.progress } : {}) };
    const got = await worker.fetch(job.handle, s, { signal: opts.signal });
    if (got.length !== job.frames) return { state: 'failed', error: `the worker gave back ${got.length} frames, ${job.frames} were asked for` };
    await writeFile(join(opts.out, 'adapter.json'), `${JSON.stringify({ adapter: 'comfy-wan', url: job.url, model: job.model, steps: job.steps, frames: job.frames }, null, 2)}\n`);
    const reference = job.start === true ? 'started on the frame it was given (the reference too)' : job.control === 'none' ? 'reference: the pack\'s first frame' : 'reference: its first frame';
    return { state: 'done', frames: got.map((o) => o.data), notes: [job.control === 'none' ? `no control video; ${reference}` : `control from the pack's ${job.control}; ${reference}`] };
  },
  /** Leaving the wait does not stop the worker: interrupt what runs and clear what waits. */
  cancel: (job, opts) => workerAt(job.url).cancel!(job.handle, { signal: opts.signal }),
  release: async (job, opts) => (comfyWanConfigOf(opts.config).free ? freeWorker(job.url) : undefined),
};

export default comfyWan;
