/**
 * The whole pass, in order: prepare (a control pack, the depth control video, the reference frame), submit through gen's local
 * provider (ComfyUI dialect) with the cost cap, the cache and the generation log working as they do for every other job, fetch the
 * frames, encode them, score them with the shape gate, write a report and a contact image.
 *
 *   <out>/prepared/   pack/ control.mp4 ref.png prepared.json      (prepare.ts)
 *   <out>/gen/        cache, state.json, generation-log.json       (gen's runner: a second run of the same request is a cache hit)
 *   <out>/frames/     f0000.png ...                                the model's output, in order
 *   <out>/output.mp4  contact.png  report.json
 *
 * `dry` does every step against a fake ComfyUI in this process (gen's fake-comfy), which answers with the pack's own beauty frames:
 * the wiring is exercised end to end and the gate passes by construction, so a dry pass says nothing about a model.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { scoreClip, readPack, gateShape, DEFAULTS, type FrameShape, type GateResult, type Thresholds } from '@masia-media-lab/gates';
import { createLocalGpuProvider, decodePng, encodePng, Runner, sha256, startFakeComfy, type FakeComfy, type Stage } from '@masia-media-lab/gen';
import { contactSheet, greyToRgba, sheetPng } from './contact.ts';
import { controlFramesOf, prepare, type Prepared } from './prepare.ts';
import { encodeFramesToMp4 } from './control.ts';
import { loadWorkflow, restyleRequest, type RestyleSpec } from './workflow.ts';

export interface NeuralOptions extends RestyleSpec {
  readonly out: string;
  /** The worker's address (a ComfyUI server). Not used, and not allowed, with `dry`. */
  readonly url?: string;
  readonly dry: boolean;
  readonly stride?: number;
  readonly reuse: boolean;
  /** Every frame's edge correlation must reach this (default: the gate's own). */
  readonly minCorrelation?: number;
  /** How long the worker may take on the one job, minutes. */
  readonly timeoutMin: number;
  /** Tests only: what the fake worker answers with, from the pack's beauty frames (PNG bytes). Default: the beauty frames themselves. */
  readonly dryFrames?: (beauty: Uint8Array[]) => Uint8Array[] | Promise<Uint8Array[]>;
  readonly progress?: (line: string) => void;
}

export interface NeuralReport {
  readonly kind: 'neural-run';
  readonly dry: boolean;
  readonly note: string;
  readonly seed: number;
  readonly request: {
    readonly frames: number;
    readonly flightFrames: readonly number[];
    readonly width: number;
    readonly height: number;
    readonly fps: number;
    readonly steps: number;
    readonly cfg: number;
    readonly shift: number;
    readonly sampler: string;
    readonly scheduler: string;
    readonly models: { readonly unet: string; readonly clip: string; readonly vae: string };
    readonly prompt: string;
    readonly negativePrompt: string;
  };
  readonly generation: { readonly status: 'ran' | 'resumed'; readonly outputs: number; readonly costUsd: number };
  readonly controlPack: { readonly hash: string; readonly controlSha256: string; readonly refSha256: string };
  readonly wallTimeS: { readonly prepare: number; readonly generate: number; readonly encode: number; readonly gate: number; readonly total: number };
  readonly gate: {
    readonly status: GateResult['status'];
    /** Every frame's edge correlation had to reach this. */
    readonly minCorrelation: number;
    readonly measured: string;
    readonly worstCorrelation: number | null;
    readonly worstFrame: number | null;
    readonly medianCorrelation: number | null;
    readonly failedFrames: number | null;
    /** Each output frame's correlation, in clip order (frame k answers flightFrames[k]). */
    readonly correlations: readonly number[];
  };
  /** The pack's own beauty frames, scored by the same gate: the highest a frame can read, whatever a model does. */
  readonly ceiling: { readonly worstCorrelation: number; readonly medianCorrelation: number };
  readonly pass: boolean;
  /** Dry runs only: what the fake worker was sent, so the wiring is on the record (names of the uploads, the graph's loaders and sampler). */
  readonly dryWiring?: {
    readonly uploads: readonly { readonly name: string; readonly bytes: number }[];
    readonly prompts: number;
    readonly nodes: Record<string, string>;
    readonly inputs: Record<string, unknown>;
  };
  readonly files: Record<string, string>;
}

