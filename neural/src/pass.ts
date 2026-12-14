/**
 * A neural pass over any engine's control pack: read the pack (`pack.ts`), let the adapter make the frames (`adapter.ts`), read them with
 * the checks, and write the run's journal (`run.json`), which `neuralPassOf` turns into the record a scene keeps (`contract.ts`).
 *
 *   shape    the shape gate (gates/README.md) against the pack, with the bar against the pack's own reading (`ownMargin`, 0.1; null: the
 *            bar alone). A pack with depth gives it its depth and masks; a pack without depth gives it the outlines of the masks only.
 *   sky      the sky diagnostic of the same gate, never judged
 *   flicker  the flicker gate over the frames' mean luma (full-range luma of the PNGs, not an mp4's limited range: a level here is
 *            255/219 of one there, so the gate is the stricter for it)
 *
 * The run passes when the shape gate passes and the flicker gate does not fail (it skips a clip shorter than one window of 2 s).
 */
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { checkShape, decodePng, DEFAULTS, gateFlicker, lumaOf, pngFilesOf, type GateResult } from '@masia-media-lab/gates';
import { adapterOf, type AdapterConfig, type AdapterInfo, type Cost } from './adapter.ts';
import type { FlickerNumbers, NeuralRun, ShapeNumbers, SkyNumbers } from './contract.ts';
import { encodeFramesToMp4 } from './control.ts';
import { frameName, gateView, readControlPack } from './pack.ts';

/** The rate a clip plays at unless told otherwise: the WAN's (16 fps), which every run of this chapter was made at. */
export const PASS_FPS = 16;

export interface PassOptions {
  /** The control pack's folder. */
  readonly pack: string;
  readonly adapter: string;
  readonly adapterConfig?: AdapterConfig;
  /** The run's folder: frames/, output.mp4, run.json, and the adapter's own files under adapter/. */
  readonly out: string;
  readonly seed: number;
  /** The run's id in the record (default: `<adapter>-s<seed>`). */
  readonly runId?: string;
  readonly fps?: number;
  readonly prompt?: string;
  /** For a model that takes them (`ends`): the PNG the clip starts on and the one it ends on (a segment between approved keyframes, keyframes.ts). */
  readonly firstFrame?: Uint8Array;
  readonly lastFrame?: Uint8Array;
  /** The shape gate's bar (0.65). */
  readonly minCorrelation?: number;
  /** The margin of the bar against the pack's own reading (0.1); null: the bar alone on every frame. */
  readonly ownMargin?: number | null;
  /** Encode the frames to output.mp4 (needs ffmpeg). Default yes; without it the record's video is the frames' folder. */
  readonly video?: boolean;
  readonly progress?: (line: string) => void;
}

export interface PassJournal {
  readonly kind: 'neural-pass-run';
  readonly version: 1;
  readonly id: string;
  readonly adapter: AdapterInfo;
  readonly pack: { readonly dir: string; readonly engine: string; readonly contentHash: string; readonly frames: number; readonly width: number; readonly height: number; readonly reads: ShapeNumbers['reads'] };
  readonly seed: number;
  readonly fps: number;
  readonly model: string;
  readonly notes: readonly string[];
  /** What the job cost, as the model reported it (`Cost`); null for a model that runs on this machine. */
  readonly cost: Cost | null;
  readonly wallTimeS: { readonly run: number; readonly gates: number; readonly total: number };
  readonly files: { readonly frames: string; readonly video: string | null; readonly gateView: string };
  /** The two gates as they answered (the shape gate with every frame's reading). */
  readonly gates: { readonly shape: GateResult; readonly flicker: GateResult };
  readonly pass: boolean;
  /** What a scene keeps of the run (`contract.ts`): `neuralPassOf` reads it back. */
  readonly record: NeuralRun;
}

const seconds = (ms: number): number => Math.round(ms / 100) / 10;
const RUN_ID = /^[a-z0-9][a-z0-9_-]{0,63}$/;

/** The flicker gate over a folder of PNG frames: each frame's mean, peak and change of luma, as the gate reads a film's. */
export async function flickerOfFrames(dir: string, fps: number): Promise<GateResult> {
  return flickerOfFiles(await pngFilesOf(dir), fps);
}

