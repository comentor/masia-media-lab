/**
 * The whole pass, in order: prepare (a control pack, the depth control video, the reference image: a frame of the pack, a picture from outside, or none), submit through gen's local
 * provider (ComfyUI dialect) with the cost cap, the cache and the generation log working as they do for every other job, fetch the
 * frames, encode them, score them with the shape gate, write a report and a contact image.
 *
 *   <out>/prepared/   pack/ control.mp4 ref.png prepared.json      (prepare.ts; with several windows control.mp4 and ref.png are in window-<j>/; with
 *                     `init` also init.mp4, the beauty frames)
 *   <out>/gen/        cache, state.json, generation-log.json       (gen's runner: a second run of the same request is a cache hit)
 *   <out>/frames/     f0000.png ...                                the model's output, in order
 *   <out>/output.mp4  contact.png  report.json
 *
 * `dry` does every step against a fake ComfyUI in this process (gen's fake-comfy), which answers with the pack's own beauty frames:
 * the wiring is exercised end to end and the gate passes by construction, so a dry pass says nothing about a model.
 *
 * `framesDir` skips the worker: the frames are PNGs already on disk (a worker's output folder after a client that died, a run
 * copied from another machine). They are copied into <out>/frames in order, and everything after the worker runs as usual; the report
 * says the worker was not called, and nothing of where the frames came from.
 */
import { createHash } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { scoreClip, readPack, gateShape, barFor, pngFilesOf, DEFAULTS, type FrameShape, type GateResult, type Thresholds } from '@masia-media-lab/gates';
import { createLocalGpuProvider, decodePng, encodePng, Runner, sha256, startFakeComfy, type FakeComfy, type Stage } from '@masia-media-lab/gen';
import { contactMoments, contactSheet, greyToRgba, sheetPng } from './contact.ts';
import { controlFramesOf, planWindows, prepare, type Prepared } from './prepare.ts';
import type { ExternalImage } from './reference.ts';
import { encodeFramesToMp4, type ControlCodec, type ControlKind, type DepthMap, type EdgeOptions } from './control.ts';
import { LIGHTNING_NOTE, PROFILES, loadWorkflow, restyleGraph, restyleRequest, startSigma, switchStep, initStartStep, HIGH_NOT_USED, NODE, type ModelFiles, type ModelName, type RestyleSpec } from './workflow.ts';

export interface NeuralOptions extends RestyleSpec {
  readonly out: string;
  /** The worker's address (a ComfyUI server). Not used, and not allowed, with `dry` or `framesDir`. */
  readonly url?: string;
  readonly dry: boolean;
  /** PNG frames already on disk, one per frame of the clip, in order: the worker is not called. Not allowed with `dry` or `url`. */
  readonly framesDir?: string;
  readonly stride?: number;
  /** The flight frame the clip starts at (prepare.ts `pickFrames`). */
  readonly from?: number;
  /**
   * Cut the clip into this many windows that share their boundary frames, each its own job (default 1). `frames` is the whole clip then:
   * 1 + windows * (a window's frames - 1); the windows' frames are joined without the first frame of every window but the first.
   */
  readonly windows?: number;
  /** Which frame of the clip is the reference image: `first` (default), `mid`, `k<n>` or a flight frame number (prepare.ts `refPosition`); or `none`: the graph has no reference image. */
  readonly refFrame?: string;
  /** A PNG or JPEG from outside the pack as the reference image of every window, fitted to the size (reference.ts). Not with `refFrame`. */
  readonly refImage?: string;
  /** What the control video shows (default: the depth); `edges` sets how the controls that draw edges draw them. */
  readonly control?: ControlKind;
  readonly edges?: Partial<EdgeOptions>;
  /** How the depth becomes grey (default minmax) and how the control video is compressed (default h264): control.ts `DEPTH_MAPS`, `ControlCodec`. */
  readonly depthMap?: DepthMap;
  readonly codec?: ControlCodec;
  /**
   * Start the sampler from the window's beauty frames (`beauty`) instead of an empty latent, and denoise `denoise` of the way (above 0, under 1).
   * The two go together. Not with `framesDir`, which has no sampler.
   */
  readonly init?: 'beauty';
  readonly denoise?: number;
  readonly reuse: boolean;
  /** Every frame's edge correlation must reach this (default: the gate's own). */
  readonly minCorrelation?: number;
  /**
   * The margin of the bar against the pack's own reading (gates/README.md): frame k is judged at the lower of `minCorrelation` and the pack's own
   * reading of it less this. Default: the gate's own (0.1). `null`: the bar alone on every frame, as before the rule.
   */
  readonly ownMargin?: number | null;
  /** How long the worker may take on the one job, minutes. */
  readonly timeoutMin: number;
  /** Tests only: what the fake worker answers with, from the pack's beauty frames (PNG bytes). Default: the beauty frames themselves. */
  readonly dryFrames?: (beauty: Uint8Array[]) => Uint8Array[] | Promise<Uint8Array[]>;
  readonly progress?: (line: string) => void;
}

/** One window of a clip made in several jobs. Places are places in the whole clip; the gate's reading leaves out the first frame of every window but the first, which is the previous window's last. */
export interface NeuralWindowReport {
  readonly index: number;
  readonly clipFrames: readonly [number, number];
  readonly flightFrames: readonly [number, number];
  /** The window's reference frame; null for both when the reference is no frame of the pack (none, or a picture from outside). */
  readonly reference: { readonly position: number | null; readonly flightFrame: number | null };
  readonly clipDepth: { readonly near: number; readonly far: number } | null;
  readonly controlSha256: string;
  /** The hash of the window's reference image as the model was given it; null with no reference. */
  readonly refSha256: string | null;
  /** The hash of the window's beauty video (`--init` only). */
  readonly initSha256?: string;
  readonly generation: { readonly status: 'ran' | 'resumed' | 'skipped'; readonly frames: number; readonly wallTimeS: number | null };
  readonly gate: {
    readonly frames: number; readonly worstCorrelation: number; readonly worstFrame: number; readonly medianCorrelation: number;
    /** Frames of the window under the bar (`gate.minCorrelation`). */
    readonly failedFrames: number;
    /** Frames of the window under their own bar (`gate.bars`); null when the bar alone was used. */
    readonly failedFramesRelative: number | null;
  };
}