const pad = (i: number): string => `f${String(i).padStart(4, '0')}.png`;
const seconds = (ms: number): number => Math.round(ms) / 1000;

async function mirrorPng(bytes: Uint8Array): Promise<Uint8Array> {
  const img = decodePng(bytes);
  const data = new Uint8Array(img.data.length);
  for (let y = 0; y < img.height; y += 1) {
    for (let x = 0; x < img.width; x += 1) data.set(img.data.subarray((y * img.width + img.width - 1 - x) * 4, (y * img.width + img.width - x) * 4), (y * img.width + x) * 4);
  }
  return encodePng({ width: img.width, height: img.height, data });
}

/** A fake output for tests that must see the gate fail: the beauty frames mirrored left to right. */
export const mirroredBeauty = async (beauty: Uint8Array[]): Promise<Uint8Array[]> => Promise.all(beauty.map(mirrorPng));

/** What the fake worker saw: the uploads by name, and the graph as it was queued (node classes, the loaders' files, the sampler's numbers). */
function wiringOf(fake: FakeComfy): NonNullable<NeuralReport['dryWiring']> {
  const graph = fake.prompts[0]?.graph ?? {};
  const byClass = (cls: string): Record<string, unknown> | undefined => Object.values(graph).find((n) => n.class_type === cls)?.inputs;
  return {
    uploads: fake.uploads.map((u) => ({ name: u.filename, bytes: u.bytes })),
    prompts: fake.prompts.length,
    nodes: Object.fromEntries(Object.entries(graph).map(([id, n]) => [id, n.class_type])),
    inputs: {
      unet: byClass('UNETLoader')?.['unet_name'],
      clip: byClass('CLIPLoader')?.['clip_name'],
      vae: byClass('VAELoader')?.['vae_name'],
      image: byClass('LoadImage')?.['image'],
      video: byClass('LoadVideo')?.['file'],
      length: byClass('Wan22FunControlToVideo')?.['length'],
      seed: byClass('KSampler')?.['seed'],
      steps: byClass('KSampler')?.['steps'],
      cfg: byClass('KSampler')?.['cfg'],
      sampler: byClass('KSampler')?.['sampler_name'],
      scheduler: byClass('KSampler')?.['scheduler'],
      shift: byClass('ModelSamplingSD3')?.['shift'],
      prefix: byClass('SaveImage')?.['filename_prefix'],
    },
  };
}

