/**
 * The local path: WAN 2.2 Fun Control through a ComfyUI on this machine (127.0.0.1:8188 unless told otherwise), the same graph, request and
 * job runner `neural:run` uses (workflow.ts, gen's local provider). What it gives the model is made from the pack, whichever engine drew it:
 * the control video from the depth (`controlFrame`, the default control of the chapter) or, for a pack without depth, from the outlines of
 * its masks drawn white on black; the reference image is the pack's first frame. After the run, done or failed, it asks the worker to free
 * the card (`POST /free`, unload the models and free the memory), so a run leaves the GPU as it found it.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { decodePng } from '@masia-media-lab/gates';
import { createLocalGpuProvider, Runner, sha256, type Stage } from '@masia-media-lab/gen';
import type { AdapterConfig, NeuralAdapter, RunResult } from '../adapter.ts';
import { controlFrame, edgeFrame, encodeControlVideo } from '../control.ts';
import { framePath, maskIds, PackError, type ControlPack } from '../pack.ts';
import { isModel, loadWorkflow, NEGATIVE_PROMPT, PROFILES, PROMPT, restyleGraph, restyleRequest, type ModelName, type RestyleSpec } from '../workflow.ts';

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
  readonly timeoutMin: number;
  /** How often the job is polled, ms (3000; a test against a worker in the same process polls faster). */
  readonly pollMs: number;
  /** Ask the worker to free the card after the run (default yes). */
  readonly free: boolean;
}

export function comfyWanConfigOf(config: AdapterConfig): ComfyWanConfig {
  const model = String(config['model'] ?? '5b');
  if (!isModel(model)) throw new Error(`comfy-wan: the model is 5b or 14b, got "${model}"`);
  const steps = Number(config['steps'] ?? PROFILES[model].sampling.steps);
  if (!Number.isInteger(steps) || steps < 1 || steps > 100) throw new Error(`comfy-wan: steps is a whole number, 1 to 100, got ${String(config['steps'])}`);
  const timeoutMin = Number(config['timeoutMin'] ?? 45);
  if (!(timeoutMin > 0)) throw new Error('comfy-wan: timeoutMin is a number of minutes over 0');
  const pollMs = Number(config['pollMs'] ?? 3000);
  if (!(pollMs >= 1)) throw new Error('comfy-wan: pollMs is a number of milliseconds, 1 or more');
  const url = String(config['url'] ?? COMFY_URL);
  try {
    new URL(url);
  } catch {
    throw new Error(`comfy-wan: "${url}" is not an address`);
  }
  return { url, model, steps, timeoutMin, pollMs, free: config['free'] !== false && config['free'] !== 'false' };
}

export function comfyWanAdapter(config: AdapterConfig = {}): NeuralAdapter {
  const c = comfyWanConfigOf(config);
  const profile = PROFILES[c.model];
  return {
    id: 'comfy-wan',
    describe: () => ({
      id: 'comfy-wan',
      model: profile.id,
      needs: 'gpu-worker',
      deterministic: false,
      what: `WAN 2.2 Fun Control ${c.model.toUpperCase()} through the ComfyUI at ${c.url}, ${c.steps} steps; the control video from the pack's depth, or from its masks' outlines; ${c.free ? 'frees the card after the run' : 'leaves the models loaded'}`,
    }),
    async run(pack, opts): Promise<RunResult> {
      const t = Date.now();
      const say = opts.progress ?? (() => undefined);
      const n = pack.written.length;
      if ((n - 1) % 4 !== 0) throw new Error(`comfy-wan: the graph takes 4k + 1 frames (1, 5, 9, ... 81), the pack has ${n}`);
      await mkdir(opts.out, { recursive: true });
      const controlFile = join(opts.out, 'control.mp4');
      await encodeControlVideo(await controlFramesOfPack(pack), pack.width, pack.height, opts.fps, controlFile);
      const refFile = framePath(pack, 'frames', pack.written[0]!);
      const spec: RestyleSpec = {
        seed: opts.seed, width: pack.width, height: pack.height, frames: n, fps: opts.fps,
        steps: c.steps, cfg: profile.sampling.cfg, shift: profile.sampling.shift, sampler: profile.sampling.sampler, scheduler: profile.sampling.scheduler,
        prompt: opts.prompt ?? PROMPT, negative: NEGATIVE_PROMPT, models: profile.files, model: c.model,
      };
      const notes: string[] = [`control from the pack's ${pack.layers.depth !== null ? 'depth' : 'mask outlines'}; reference: its first frame`];
      try {
        const runner = await Runner.open({
          dir: join(opts.out, 'gen'),
          providers: { 'local-gpu': createLocalGpuProvider({ live: true, dialect: 'comfy', url: c.url }) },
          capUsd: 0, // the card is ours: a job with a price is refused, not paid
          about: `neural pass: ${pack.engine} pack through ${profile.id}`,
          pollIntervalMs: c.pollMs,
          jobTimeoutMs: c.timeoutMin * 60_000,
          requestTimeoutMs: 15 * 60_000,
        });
        const workflow = await loadWorkflow(c.model);
        const control = new Uint8Array(await readFile(controlFile));
        const ref = new Uint8Array(await readFile(refFile));
        const stage: Stage = {
          id: 'restyle',
          params: { pack: pack.contentHash, seed: opts.seed, steps: c.steps, model: c.model, prompt: spec.prompt, control: sha256(control), ref: sha256(ref), workflow: sha256(JSON.stringify(restyleGraph(spec, workflow))) },
          async run(ctx) {
            say(`submitting ${n} frames to ${c.url}, ${c.steps} steps, seed ${opts.seed}`);
            const got = await ctx.generate(restyleRequest(spec, workflow, await ctx.put('ref.png', ref), await ctx.put('control.mp4', control)));
            return Object.fromEntries(got.map((a, k) => [`frame-${String(k).padStart(4, '0')}`, a]));
          },
        };
        await runner.run([stage]);
        const outputs = runner.outputsOf('restyle');
        const frames = await Promise.all(Object.keys(outputs).sort().map((k) => runner.cache.get(outputs[k]!.sha256)));
        if (frames.length !== n) throw new Error(`comfy-wan: the worker gave back ${frames.length} frames, ${n} were asked for`);
        await writeFile(join(opts.out, 'adapter.json'), `${JSON.stringify({ adapter: 'comfy-wan', url: c.url, model: profile.id, steps: c.steps, frames: n }, null, 2)}\n`);
        return { model: profile.id, frames, wallTimeS: Math.round((Date.now() - t) / 100) / 10, notes };
      } finally {
        if (c.free) {
          const freed = await freeWorker(c.url);
          notes.push(freed);
          say(freed);
        }
      }
    },
  };
}