/**
 * The sky diagnostic, never judged (gates/README.md): of the pixels the pack marks as sky, kept clear of every other id by the gate's tolerance, the share
 * that is lit in the output (luma over `lumaOver`), per frame in clip order (null where a frame has no such pixel), with the median frame's share, the worst
 * frame's (and its flight frame) and how many frames have more than `overShare` of them lit. Two limits: a dark navy sky reads as unlit at that constant, and the
 * pack's own render is no reference for a black sky (its aurora and stars light the sky late in the flight).
 */
export interface SkyReport {
  readonly lumaOver: number;
  readonly overShare: number;
  readonly framesRead: number;
  readonly medianShare: number | null;
  readonly worstShare: number | null;
  readonly worstFrame: number | null;
  readonly framesOver: number;
  readonly shares: readonly (number | null)[];
}

export interface NeuralReport {
  readonly kind: 'neural-run';
  readonly dry: boolean;
  /** Where the frames came from: a worker, the fake worker of a dry run, or PNGs supplied from disk (the worker was not called). */
  readonly source: 'worker' | 'dry' | 'disk';
  readonly note: string;
  readonly seed: number;
  readonly request: {
    readonly frames: number;
    readonly flightFrames: readonly number[];
    /**
     * The reference image: what was asked for (`first`, `mid`, `k<n>`, a flight frame number, `none` for no reference image, or `image` for a picture from
     * outside), and the frame it came to (its place in the clip, and its number in the flight; null for `none` and `image`). `external` is the picture from
     * outside, by its base name, format, own size and the hash of the file as it was given (the model was given it fitted to the size: `controlPack.refSha256`).
     */
    readonly reference: { readonly asked: string; readonly position: number | null; readonly flightFrame: number | null; readonly external?: ExternalImage };
    /**
     * What the control video shows; for the controls that draw edges, the crease angle, the size under which a body is a dot and the facet width from which a small turn is a crease (else null);
     * for the controls that draw the depth, how it becomes grey (else null), and for `clip` the two depths in metres its scale ends at (else
     * null); and how the video is compressed.
     */
    readonly control: {
      readonly kind: ControlKind;
      readonly creaseDeg: number | null;
      readonly lodRadiusPx: number | null;
      readonly facetPx: number | null;
      readonly depthMap: DepthMap | null;
      readonly clipDepth: { readonly near: number; readonly far: number } | null;
      readonly codec: ControlCodec;
    };
    /**
     * Start from the beauty frames: the share of the denoising done, and about where on the noise scale (1 pure noise, 0 clean) the sampler begins at
     * the shift asked for. Null: the sampler starts from noise.
     */
    readonly init: { readonly source: 'beauty'; readonly denoise: number; readonly startSigma: number; readonly startStep?: number; readonly highNoiseModelSkipped?: boolean } | null;
    /** The clip is made in this many jobs of this many frames each (one window: the whole clip). */
    readonly windows: { readonly count: number; readonly framesEach: number };
    readonly width: number;
    readonly height: number;
    readonly fps: number;
    readonly steps: number;
    readonly cfg: number;
    readonly shift: number;
    readonly sampler: string;
    readonly scheduler: string;
    readonly models: ModelFiles;
    /**
     * Which graph ran: the model, the template file, for the 14B pair where the high-noise model hands over to the low-noise one (the step, and
     * about where on the noise scale that is), and with `--lightning` the LoRAs and what is not known about them.
     */
    readonly model: {
      readonly name: ModelName;
      readonly id: string;
      readonly workflow: string;
      /** `cfgHigh` and `cfgLow`, the guidance of each sampler, are there when either was given (`--cfg-high`, `--cfg-low`); else both are `request.cfg`. */
      readonly twoModels: { readonly switchStep: number; readonly switchSigma: number; readonly cfgHigh?: number; readonly cfgLow?: number } | null;
      /** `strengthHigh` and `strengthLow` are there when either was given (`--lora-strength-high`, `--lora-strength-low`); else both are 1. */
      readonly lightning: { readonly loraHigh: string; readonly loraLow: string; readonly strengthHigh?: number; readonly strengthLow?: number; readonly note: string } | null;
    };
    readonly prompt: string;
    readonly negativePrompt: string;
  };
  readonly generation: { readonly status: 'ran' | 'resumed' | 'skipped'; readonly outputs: number; readonly costUsd: number };
  /** Frames supplied from disk only: how many, and the sha256 of their sha256s in order (what was scored, without saying where it was). */
  readonly suppliedFrames?: { readonly count: number; readonly sha256: string };
  /** `refSha256` is the hash of the reference image the model was given (null with no reference). */
  readonly controlPack: { readonly hash: string; readonly controlSha256: string; readonly refSha256: string | null; readonly initSha256?: string };
  readonly wallTimeS: { readonly prepare: number; readonly generate: number; readonly encode: number; readonly gate: number; readonly total: number };
  readonly gate: {
    readonly status: GateResult['status'];
    /** Every frame's edge correlation had to reach this. */
    readonly minCorrelation: number;
    readonly measured: string;
    readonly worstCorrelation: number | null;
    readonly worstFrame: number | null;
    readonly medianCorrelation: number | null;
    /** Frames under `minCorrelation`, whatever the margin: the count every earlier run's report holds. */
    readonly failedFrames: number | null;
    /**
     * The margin of the rule: frame k's bar is the lower of `minCorrelation` and the pack's own reading of it (`packOwn.correlations[k]`) less this
     * (gates/README.md); `status` and `pass` follow it. Null: the bar alone on every frame (`--own-margin none`).
     */
    readonly ownMargin: number | null;
    /** Frames under their own bar (`bars`); null with `ownMargin` null, or when the gate could not read the frames at all. */
    readonly failedFramesRelative: number | null;
    /** Each frame's bar, in clip order, as `correlations` is (three digits); null with `ownMargin` null. */
    readonly bars: readonly number[] | null;
    /** Each output frame's correlation, in clip order (frame k answers flightFrames[k]). */
    readonly correlations: readonly number[];
    /**
     * The temporal diagnostic, never judged: the gate has no tolerance in time, so a model that draws the right shapes a few frames early or
     * late fails. Every output frame is also read against the pack frames up to `radius` places (one stride of the flight each) before and
     * after its own: where it correlates best, and how many of the frames under the bar would reach it against one of them. Null when the
     * gate could not read the frames at all.
     */
    readonly temporal: {
      readonly radius: number;
      readonly framesBestElsewhere: number;
      readonly failedFramesReachingTheBarElsewhere: number;
      /** How many frames had their best reading at each offset: { '0': 40, '1': 30, ... }. */
      readonly bestOffsets: Record<string, number>;
      /** Per frame, in clip order: the offset (in places of the clip) of the pack frame it correlates with best, and that correlation. */
      readonly bestOffset: readonly number[];
      readonly bestCorrelation: readonly number[];
    } | null;
    /**
     * Never judged. How hard the output's edges are along the geometry's, as a share of the pack's own render of the same frame (1 is as hard;
     * a re-graded picture of the right shapes reads its contrast ratio, not 1). Per frame in clip order, with the median and the lowest.
     * Null when the gate could not read the frames at all.
     */
    readonly strength: { readonly medianRatio: number; readonly lowestRatio: number; readonly lowestFrame: number; readonly ratios: readonly number[] } | null;
    /**
     * Never judged. Of the bodies of the pack (a connected set of pixels of one id with no depth jump in it) at least `minPx` pixels across, how many
     * keep half their outline or more within the tolerance of an output edge, per frame in clip order. Recall only: a picture with edges
     * everywhere keeps them all, which is why the correlation judges and this names what was lost.
     */
    readonly bodies: { readonly minPx: number; readonly seen: number; readonly kept: number; readonly countPerFrame: readonly number[]; readonly keptPerFrame: readonly number[] } | null;
    /** Never judged: how much of the pack's sky is lit in the output, see `SkyReport`. Null when the gate could not read the frames at all. */
    readonly sky: SkyReport | null;
  };
  /** Only when the clip was made in several windows: each one's frames, reference, generation and the gate's reading of what it contributed. */
  readonly windows?: readonly NeuralWindowReport[];
  /**
   * The pack's own beauty frames, scored by the same gate: where a restyle that keeps the geometry lands, to read a model's numbers against. Not a
   * ceiling: a copy of the control (the geometry's edges drawn, or the control video itself) scores higher, see `controls`.
   */
  readonly packOwn: { readonly worstCorrelation: number; readonly medianCorrelation: number; readonly correlations: readonly number[]; /** The same sky reading of the pack's own frames. */ readonly sky: SkyReport | null };
  readonly pass: boolean;
  /** The flight frames the rows of contact.png show, top to bottom. */
  readonly contactFlightFrames: readonly number[];
  /** Dry runs only: what the fake worker was sent, so the wiring is on the record (names of the uploads, the graph's loaders and sampler). */
  readonly dryWiring?: {
    readonly uploads: readonly { readonly name: string; readonly bytes: number }[];
    readonly prompts: number;
    readonly nodes: Record<string, string>;
    readonly inputs: Record<string, unknown>;
  };
  readonly files: Record<string, string>;
}