export async function runNeural(opts: NeuralOptions): Promise<NeuralReport> {
  const say = opts.progress ?? (() => undefined);
  if (opts.dry && opts.url) throw new Error('--dry answers from a fake worker of its own; drop --url (or drop --dry to use the worker at that address)');
  if (!opts.dry && !opts.url) throw new Error('--url <worker address> is required (a ComfyUI server, e.g. http://127.0.0.1:8188), or --dry for a run against a fake one');
  if (!opts.dry && (opts.frames - 1) % 4 !== 0) throw new Error(`Wan makes 4k + 1 frames (81, 49, 33, ...), not ${opts.frames}; --frames ${Math.round((opts.frames - 1) / 4) * 4 + 1} is the nearest`);
  const started = Date.now();
  const out = resolve(opts.out);
  await mkdir(out, { recursive: true });

  // 1. the control pack, the control video, the reference frame
  const t0 = Date.now();
  const prepared: Prepared = await prepare({
    seed: opts.seed, out: join(out, 'prepared'), frames: opts.frames, width: opts.width, height: opts.height, fps: opts.fps,
    ...(opts.stride !== undefined ? { stride: opts.stride } : {}), reuse: opts.reuse, progress: say,
  });
  const pack = await readPack(prepared.packDir);
  const tPrepare = Date.now() - t0;

  // 2. the job: the worker (the real one, or the fake answering with the pack's beauty frames), the runner, one stage
  let fake: FakeComfy | null = null;
  let dryWiring: NeuralReport['dryWiring'];
  let url = opts.url;
  if (opts.dry) {
    const beauty = await Promise.all(prepared.indexes.map(async (i) => new Uint8Array(await readFile(join(prepared.packDir, 'beauty', pad(i))))));
    const answer = opts.dryFrames ? await opts.dryFrames(beauty) : beauty;
    fake = await startFakeComfy({ frames: () => answer, pollsUntilDone: 1 });
    url = fake.url;
    say('dry run: the worker is a fake one in this process; it answers with the pack\'s own beauty frames');
  }
  const t1 = Date.now();
  let generation: NeuralReport['generation'];
  let frameBytes: Uint8Array[];
  try {
    const provider = createLocalGpuProvider({ live: true, dialect: 'comfy', url: url as string });
    const runner = await Runner.open({
      dir: join(out, 'gen'),
      providers: { 'local-gpu': provider },
      capUsd: 0, // the card is ours: a job with a price is refused, not paid
      about: 'neural: depth-controlled restyle of a city flight',
      pollIntervalMs: opts.dry ? 5 : 3000,
      jobTimeoutMs: opts.timeoutMin * 60_000,
      requestTimeoutMs: 15 * 60_000, // the output is 81 PNGs fetched one request each, the upload a few MB
    });
    const workflow = await loadWorkflow();
    const spec: RestyleSpec = opts;
    const stage: Stage = {
      id: 'restyle',
      params: { seed: opts.seed, width: opts.width, height: opts.height, frames: opts.frames, steps: opts.steps, cfg: opts.cfg, shift: opts.shift, sampler: opts.sampler, scheduler: opts.scheduler, prompt: opts.prompt, negative: opts.negative, models: opts.models, control: prepared.controlSha256, ref: prepared.refSha256, workflow: sha256(JSON.stringify(workflow)) },
      async run(ctx) {
        const ref = await ctx.put('ref.png', new Uint8Array(await readFile(prepared.refFile)));
        const control = await ctx.put('control.mp4', new Uint8Array(await readFile(prepared.controlFile)));
        say(`submitting: ${opts.frames} frames, ${opts.steps} steps, seed ${opts.seed}${opts.dry ? ' (fake worker)' : ''}`);
        const frames = await ctx.generate(restyleRequest(spec, workflow, ref, control));
        return Object.fromEntries(frames.map((a, k) => [`frame-${String(k).padStart(4, '0')}`, a]));
      },
    };
    const report = await runner.run([stage]);
    const stageReport = report.stages[0]!;
    const outputs = runner.outputsOf('restyle');
    const names = Object.keys(outputs).sort();
    frameBytes = await Promise.all(names.map((n) => runner.cache.get(outputs[n]!.sha256)));
    generation = { status: stageReport.status === 'resumed' ? 'resumed' : 'ran', outputs: frameBytes.length, costUsd: report.totalUsd };
  } finally {
    if (fake) dryWiring = wiringOf(fake);
    await fake?.close();
  }
  const tGenerate = Date.now() - t1;

  // 3. the frames, in order, and the film
  const t2 = Date.now();
  const framesDir = join(out, 'frames');
  await mkdir(framesDir, { recursive: true });
  for (let k = 0; k < frameBytes.length; k += 1) await writeFile(join(framesDir, pad(k)), frameBytes[k]!);
  say(`${frameBytes.length} frames in, encoding output.mp4`);
  if (frameBytes.length > 0) await encodeFramesToMp4(join(framesDir, 'f%04d.png'), opts.fps, join(out, 'output.mp4'));
  const tEncode = Date.now() - t2;

  // 4. the gate, and the ceiling the same gate reads on the pack's own frames
  const t3 = Date.now();
  const th: Thresholds = { ...DEFAULTS, shapeCorrMin: opts.minCorrelation ?? DEFAULTS.shapeCorrMin };
  say('scoring the output against the pack (shape gate)');
  const clip = await scoreClip({ kind: 'dir', path: framesDir }, pack, { thresholds: th, progress: say });
  const verdict = gateShape(clip, th);
  say('scoring the pack\'s own beauty frames for the ceiling');
  const own = await scoreClip({ kind: 'dir', path: join(prepared.packDir, 'beauty') }, pack, { thresholds: th });
  const ownCorr = own.frames.map((f: FrameShape) => f.correlation);
  const r3 = (v: number): number => Math.round(v * 1000) / 1000;
  const ceiling = { worstCorrelation: r3(Math.min(...ownCorr)), medianCorrelation: r3([...ownCorr].sort((a, b) => a - b)[Math.floor(ownCorr.length / 2)]!) };
  const tGate = Date.now() - t3;

  // 5. the contact image: pack beauty | depth control | output, four moments
  const n = prepared.indexes.length;
  const moments = [...new Set([0, Math.round((n - 1) / 3), Math.round((2 * (n - 1)) / 3), n - 1])].filter((k) => k < frameBytes.length);
  if (moments.length > 0) {
    const controls = await controlFramesOf(prepared, moments);
    const rows = await Promise.all(
      moments.map(async (k, r) => [
        decodePng(new Uint8Array(await readFile(join(prepared.packDir, 'beauty', pad(prepared.indexes[k]!))))),
        greyToRgba(controls[r]!, prepared.width, prepared.height),
        decodePng(frameBytes[k]!),
      ]),
    );
    await writeFile(join(out, 'contact.png'), sheetPng(contactSheet(rows, 480)));
  }

  const report: NeuralReport = {
    kind: 'neural-run',
    dry: opts.dry,
    note: opts.dry
      ? 'DRY RUN: the worker was a fake one that returned the pack\'s own beauty frames. Everything but the model ran; the gate passes by construction. This says nothing about a model.'
      : 'LIVE RUN: the frames are what the worker returned.',
    seed: opts.seed,
    request: {
      frames: opts.frames, flightFrames: prepared.indexes, width: opts.width, height: opts.height, fps: opts.fps, steps: opts.steps, cfg: opts.cfg, shift: opts.shift,
      sampler: opts.sampler, scheduler: opts.scheduler, models: opts.models, prompt: opts.prompt, negativePrompt: opts.negative,
    },
    generation,
    controlPack: { hash: prepared.packHash, controlSha256: prepared.controlSha256, refSha256: prepared.refSha256 },
    wallTimeS: { prepare: seconds(tPrepare), generate: seconds(tGenerate), encode: seconds(tEncode), gate: seconds(tGate), total: seconds(Date.now() - started) },
    gate: {
      status: verdict.status,
      minCorrelation: th.shapeCorrMin,
      measured: verdict.measured,
      worstCorrelation: (verdict.data['worstCorrelation'] as number | undefined) ?? null,
      worstFrame: (verdict.data['worstFrame'] as number | undefined) ?? null,
      medianCorrelation: (verdict.data['medianCorrelation'] as number | undefined) ?? null,
      failedFrames: (verdict.data['failedFrames'] as number | undefined) ?? null,
      correlations: clip.frames.map((f) => Math.round(f.correlation * 1000) / 1000),
    },
    ceiling,
    pass: verdict.status === 'PASS',
    ...(dryWiring ? { dryWiring } : {}),
    files: {
      report: 'report.json', contact: 'contact.png', film: 'output.mp4', frames: 'frames/', controlVideo: 'prepared/control.mp4', reference: 'prepared/ref.png', pack: 'prepared/pack/', generationLog: 'gen/generation-log.json',
    },
  };
  // arrays of numbers on one line: the report stays a page, not eighty screens
  const text = JSON.stringify(report, null, 2).replace(/\[\s+(-?[\d.]+(?:,\s+-?[\d.]+)*)\s+\]/g, (_, inner) => `[${inner.replace(/,\s+/g, ', ')}]`);
  await writeFile(join(out, 'report.json'), `${text}\n`);
  return report;
}

