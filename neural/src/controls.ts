/**
 * Where the shape gate's bar comes from, as a command: the gate is held to pictures that need no model, made from the pack's own
 * frames, over the whole clip of a request. `pnpm --filter @masia-media-lab/neural controls --out <dir>` renders the pack for a seed
 * and for the next seed (reused if already in <dir>), builds the controls (clips.ts), scores each with the gate and prints, per control,
 * the lowest, median and highest frame correlation, how many frames fall under the bar (and under the bar against the pack's own reading, the
 * gate's rule in a run, `gates/README.md`), and the same for the first part of the flight,
 * where the gate has something to say (the whole city on dark sky reads the same whatever geometry is under it: see the README).
 *
 * Use it to see what a bar means at a size and length the tests do not run, or after a live run, to put the model's numbers beside these.
 */
import { writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import { barFor, DEFAULTS, packTruth, readPack, scoreClip, type Thresholds } from '@masia-media-lab/gates';
import type { Rgba } from '@masia-media-lab/gen';
import { beautyOf, edgeRender, filmFrames, mirrored, mush, regraded, shifted, writeClip } from './clips.ts';
import { prepare } from './prepare.ts';
import { BODY_MIN_PX } from './run.ts';

export interface ControlClip {
  readonly name: string;
  readonly frames: readonly Rgba[];
}

/** Pictures that are not a restyle at all but hold the pack's answer: what the model is handed, and the answer itself drawn. */
export interface PassThrough {
  /** The control video as it decodes, one frame per frame of the clip. */
  readonly controlVideo: readonly Rgba[];
  /** The geometry edges of every frame, drawn white on black (clips.ts `edgeRender`). */
  readonly geometry: readonly Rgba[];
}

/**
 * The pictures a model's output could be, without a model. `foreign` is the beauty frames of another seed's pack, same flight frames.
 * `passThrough` adds the two a gate that reads the pack's geometry cannot tell from a restyle: the control video itself, and the geometry's edges drawn.
 */
export function controlClips(own: readonly Rgba[], foreign: readonly Rgba[], passThrough?: PassThrough): ControlClip[] {
  return [
    { name: 'own', frames: own },
    { name: 'regrade', frames: own.map((f, k) => regraded(f, 100 + k)) },
    { name: 'other-seed', frames: foreign },
    { name: 'shift-6px', frames: own.map((f) => shifted(f, 6)) },
    { name: 'shift-12px', frames: own.map((f) => shifted(f, 12)) },
    { name: 'shift-24px', frames: own.map((f) => shifted(f, 24)) },
    { name: 'mirror', frames: own.map(mirrored) },
    { name: 'mush', frames: own.map((f) => mush(f, 12)) },
    ...(passThrough ? [{ name: 'control-video', frames: passThrough.controlVideo }, { name: 'geometry-edges', frames: passThrough.geometry }] : []),
  ];
}

export interface ControlReading {
  readonly name: string;
  /**
   * The gate's correlation per frame, with the flight frame it answers and, when the pack's own reading was taken, the bar the frame is judged at
   * under the rule (the lower of the bar and that reading less the margin).
   */
  readonly frames: readonly { readonly frame: number; readonly correlation: number; readonly bar?: number }[];
  /** The two readings that are not judged (gates/README.md), when they were asked for: the median edge-strength ratio, and the bodies kept. */
  readonly extras?: { readonly strengthMedian: number; readonly strengthLowest: number; readonly bodiesSeen: number; readonly bodiesKept: number; readonly bodiesKeptWorstFrame: number };
}

const quantile = (values: readonly number[], p: number): number => [...values].sort((a, b) => a - b)[Math.min(values.length - 1, Math.floor(p * values.length))]!;

/** Flight frames up to and including this one are the "early" part: the clip's frames that can tell right geometry from wrong. */
export const EARLY_FLIGHT_FRAME = 120;

export function describeReading(reading: ControlReading, bar: number): string {
  const all = reading.frames.map((f) => f.correlation);
  const early = reading.frames.filter((f) => f.frame <= EARLY_FLIGHT_FRAME).map((f) => f.correlation);
  const worst = reading.frames.reduce((a, b) => (b.correlation < a.correlation ? b : a));
  const f3 = (v: number): string => v.toFixed(3);
  const under = (v: readonly number[]): string => `${v.filter((c) => c < bar).length}/${v.length}`;
  const ruled = reading.frames.every((f) => f.bar !== undefined);
  const underRule = ruled ? `; under the pack's own bar ${reading.frames.filter((f) => !(f.correlation >= f.bar!)).length}/${reading.frames.length}` : '';
  const earlyText = early.length > 0 ? `; flight frames <= ${EARLY_FLIGHT_FRAME}: min ${f3(Math.min(...early))} median ${f3(quantile(early, 0.5))} max ${f3(Math.max(...early))}, under the bar ${under(early)}` : '';
  const e = reading.extras;
  const extraText = e ? `; edge strength median ${f3(e.strengthMedian)} lowest ${f3(e.strengthLowest)}; bodies of ${BODY_MIN_PX} px or more kept ${e.bodiesKept}/${e.bodiesSeen} (the fewest in one frame ${f3(e.bodiesKeptWorstFrame)} of its bodies)` : '';
  return `${reading.name.padEnd(14)} min ${f3(worst.correlation)} (flight frame ${worst.frame}) median ${f3(quantile(all, 0.5))} max ${f3(Math.max(...all))}; under the bar ${under(all)}${underRule}${earlyText}${extraText}`;
}

export interface MeasureOptions {
  readonly out: string;
  readonly seed: number;
  readonly frames: number;
  readonly width: number;
  readonly height: number;
  readonly fps: number;
  readonly stride?: number;
  readonly thresholds?: Thresholds;
  readonly progress?: (line: string) => void;
}

export async function measureControls(opts: MeasureOptions): Promise<ControlReading[]> {
  const say = opts.progress ?? (() => undefined);
  const out = resolve(opts.out);
  const shared = { frames: opts.frames, width: opts.width, height: opts.height, fps: opts.fps, reuse: true, ...(opts.stride !== undefined ? { stride: opts.stride } : {}), progress: say };
  const own = await prepare({ ...shared, seed: opts.seed, out: join(out, `seed${opts.seed}`) });
  const other = await prepare({ ...shared, seed: opts.seed + 1, out: join(out, `seed${opts.seed + 1}`) });
  const pack = await readPack(own.packDir);
  const truths = await Promise.all(own.indexes.map((i) => packTruth(pack, i, opts.thresholds)));
  const passThrough: PassThrough = {
    controlVideo: filmFrames(own.controlFile, opts.width, opts.height),
    geometry: truths.map((t) => edgeRender(t.edges, pack.width, pack.height)),
  };
  const clips = controlClips(await beautyOf(own.packDir, own.indexes), await beautyOf(other.packDir, other.indexes), passThrough);
  const readings: ControlReading[] = [];
  const th = opts.thresholds ?? DEFAULTS;
  // the pack's own reading is the first control's (the pack's beauty frames, written and read back): every other control is judged against it, frame by frame
  let ownReading: readonly number[] | undefined;
  for (const clip of clips) {
    say(`scoring the control '${clip.name}'`);
    const dir = await writeClip(join(out, 'controls', clip.name), clip.frames);
    const scored = await scoreClip({ kind: 'dir', path: dir }, pack, { ...(opts.thresholds ? { thresholds: opts.thresholds } : {}), edgeStrength: true, bodiesPx: BODY_MIN_PX });
    if (scored.mismatch) throw new Error(`control '${clip.name}': ${scored.mismatch}`);
    if (clip.name === 'own') ownReading = scored.frames.map((f) => f.correlation);
    const ratios = scored.frames.map((f) => f.strength!.ratio).sort((a, b) => a - b);
    const keptShare = scored.frames.filter((f) => f.bodies!.count > 0).map((f) => f.bodies!.kept / f.bodies!.count);
    readings.push({
      name: clip.name,
      frames: scored.frames.map((f, k) => ({ frame: f.frame, correlation: f.correlation, ...(ownReading ? { bar: barFor(ownReading[k], th) } : {}) })),
      extras: {
        strengthMedian: ratios[Math.floor(ratios.length / 2)]!, strengthLowest: ratios[0]!,
        bodiesSeen: scored.frames.reduce((n, f) => n + f.bodies!.count, 0), bodiesKept: scored.frames.reduce((n, f) => n + f.bodies!.kept, 0),
        bodiesKeptWorstFrame: keptShare.length > 0 ? Math.min(...keptShare) : 0,
      },
    });
  }
  return readings;
}

const USAGE = `controls --out <dir> [--seed 1] [--frames 81] [--size 1280x704] [--fps 16] [--stride n] [--min-correlation x] [--own-margin x]

Renders the control pack for the seed and the next seed, makes controls from the pack's own beauty frames (itself, regraded, the other seed,
shifted 6, 12 and 24 px, mirrored, blurred to mush) and two that hold the pack's answer without being a restyle (the control video as it decodes,
the geometry's edges drawn), scores each with the shape gate and prints each one's frame correlations against the bar, and the two readings the gate
does not judge (edge strength along the geometry, bodies kept). Each is also counted against the bar the gate uses in a run, the lower of --min-correlation and
the pack's own reading of the frame (the first control, 'own') less --own-margin (default ${DEFAULTS.shapeOwnMargin}).`;

export async function main(argv: readonly string[], out: (line: string) => void = console.log, err: (line: string) => void = console.error): Promise<number> {
  try {
    const { values } = parseArgs({
      args: argv[0] === '--' ? argv.slice(1) : [...argv],
      options: { out: { type: 'string' }, seed: { type: 'string' }, frames: { type: 'string' }, size: { type: 'string' }, fps: { type: 'string' }, stride: { type: 'string' }, 'min-correlation': { type: 'string' }, 'own-margin': { type: 'string' }, help: { type: 'boolean', short: 'h' } },
    });
    if (values.help) {
      out(USAGE);
      return 0;
    }
    if (!values.out) throw new Error('--out <dir> is required');
    const size = values.size ? /^(\d+)x(\d+)$/.exec(values.size) : null;
    if (values.size && !size) throw new Error(`--size wants WxH, got '${values.size}'`);
    const bar = values['min-correlation'] === undefined ? DEFAULTS.shapeCorrMin : Number(values['min-correlation']);
    if (!Number.isFinite(bar)) throw new Error(`--min-correlation wants a number, got '${values['min-correlation']}'`);
    const margin = values['own-margin'] === undefined ? DEFAULTS.shapeOwnMargin : Number(values['own-margin']);
    if (!(margin >= 0 && margin <= 1)) throw new Error(`--own-margin wants a number from 0 to 1, got '${values['own-margin']}'`);
    const readings = await measureControls({
      out: values.out, seed: Number(values.seed ?? 1), frames: Number(values.frames ?? 81), width: size ? Number(size[1]) : 1280, height: size ? Number(size[2]) : 704,
      fps: Number(values.fps ?? 16), ...(values.stride !== undefined ? { stride: Number(values.stride) } : {}), thresholds: { ...DEFAULTS, shapeCorrMin: bar, shapeOwnMargin: margin }, progress: (line) => err(`... ${line}`),
    });
    out(`the bar: ${bar}; the bar against the pack's own reading: the lower of that and its reading of the frame less ${margin}`);
    const lines = readings.map((r) => describeReading(r, bar));
    for (const line of lines) out(line);
    await writeFile(join(resolve(values.out), 'controls.txt'), `the bar: ${bar}, against the pack's own reading less ${margin}\n${lines.join('\n')}\n${readings.map((r) => `${r.name}: ${r.frames.map((f) => `${f.frame}:${f.correlation.toFixed(3)}`).join(' ')}`).join('\n')}\n`);
    return 0;
  } catch (error) {
    err(`controls: ${(error as Error).message}\n\n${USAGE}`);
    return 2;
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) process.exitCode = await main(process.argv.slice(2));