/** How many places before and after its own a frame is read against, for the temporal diagnostic. */
export const TEMPORAL_RADIUS = 2;
/** The smallest body, in pixels across, that the per-body diagnostic counts (about 2 % of the 1280-pixel width the live run is made at). */
export const BODY_MIN_PX = 24;

const pad = (i: number): string => `f${String(i).padStart(4, '0')}.png`;
const seconds = (ms: number): number => Math.round(ms) / 1000;

/** Every correlation the report states is rounded here, to three places, so that the clip, a window and the pack's own frames cannot disagree about one number. */
const r3 = (v: number): number => Math.round(v * 1000) / 1000;

/**
 * The worst and the median of a run of per-frame correlations (`first` is the clip frame the run starts at), rounded once and the same way:
 * the one summary the clip, each window and the pack's own reading are all made with. The median of an even count is the mean of the middle two.
 */
export function readingOf(correlations: readonly number[], first = 0): { worstCorrelation: number; worstFrame: number; medianCorrelation: number } {
  const worst = Math.min(...correlations);
  const sorted = [...correlations].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  const median = sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
  return { worstCorrelation: r3(worst), worstFrame: first + correlations.indexOf(worst), medianCorrelation: r3(median) };
}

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
  const unets = Object.entries(graph).filter(([, n]) => n.class_type === 'UNETLoader');
  const samplers = Object.entries(graph).filter(([, n]) => n.class_type === 'KSamplerAdvanced');
  // the sampler: the KSampler, or the first (high-noise) KSamplerAdvanced
  const first = byClass('KSampler') ?? byClass('KSamplerAdvanced');
  const sampled = (id: string): Record<string, unknown> | undefined => {
    const n = graph[id]?.inputs;
    return n && { addNoise: n['add_noise'], start: n['start_at_step'], end: n['end_at_step'], leftover: n['return_with_leftover_noise'], latentFrom: graph[String((n['latent_image'] as unknown[] | undefined)?.[0])]?.class_type };
  };
  return {
    uploads: fake.uploads.map((u) => ({ name: u.filename, bytes: u.bytes })),
    prompts: fake.prompts.length,
    nodes: Object.fromEntries(Object.entries(graph).map(([id, n]) => [id, n.class_type])),
    inputs: {
      unet: byClass('UNETLoader')?.['unet_name'],
      clip: byClass('CLIPLoader')?.['clip_name'],
      vae: byClass('VAELoader')?.['vae_name'],
      image: byClass('LoadImage')?.['image'],
      referenceWired: Array.isArray(byClass('Wan22FunControlToVideo')?.['ref_image']),
      video: byClass('LoadVideo')?.['file'],
      length: byClass('Wan22FunControlToVideo')?.['length'],
      seed: first?.['seed'] ?? first?.['noise_seed'],
      steps: first?.['steps'],
      cfg: first?.['cfg'],
      sampler: first?.['sampler_name'],
      scheduler: first?.['scheduler'],
      shift: byClass('ModelSamplingSD3')?.['shift'],
      prefix: byClass('SaveImage')?.['filename_prefix'],
      // a graph of two models: every loader's file, the LoRAs, and how each KSamplerAdvanced is set (noise, steps it runs, leftover noise, what feeds it)
      ...(samplers.length > 0
        ? {
            unets: unets.map(([, n]) => n.inputs['unet_name']),
            loras: Object.values(graph).filter((n) => n.class_type === 'LoraLoaderModelOnly').map((n) => n.inputs['lora_name']),
            samplers: samplers.map(([id]) => sampled(id)),
            samplerCfg: samplers.map(([, n]) => n.inputs['cfg']),
            loraStrengths: Object.values(graph).filter((n) => n.class_type === 'LoraLoaderModelOnly').map((n) => n.inputs['strength_model']),
          }
        : {}),
      // a graph started from the beauty frames: the file it loads, how far it denoises, and what feeds the sampler's latent
      ...(graph[NODE.initVideo]
        ? {
            initVideo: graph[NODE.initVideo]?.inputs['file'],
            denoise: byClass('KSampler')?.['denoise'],
            latentFrom: graph[String((byClass('KSampler')?.['latent_image'] as unknown[] | undefined)?.[0])]?.class_type,
          }
        : {}),
    },
  };
}