/** The flicker gate over PNG frames given one by one, in the clip's order (frames of several folders: a steered clip's prefix and a trial). */
export async function flickerOfFiles(files: readonly string[], fps: number): Promise<GateResult> {
  const t: number[] = [];
  const yavg: number[] = [];
  const ymax: number[] = [];
  const ydif: number[] = [];
  let prev: Uint8Array | null = null;
  for (let i = 0; i < files.length; i += 1) {
    const luma = lumaOf(decodePng(await readFile(files[i]!)));
    let sum = 0;
    let max = 0;
    let dif = 0;
    for (let p = 0; p < luma.length; p += 1) {
      sum += luma[p]!;
      if (luma[p]! > max) max = luma[p]!;
      if (prev) dif += Math.abs(luma[p]! - prev[p]!);
    }
    t.push(i / fps);
    yavg.push(sum / luma.length);
    ymax.push(max);
    ydif.push(prev ? dif / luma.length : 0);
    prev = luma;
  }
  return gateFlicker({ t, yavg, ymax, ydif }, fps);
}

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** The shape gate's answer as the record keeps it. */
export function shapeNumbersOf(gate: GateResult, bar: number, ownMargin: number | null, reads: ShapeNumbers['reads']): ShapeNumbers {
  const d = gate.data as Record<string, unknown>;
  const frames = num(d['frames']);
  const failed = num(d['failedFrames']);
  if (frames === null || frames === 0 || failed === null) throw new Error(`the shape gate read no frames: ${gate.measured}`);
  const relative = ownMargin === null ? null : num(d['failedFramesRelative']);
  if (ownMargin !== null && relative === null) throw new Error('the shape gate was asked for the bar against the pack\'s own reading and did not give it');
  // a reading the gate did not give is not a zero (a correlation of 0 is a measured picture that does not follow the pack): the record's
  // numbers are plain numbers (the spec's ShapeNumbers), so a missing one is an error naming it, not a value
  const worst = num(d['worstCorrelation']);
  const worstAt = num(d['worstFrame']);
  const median = num(d['medianCorrelation']);
  const missing = [worst === null ? 'worstCorrelation' : '', worstAt === null ? 'worstFrame' : '', median === null ? 'medianCorrelation' : ''].filter(Boolean);
  if (missing.length > 0) throw new Error(`the shape gate did not give ${missing.join(', ')}: not measured, and not recorded as 0 (${gate.measured})`);
  return {
    status: gate.status === 'PASS' ? 'PASS' : 'FAIL',
    frames,
    bar,
    ownMargin,
    failedFrames: failed,
    failedFramesRelative: relative,
    worstCorrelation: worst!,
    worstFrame: worstAt!,
    medianCorrelation: median!,
    reads,
  };
}

/**
 * Frames under the gate's bar first (0.65: what the gate judges by), then, when the readings hold it, frames under the relative bar
 * (each frame held to the lower of the gate's bar and the pack's own reading of that frame less the margin), named so. Summed over
 * the readings given, as one table row reads several runs.
 */
export function underText(shapes: readonly Pick<ShapeNumbers, 'frames' | 'bar' | 'failedFrames' | 'failedFramesRelative'>[]): string {
  const frames = shapes.reduce((n, s) => n + s.frames, 0);
  const gate = shapes.reduce((n, s) => n + s.failedFrames, 0);
  const bars = [...new Set(shapes.map((s) => s.bar.toFixed(2)))].join(' / ');
  const out = `${gate}/${frames} under ${bars}`;
  if (shapes.every((s) => s.failedFramesRelative === null)) return out;
  const relative = shapes.reduce((n, s) => n + (s.failedFramesRelative ?? s.failedFrames), 0);
  return `${out} · ${relative}/${frames} (relative bar)`;
}

export function skyNumbersOf(sky: unknown): SkyNumbers | undefined {
  if (!sky || typeof sky !== 'object') return undefined;
  const s = sky as Record<string, unknown>;
  return { framesRead: num(s['framesRead']) ?? 0, medianShare: num(s['medianShare']), worstShare: num(s['worstShare']), worstFrame: num(s['worstFrame']), framesOver: num(s['framesOver']) ?? 0 };
}

export function flickerNumbersOf(gate: GateResult): FlickerNumbers {
  const d = (gate.data ?? {}) as Record<string, unknown>;
  const status = gate.status === 'PASS' || gate.status === 'SKIP' ? gate.status : 'FAIL';
  return { status, windows: num(d['windows']) ?? 0, flickeringWindows: num(d['flickeringWindows']) ?? 0, strongestLevels: num(d['strongestLevels']) ?? 0, pops: num(d['pops']) ?? 0 };
}