interface Generated {
  readonly generation: NeuralReport['generation'];
  /** The clip's frames: every window's, joined. */
  readonly frameBytes: Uint8Array[];
  /** Per window, from the worker: how it went and how long it took (null for a window that was resumed from the cache). */
  readonly perWindow?: readonly { readonly status: 'ran' | 'resumed'; readonly frames: number; readonly wallTimeS: number | null }[];
  readonly dryWiring?: NeuralReport['dryWiring'];
}

/**
 * The windows' frames as the clip: the first window whole, then each next window without its first frame, which is the frame the
 * window before it ended on (the two jobs were given the same control frame and the same boundary, and the earlier one's is kept). Pure.
 */
export function joinWindows<T>(windows: readonly (readonly T[])[]): T[] {
  return windows.flatMap((w, j) => (j === 0 ? [...w] : w.slice(1)));
}

/** The job: the worker (the real one, or the fake answering with the pack's beauty frames), the runner, one stage. */
async function viaWorker(opts: NeuralOptions, prepared: Prepared, out: string, say: (line: string) => void): Promise<Generated> {
  let fake: FakeComfy | null = null;
  let url = opts.url;
  if (opts.dry) {
    const beauty = await Promise.all(prepared.indexes.map(async (i) => new Uint8Array(await readFile(join(prepared.packDir, 'beauty', pad(i))))));
    const answer = opts.dryFrames ? await opts.dryFrames(beauty) : beauty;
    // a window's job is told by the suffix of its output prefix (restyle.ts): the fake answers it with that window's share of the clip
    fake = await startFakeComfy({
      frames: (p) => {
        const prefix = String(Object.values(p.graph).find((n) => n.class_type === 'SaveImage')?.inputs['filename_prefix'] ?? '');
        const at = /-w(\d+)$/.exec(prefix);
        const w = at ? prepared.windows[Number(at[1])] : undefined;
        return w ? answer.slice(w.first, w.last + 1) : answer;
      },
      pollsUntilDone: 1,
    });
    url = fake.url;
    say('dry run: the worker is a fake one in this process; it answers with the pack\'s own beauty frames');
  }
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
    const workflow = await loadWorkflow(opts.model ?? '5b');
    const initDenoise = prepared.init ? opts.denoise : undefined;
    const count = prepared.windows.length;
    const took = new Map<number, number>();
    // one stage a window, in order: a window that is done stays done when a later one fails and the command is run again. With one window
    // the stage, its key and the request are what they were before windows existed, so a state already on disk still matches.
    const stages: Stage[] = prepared.windows.map((w): Stage => {
      const frames = w.indexes.length;
      const spec: RestyleSpec = { ...opts, frames, ...(w.refFile === null ? { noReference: true } : {}) };
      return {
        id: count === 1 ? 'restyle' : `restyle-w${w.index}`,
        params: {
          seed: opts.seed, width: opts.width, height: opts.height, frames, steps: opts.steps, cfg: opts.cfg, shift: opts.shift, sampler: opts.sampler, scheduler: opts.scheduler, prompt: opts.prompt, negative: opts.negative,
          models: opts.models, control: w.controlSha256, ref: w.refSha256, workflow: sha256(JSON.stringify(restyleGraph(spec, workflow, initDenoise === undefined ? undefined : { denoise: initDenoise }))),
          ...(count > 1 ? { window: w.index, windows: count } : {}),
          ...(initDenoise !== undefined ? { init: w.initSha256, denoise: initDenoise } : {}),
        },
        async run(ctx) {
          const t = Date.now();
          const ref = w.refFile === null ? null : await ctx.put('ref.png', new Uint8Array(await readFile(w.refFile)));
          const control = await ctx.put('control.mp4', new Uint8Array(await readFile(w.controlFile)));
          const initVideo = w.initFile && initDenoise !== undefined ? await ctx.put('init.mp4', new Uint8Array(await readFile(w.initFile))) : null;
          say(`submitting${count > 1 ? ` window ${w.index + 1} of ${count}` : ''}: ${frames} frames, ${opts.steps} steps, seed ${opts.seed}${opts.dry ? ' (fake worker)' : ''}`);
          const out = await ctx.generate(restyleRequest(spec, workflow, ref, control, count > 1 ? w.index : undefined, initVideo && initDenoise !== undefined ? { video: initVideo, denoise: initDenoise } : undefined));
          took.set(w.index, Date.now() - t);
          return Object.fromEntries(out.map((a, k) => [`frame-${String(k).padStart(4, '0')}`, a]));
        },
      };
    });
    const report = await runner.run(stages);
    const perWindowFrames: Uint8Array[][] = [];
    for (const w of prepared.windows) {
      const outputs = runner.outputsOf(stages[w.index]!.id);
      const names = Object.keys(outputs).sort();
      const got = await Promise.all(names.map((n) => runner.cache.get(outputs[n]!.sha256)));
      if (count > 1 && got.length !== w.indexes.length) throw new Error(`window ${w.index + 1} of ${count} came back with ${got.length} frames, ${w.indexes.length} were asked for`);
      perWindowFrames.push(got);
    }
    const frameBytes = joinWindows(perWindowFrames);
    const perWindow = prepared.windows.map((w) => {
      const status: 'ran' | 'resumed' = report.stages[w.index]!.status === 'resumed' ? 'resumed' : 'ran';
      return { status, frames: perWindowFrames[w.index]!.length, wallTimeS: status === 'ran' ? seconds(took.get(w.index) ?? 0) : null };
    });
    return {
      generation: { status: perWindow.every((p) => p.status === 'resumed') ? 'resumed' : 'ran', outputs: frameBytes.length, costUsd: report.totalUsd },
      frameBytes,
      ...(count > 1 ? { perWindow } : {}),
      ...(fake ? { dryWiring: wiringOf(fake) } : {}), // what the fake worker was sent, read before it is closed
    };
  } finally {
    await fake?.close();
  }
}

/** The report's temporal diagnostic: the gate's totals, and each frame's best reading in clip order. */
function temporalOf(frames: readonly FrameShape[], totals: unknown): NeuralReport['gate']['temporal'] {
  if (!totals || frames.some((f) => f.temporal === undefined)) return null;
  const t = totals as { radius: number; framesBestElsewhere: number; failedFramesReachingTheBarElsewhere: number; bestOffsets: Record<string, number> };
  return {
    radius: t.radius, framesBestElsewhere: t.framesBestElsewhere, failedFramesReachingTheBarElsewhere: t.failedFramesReachingTheBarElsewhere, bestOffsets: t.bestOffsets,
    bestOffset: frames.map((f) => f.temporal!.bestOffset),
    bestCorrelation: frames.map((f) => r3(f.temporal!.bestCorrelation)),
  };
}

/** The report's edge-strength diagnostic, from the frames the gate read. */
function strengthOf(frames: readonly FrameShape[], totals: unknown): NeuralReport['gate']['strength'] {
  if (!totals || frames.some((f) => f.strength === undefined)) return null;
  const t = totals as { medianRatio: number; lowestRatio: number; lowestFrame: number };
  return { medianRatio: r3(t.medianRatio), lowestRatio: r3(t.lowestRatio), lowestFrame: t.lowestFrame, ratios: frames.map((f) => r3(f.strength!.ratio)) };
}

/** The report's per-body diagnostic, from the frames the gate read. */
function bodiesOfReport(frames: readonly FrameShape[], totals: unknown): NeuralReport['gate']['bodies'] {
  if (!totals || frames.some((f) => f.bodies === undefined)) return null;
  const t = totals as { minPx: number; seen: number; kept: number };
  return { minPx: t.minPx, seen: t.seen, kept: t.kept, countPerFrame: frames.map((f) => f.bodies!.count), keptPerFrame: frames.map((f) => f.bodies!.kept) };
}

/** The report's sky diagnostic, from the frames the gate read. */
function skyOfReport(frames: readonly FrameShape[], totals: unknown): SkyReport | null {
  if (!totals || frames.some((f) => f.sky === undefined)) return null;
  const t = totals as { lumaOver: number; overShare: number; framesRead: number; medianShare: number | null; worstShare: number | null; worstFrame: number | null; framesOver: number };
  return {
    lumaOver: t.lumaOver, overShare: t.overShare, framesRead: t.framesRead, medianShare: t.medianShare === null ? null : r3(t.medianShare), worstShare: t.worstShare === null ? null : r3(t.worstShare),
    worstFrame: t.worstFrame, framesOver: t.framesOver, shares: frames.map((f) => (f.sky!.share === null ? null : r3(f.sky!.share))),
  };
}

/** The frames of a directory, in the numeric order of their names (the order the gate reads them in). */
async function framesOnDisk(dir: string): Promise<Uint8Array[]> {
  const files = await pngFilesOf(dir);
  return Promise.all(files.map(async (f) => new Uint8Array(await readFile(f))));
}

/** The frames of one window of a clip of `total` frames cut into `count` windows (prepare.ts `planWindows` throws when it cannot be cut). */
const windowFramesOf = (total: number, count: number): number => (count === 1 ? total : planWindows(total, count)[0]!.last + 1);

/**
 * Where a start from the beauty frames begins on the noise scale. The 5B sampler has a denoise and starts at the sigma it names; the 14B ones start at
 * a step (`initStartStep`), which is where on the scale the sigma of that step is, and past the high-noise model's half the high-noise model is left out.
 */