/** Runs the pass once: pack, adapter, checks, journal. Throws on a broken pack or a failed adapter; a failed check is a journal that says so. */
export async function runPass(opts: PassOptions): Promise<PassJournal> {
  const t0 = Date.now();
  const say = opts.progress ?? (() => undefined);
  const out = resolve(opts.out);
  const runId = opts.runId ?? `${opts.adapter}-s${opts.seed}`;
  if (!RUN_ID.test(runId)) throw new Error(`the run id is short and lower-case (letters, digits, - and _), got "${runId}"`);
  if (!Number.isInteger(opts.seed) || opts.seed < 0) throw new Error(`the seed is a whole number, 0 or more, got ${opts.seed}`);
  const fps = opts.fps ?? PASS_FPS;
  if (!(fps > 0)) throw new Error(`fps is a number over 0, got ${fps}`);
  const bar = opts.minCorrelation ?? DEFAULTS.shapeCorrMin;
  const ownMargin = opts.ownMargin === undefined ? DEFAULTS.shapeOwnMargin : opts.ownMargin;
  if (ownMargin !== null && !(ownMargin >= 0 && ownMargin <= 1)) throw new Error(`the own margin is a number from 0 to 1, or null, got ${ownMargin}`);

  const pack = await readControlPack(opts.pack);
  say(`pack: ${pack.engine}, ${pack.written.length} frames at ${pack.width}x${pack.height}, ${pack.reads === 'masks' ? 'no depth: the shape gate reads the outlines of the masks' : 'depth and masks'}`);
  const adapter = await adapterOf(opts.adapter, opts.adapterConfig ?? {});
  const info = adapter.describe();
  say(`adapter: ${info.id} (${info.what})`);

  await mkdir(out, { recursive: true });
  const framesDir = join(out, 'frames');
  await rm(framesDir, { recursive: true, force: true });
  await mkdir(framesDir, { recursive: true });
  const ends = { ...(opts.firstFrame !== undefined ? { firstFrame: opts.firstFrame } : {}), ...(opts.lastFrame !== undefined ? { lastFrame: opts.lastFrame } : {}) };
  const result = await adapter.run(pack, { out: join(out, 'adapter'), seed: opts.seed, fps, ...(opts.prompt !== undefined ? { prompt: opts.prompt } : {}), ...ends, progress: say });
  if (result.frames.length !== pack.written.length) throw new Error(`the adapter gave back ${result.frames.length} frames, the pack has ${pack.written.length}`);
  for (let i = 0; i < result.frames.length; i += 1) await writeFile(join(framesDir, frameName(i)), result.frames[i]!);
  const tRun = Date.now();

  const view = await gateView(pack, join(out, 'gate-pack'));
  const thresholds = { ...DEFAULTS, shapeCorrMin: bar, ...(ownMargin !== null ? { shapeOwnMargin: ownMargin } : {}) };
  const shape = await checkShape(framesDir, view, { thresholds, own: ownMargin !== null, sky: true });
  const flicker = await flickerOfFrames(framesDir, fps);
  const tGates = Date.now();

  let video: string | null = null;
  if (opts.video !== false) {
    await encodeFramesToMp4(join(framesDir, 'f%04d.png'), fps, join(out, 'output.mp4'));
    video = 'output.mp4';
  }
  const record: NeuralRun = {
    id: runId,
    model: result.model,
    seed: opts.seed,
    video: video ?? 'frames/',
    gates: {
      shape: shapeNumbersOf(shape, bar, ownMargin, pack.reads),
      ...(skyNumbersOf((shape.data as Record<string, unknown>)['sky']) ? { sky: skyNumbersOf((shape.data as Record<string, unknown>)['sky'])! } : {}),
      flicker: flickerNumbersOf(flicker),
    },
  };
  const journal: PassJournal = {
    kind: 'neural-pass-run',
    version: 1,
    id: runId,
    adapter: info,
    pack: { dir: pack.dir, engine: pack.engine, contentHash: pack.contentHash, frames: pack.written.length, width: pack.width, height: pack.height, reads: pack.reads },
    seed: opts.seed,
    fps,
    model: result.model,
    notes: result.notes,
    cost: result.cost,
    wallTimeS: { run: seconds(tRun - t0), gates: seconds(tGates - tRun), total: seconds(Date.now() - t0) },
    files: { frames: 'frames/', video, gateView: view === pack.dir ? pack.dir : 'gate-pack/' },
    gates: { shape, flicker },
    pass: record.gates.shape.status === 'PASS' && record.gates.flicker?.status !== 'FAIL',
    record,
  };
  await writeFile(join(out, 'run.json'), `${JSON.stringify(journal, null, 2)}\n`);
  return journal;
}

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