function initOf(model: ModelName, opts: NeuralOptions): NonNullable<NeuralReport['request']['init']> {
  const denoise = opts.denoise as number;
  if (model === '5b') return { source: 'beauty', denoise, startSigma: r3(startSigma(opts.shift, denoise)) };
  const start = initStartStep(opts.steps, denoise);
  return { source: 'beauty', denoise, startSigma: r3(startSigma(opts.shift, 1 - start / opts.steps)), startStep: start, highNoiseModelSkipped: start >= switchStep(opts.steps) };
}

export async function runNeural(opts: NeuralOptions): Promise<NeuralReport> {
  const say = opts.progress ?? (() => undefined);
  const out = resolve(opts.out);
  const model: ModelName = opts.model ?? '5b';
  if (!Object.hasOwn(PROFILES, model)) throw new Error(`--model is one of ${Object.keys(PROFILES).join(', ')}, got '${String(opts.model)}'`);
  if (model === '14b') {
    if (!opts.models.unetLow) throw new Error('--model 14b has two models: the low-noise one is --unet-low <file> (--unet is the high-noise one)');
    if (opts.steps < 2) throw new Error(`--model 14b gives each of its two models at least one step: --steps is 2 or more, got ${opts.steps}`);
  } else if (opts.models.unetLow !== undefined) {
    throw new Error('--unet-low is the low-noise model of the 14B pair: it goes with --model 14b');
  }
  if (opts.lightning) {
    if (model !== '14b') throw new Error('--lightning is the 4-step LoRAs of the 14B pair: it goes with --model 14b');
    if (!opts.models.loraHigh || !opts.models.loraLow) throw new Error('--lightning needs a LoRA for each model of the pair (--lora-high and --lora-low)');
  } else if (opts.models.loraHigh !== undefined || opts.models.loraLow !== undefined) {
    throw new Error('--lora-high and --lora-low are the LoRAs of --lightning: give --lightning with them');
  }
  for (const [flag, value, lo, hi] of [['--cfg-high', opts.cfgHigh, 0, 100], ['--cfg-low', opts.cfgLow, 0, 100], ['--lora-strength-high', opts.loraStrengthHigh, -100, 100], ['--lora-strength-low', opts.loraStrengthLow, -100, 100]] as const) {
    if (value !== undefined && !(Number.isFinite(value) && value >= lo && value <= hi)) throw new Error(`${flag} is a number from ${lo} to ${hi} (the range ComfyUI's node gives it), got ${String(value)}`);
  }
  if ((opts.cfgHigh !== undefined || opts.cfgLow !== undefined) && model !== '14b') throw new Error('--cfg-high and --cfg-low are the guidance of the two samplers of the 14B pair: they go with --model 14b');
  if (!opts.lightning && (opts.loraStrengthHigh !== undefined || opts.loraStrengthLow !== undefined)) throw new Error('--lora-strength-high and --lora-strength-low are how strongly the LoRAs of --lightning are applied: give --lightning with them');
  const ownMargin = opts.ownMargin === undefined ? DEFAULTS.shapeOwnMargin : opts.ownMargin;
  if (ownMargin !== null && !(ownMargin >= 0 && ownMargin <= 1)) throw new Error(`--own-margin is a number from 0 to 1, or none (the bar alone on every frame), got ${String(opts.ownMargin)}`);
  if (opts.init !== undefined && opts.init !== 'beauty') throw new Error(`--init is beauty, got '${String(opts.init)}'`);
  if (opts.init === 'beauty') {
    if (opts.denoise === undefined) throw new Error('--init beauty needs --denoise, the share of the way the sampler denoises (above 0, under 1: 0.25 at shift 8, 0.45 at shift 3, begin near sigma 0.7)');
    if (!(opts.denoise > 0 && opts.denoise < 1)) throw new Error(`--denoise is above 0 and under 1 (1 would ignore the beauty frames), got ${opts.denoise}`);
    if (opts.framesDir) throw new Error('--init has no effect with --frames-dir, which calls no sampler: drop it');
    if (model === '14b' && initStartStep(opts.steps, opts.denoise) >= switchStep(opts.steps) && (opts.cfgHigh !== undefined || opts.loraStrengthHigh !== undefined)) throw new Error(HIGH_NOT_USED);
  } else if (opts.denoise !== undefined) {
    throw new Error('--denoise says how far to denoise the beauty frames: give --init beauty with it');
  }
  if (opts.framesDir) {
    if (opts.dry || opts.url) throw new Error('--frames-dir scores frames that are already on disk and calls no worker: drop --dry and --url');
    if (resolve(opts.framesDir) === join(out, 'frames')) throw new Error(`--frames-dir may not be <out>/frames, which this command writes: give the directory the frames are in now`);
    const have = (await pngFilesOf(resolve(opts.framesDir))).length;
    if (have !== opts.frames) throw new Error(`--frames-dir holds ${have} PNG frames and the request is ${opts.frames}: give --frames ${have} (and the --stride, --size and --seed the frames were made for)`);
  } else {
    if (opts.dry && opts.url) throw new Error('--dry answers from a fake worker of its own; drop --url (or drop --dry to use the worker at that address)');
    if (!opts.dry && !opts.url) throw new Error('--url <worker address> is required (a ComfyUI server, e.g. http://127.0.0.1:8188), or --dry for a run against a fake one, or --frames-dir <dir> for frames already on disk');
    const each = windowFramesOf(opts.frames, opts.windows ?? 1);
    if (!opts.dry && (each - 1) % 4 !== 0) {
      throw new Error(`Wan makes 4k + 1 frames (81, 49, 33, ...), not ${each}${(opts.windows ?? 1) > 1 ? ' to a window' : ''}; --frames ${Math.round((each - 1) / 4) * 4 + 1} is the nearest`);
    }
  }
  const started = Date.now();
  await mkdir(out, { recursive: true });

  // 1. the control pack, the control video, the reference frame
  const t0 = Date.now();
  const prepared: Prepared = await prepare({
    seed: opts.seed, out: join(out, 'prepared'), frames: opts.frames, width: opts.width, height: opts.height, fps: opts.fps,
    ...(opts.stride !== undefined ? { stride: opts.stride } : {}), ...(opts.from !== undefined ? { from: opts.from } : {}), ...(opts.windows !== undefined ? { windows: opts.windows } : {}),
    ...(opts.refFrame !== undefined ? { refFrame: opts.refFrame } : {}), ...(opts.refImage !== undefined ? { refImage: opts.refImage } : {}),
    ...(opts.control !== undefined ? { control: opts.control } : {}), ...(opts.edges !== undefined ? { edges: opts.edges } : {}),
    ...(opts.depthMap !== undefined ? { depthMap: opts.depthMap } : {}), ...(opts.codec !== undefined ? { codec: opts.codec } : {}),
    ...(opts.init === 'beauty' ? { init: true } : {}), reuse: opts.reuse, progress: say,
  });
  const pack = await readPack(prepared.packDir);
  const tPrepare = Date.now() - t0;

  // 2. the frames: from the worker, or from disk when they are already there
  const t1 = Date.now();
  let generated: Generated;
  let supplied: NeuralReport['suppliedFrames'];
  if (opts.framesDir) {
    const frameBytes = await framesOnDisk(resolve(opts.framesDir));
    const hashes = frameBytes.map((b) => createHash('sha256').update(b).digest('hex'));
    supplied = { count: frameBytes.length, sha256: createHash('sha256').update(hashes.join('\n')).digest('hex') };
    generated = { generation: { status: 'skipped', outputs: frameBytes.length, costUsd: 0 }, frameBytes };
    say(`${frameBytes.length} frames supplied from disk: the worker is not called`);
  } else {
    generated = await viaWorker(opts, prepared, out, say);
  }
  const { generation, frameBytes, dryWiring, perWindow } = generated;
  const tGenerate = Date.now() - t1;

  // 3. the frames, in order, and the film
  const t2 = Date.now();
  const framesDir = join(out, 'frames');
  await rm(framesDir, { recursive: true, force: true }); // a run of fewer frames after one of more would leave the old ones to be scored
  await mkdir(framesDir, { recursive: true });
  for (let k = 0; k < frameBytes.length; k += 1) await writeFile(join(framesDir, pad(k)), frameBytes[k]!);
  say(`${frameBytes.length} frames in, encoding output.mp4`);
  if (frameBytes.length > 0) await encodeFramesToMp4(join(framesDir, 'f%04d.png'), opts.fps, join(out, 'output.mp4'));
  const tEncode = Date.now() - t2;

  // 4. the gate, and what the same gate reads on the pack's own frames
  const t3 = Date.now();
  const th: Thresholds = { ...DEFAULTS, shapeCorrMin: opts.minCorrelation ?? DEFAULTS.shapeCorrMin, shapeOwnMargin: ownMargin ?? DEFAULTS.shapeOwnMargin };
  // the pack's own frames first: the gate judges every frame of the clip against its reading
  say('scoring the pack\'s own beauty frames');
  const own = await scoreClip({ kind: 'dir', path: join(prepared.packDir, 'beauty') }, pack, { thresholds: th, sky: true });
  const ownCorr = own.frames.map((f: FrameShape) => f.correlation);
  const ownReading = readingOf(ownCorr);
  const packOwn = { worstCorrelation: ownReading.worstCorrelation, medianCorrelation: ownReading.medianCorrelation, correlations: ownCorr.map(r3), sky: skyOfReport(own.frames, gateShape(own, th).data['sky']) };
  say('scoring the output against the pack (shape gate)');
  const clip = await scoreClip({ kind: 'dir', path: framesDir }, pack, { thresholds: th, temporalRadius: TEMPORAL_RADIUS, edgeStrength: true, bodiesPx: BODY_MIN_PX, sky: true, progress: say });
  const verdict = gateShape(ownMargin === null ? clip : { ...clip, own: ownCorr }, th);
  const bars = ownMargin === null || clip.frames.length !== ownCorr.length ? null : ownCorr.map((c) => barFor(c, th));
  const tGate = Date.now() - t3;

  // 5. the contact image: pack beauty | control | output, four moments (when the gate failed a frame: the worst one among them, and a frame that passed)
  const moments = contactMoments(prepared.indexes.length, clip.frames.map((f) => f.correlation), bars ?? th.shapeCorrMin).filter((k) => k < frameBytes.length);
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

  const clipReading = readingOf(clip.frames.map((f) => f.correlation));

  // with several windows: how each did. The gate's reading of a window is of the frames it contributes to the clip.
  const windowReports: NeuralWindowReport[] | null =
    prepared.windows.length === 1
      ? null
      : prepared.windows.map((w, j): NeuralWindowReport => {
          const from = j === 0 ? w.first : w.first + 1;
          const own = clip.frames.slice(from, w.last + 1).map((f) => f.correlation);
          const reading = readingOf(own, from);
          const made = perWindow?.[j];
          return {
            index: j, clipFrames: [w.first, w.last], flightFrames: [prepared.indexes[w.first]!, prepared.indexes[w.last]!],
            reference: { position: w.refPosition, flightFrame: w.refFlightFrame }, clipDepth: w.clipDepth, controlSha256: w.controlSha256, refSha256: w.refSha256, ...(w.initSha256 ? { initSha256: w.initSha256 } : {}),
            generation: made ? { status: made.status, frames: made.frames, wallTimeS: made.wallTimeS } : { status: 'skipped', frames: w.indexes.length, wallTimeS: null },
            gate: {
              frames: own.length, ...reading, failedFrames: own.filter((c) => c < th.shapeCorrMin).length,
              failedFramesRelative: bars === null ? null : own.filter((c, i) => !(c >= bars[from + i]!)).length,
            },
          };
        });

  const report: NeuralReport = {
    kind: 'neural-run',
    dry: opts.dry,
    source: opts.framesDir ? 'disk' : opts.dry ? 'dry' : 'worker',
    note: opts.framesDir
      ? 'FRAMES SUPPLIED FROM DISK: the worker was not called by this command. The pack, the control video and the gate are this command\'s; the frames are whatever was handed to it. The request section (steps, cfg, shift, sampler, prompts, model files) holds this command\'s arguments, not a record of what made the frames; the numbers say nothing about how they were made.'
      : opts.dry
        ? 'DRY RUN: the worker was a fake one that returned the pack\'s own beauty frames. Everything but the model ran; the gate passes by construction. This says nothing about a model.'
        : 'LIVE RUN: the frames are what the worker returned.',
    seed: opts.seed,
    request: {
      frames: opts.frames, flightFrames: prepared.indexes,
      reference: {
        asked: prepared.reference.kind === 'image' ? 'image' : (opts.refFrame ?? (prepared.windows.length > 1 ? 'mid' : 'first')), position: prepared.refPosition, flightFrame: prepared.refFlightFrame,
        ...(prepared.reference.external ? { external: prepared.reference.external } : {}),
      },
      control: {
        kind: prepared.control, creaseDeg: prepared.edges?.creaseDeg ?? null, lodRadiusPx: prepared.edges?.lodRadiusPx ?? null, facetPx: prepared.edges ? (prepared.edges.facetPx ?? 0) : null,
        depthMap: prepared.depthMap, clipDepth: prepared.clipDepth, codec: prepared.codec,
      },
      init: opts.init === 'beauty' && opts.denoise !== undefined ? initOf(model, opts) : null,
      windows: { count: prepared.windows.length, framesEach: prepared.windows[0]!.indexes.length },
      width: opts.width, height: opts.height, fps: opts.fps, steps: opts.steps, cfg: opts.cfg, shift: opts.shift,
      sampler: opts.sampler, scheduler: opts.scheduler, models: opts.models,
      model: {
        name: model, id: PROFILES[model].id, workflow: PROFILES[model].template,
        twoModels: model === '14b'
          ? {
              switchStep: switchStep(opts.steps), switchSigma: r3(startSigma(opts.shift, 1 - switchStep(opts.steps) / opts.steps)),
              ...(opts.cfgHigh !== undefined || opts.cfgLow !== undefined ? { cfgHigh: opts.cfgHigh ?? opts.cfg, cfgLow: opts.cfgLow ?? opts.cfg } : {}),
            }
          : null,
        lightning: opts.lightning
          ? {
              loraHigh: opts.models.loraHigh as string, loraLow: opts.models.loraLow as string,
              ...(opts.loraStrengthHigh !== undefined || opts.loraStrengthLow !== undefined ? { strengthHigh: opts.loraStrengthHigh ?? 1, strengthLow: opts.loraStrengthLow ?? 1 } : {}),
              note: LIGHTNING_NOTE,
            }
          : null,
      },
      prompt: opts.prompt, negativePrompt: opts.negative,
    },
    generation,
    ...(supplied ? { suppliedFrames: supplied } : {}),
    controlPack: { hash: prepared.packHash, controlSha256: prepared.controlSha256, refSha256: prepared.refSha256, ...(prepared.windows[0]!.initSha256 ? { initSha256: prepared.windows[0]!.initSha256 } : {}) },
    wallTimeS: { prepare: seconds(tPrepare), generate: seconds(tGenerate), encode: seconds(tEncode), gate: seconds(tGate), total: seconds(Date.now() - started) },
    gate: {
      status: verdict.status,
      minCorrelation: th.shapeCorrMin,
      measured: verdict.measured,
      worstCorrelation: verdict.data['worstCorrelation'] === undefined ? null : clipReading.worstCorrelation,
      worstFrame: (verdict.data['worstFrame'] as number | undefined) ?? null,
      medianCorrelation: verdict.data['medianCorrelation'] === undefined ? null : clipReading.medianCorrelation,
      failedFrames: (verdict.data['failedFrames'] as number | undefined) ?? null,
      ownMargin,
      failedFramesRelative: (verdict.data['failedFramesRelative'] as number | undefined) ?? null,
      bars: bars === null ? null : bars.map(r3),
      correlations: clip.frames.map((f) => r3(f.correlation)),
      temporal: temporalOf(clip.frames, verdict.data['temporal']),
      strength: strengthOf(clip.frames, verdict.data['strength']),
      bodies: bodiesOfReport(clip.frames, verdict.data['bodies']),
      sky: skyOfReport(clip.frames, verdict.data['sky']),
    },
    ...(windowReports ? { windows: windowReports } : {}),
    packOwn,
    pass: verdict.status === 'PASS',
    ...(dryWiring ? { dryWiring } : {}),
    contactFlightFrames: moments.map((k) => prepared.indexes[k]!),
    files: {
      report: 'report.json', contact: 'contact.png', film: 'output.mp4', frames: 'frames/', ...(prepared.windows.length === 1 ? { controlVideo: 'prepared/control.mp4' } : { controlVideo: 'prepared/window-<j>/control.mp4' }),
      ...(prepared.refFile === null ? {} : { reference: prepared.windows.length === 1 ? 'prepared/ref.png' : 'prepared/window-<j>/ref.png' }),
      ...(prepared.init ? { initVideo: prepared.windows.length === 1 ? 'prepared/init.mp4' : 'prepared/window-<j>/init.mp4' } : {}), pack: 'prepared/pack/',
      ...(opts.framesDir ? {} : { generationLog: 'gen/generation-log.json' }),
    },
  };
  // arrays of numbers on one line: the report stays a page, not eighty screens
  const text = JSON.stringify(report, null, 2).replace(/\[\s+(-?[\d.]+(?:,\s+-?[\d.]+)*)\s+\]/g, (_, inner) => `[${inner.replace(/,\s+/g, ', ')}]`);
  await writeFile(join(out, 'report.json'), `${text}\n`);
  return report;
}