/**
 * The record of one run, from its folder: the journal of a pass (`run.json`), or the report of a `neural:run` (`report.json`, which every
 * live run of this chapter has). From a report, the shape and sky numbers are its gate's; the flicker gate is read from its frames when the
 * folder still has them (a report has no flicker reading of its own), else left out. `id` defaults to the folder's name, `video` to the
 * run's own file; give `video` an address to keep a public one instead.
 */
export async function neuralPassOf(runDir: string, opts: { readonly id?: string; readonly video?: string; readonly fps?: number } = {}): Promise<NeuralRun> {
  const dir = resolve(runDir);
  const pick = <T extends NeuralRun>(r: T): NeuralRun => ({ ...r, ...(opts.id !== undefined ? { id: opts.id } : {}), ...(opts.video !== undefined ? { video: opts.video } : {}) });
  if (await exists(join(dir, 'run.json'))) {
    const j = JSON.parse(await readFile(join(dir, 'run.json'), 'utf8')) as Partial<PassJournal>;
    if (j.kind !== 'neural-pass-run' || !j.record) throw new Error(`${dir}/run.json is not the journal of a neural pass`);
    return pick(j.record);
  }
  if (!(await exists(join(dir, 'report.json')))) throw new Error(`${dir} has neither run.json (a pass) nor report.json (a neural:run)`);
  const r = JSON.parse(await readFile(join(dir, 'report.json'), 'utf8')) as {
    kind?: string; seed?: number; request?: { fps?: number; model?: { id?: string } };
    gate?: { status?: string; minCorrelation?: number; ownMargin?: number | null; failedFrames?: number | null; failedFramesRelative?: number | null; worstCorrelation?: number | null; worstFrame?: number | null; medianCorrelation?: number | null; correlations?: number[]; sky?: unknown };
    files?: { film?: string; frames?: string };
  };
  if (r.kind !== 'neural-run' || !r.gate) throw new Error(`${dir}/report.json is not the report of a neural:run`);
  const g = r.gate;
  const frames = g.correlations?.length ?? 0;
  if (frames === 0 || typeof g.failedFrames !== 'number') throw new Error(`${dir}: the run's gate read no frames`);
  const ownMargin = typeof g.ownMargin === 'number' ? g.ownMargin : null;
  const missing = (['worstCorrelation', 'worstFrame', 'medianCorrelation'] as const).filter((k) => typeof g[k] !== 'number' || !Number.isFinite(g[k]));
  if (missing.length > 0) throw new Error(`${dir}: the run's gate has no ${missing.join(', ')}: not measured, and not recorded as 0`);
  const shape: ShapeNumbers = {
    status: g.status === 'PASS' ? 'PASS' : 'FAIL',
    frames,
    bar: g.minCorrelation ?? DEFAULTS.shapeCorrMin,
    ownMargin,
    failedFrames: g.failedFrames,
    failedFramesRelative: ownMargin === null ? null : (g.failedFramesRelative ?? null),
    worstCorrelation: g.worstCorrelation!,
    worstFrame: g.worstFrame!,
    medianCorrelation: g.medianCorrelation!,
    reads: 'depth+masks',
  };
  const framesDir = join(dir, r.files?.frames ?? 'frames/');
  const flicker = (await exists(framesDir)) && (await pngFilesOf(framesDir)).length > 0 ? flickerNumbersOf(await flickerOfFrames(framesDir, opts.fps ?? r.request?.fps ?? PASS_FPS)) : undefined;
  const sky = skyNumbersOf(g.sky);
  return pick({
    id: basename(dir).toLowerCase(),
    model: r.request?.model?.id ?? 'unknown',
    seed: r.seed ?? 0,
    video: r.files?.film ?? 'output.mp4',
    gates: { shape, ...(sky ? { sky } : {}), ...(flicker ? { flicker } : {}) },
  });
}
