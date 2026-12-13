/**
 * Where the shape gate's bar comes from, as a command: the gate is held to pictures that need no model, made from the pack's own
 * frames, over the whole clip of a request. `pnpm --filter @masia-media-lab/neural controls --out <dir>` renders the pack for a seed
 * and for the next seed (reused if already in <dir>), builds the controls (clips.ts), scores each with the gate and prints, per control,
 * the lowest, median and highest frame correlation, how many frames fall under the bar, and the same for the first part of the flight,
 * where the gate has something to say (the whole city on dark sky reads the same whatever geometry is under it: see the README).
 *
 * Use it to see what a bar means at a size and length the tests do not run, or after a live run, to put the model's numbers beside these.
 */
import { writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import { DEFAULTS, readPack, scoreClip, type Thresholds } from '@masia-media-lab/gates';
import type { Rgba } from '@masia-media-lab/gen';
import { beautyOf, mirrored, mush, regraded, shifted, writeClip } from './clips.ts';
import { prepare } from './prepare.ts';

export interface ControlClip {
  readonly name: string;
  readonly frames: readonly Rgba[];
}

/** The pictures a model's output could be, without a model. `foreign` is the beauty frames of another seed's pack, same flight frames. */
export function controlClips(own: readonly Rgba[], foreign: readonly Rgba[]): ControlClip[] {
  return [
    { name: 'own', frames: own },
    { name: 'regrade', frames: own.map((f, k) => regraded(f, 100 + k)) },
    { name: 'other-seed', frames: foreign },
    { name: 'shift-6px', frames: own.map((f) => shifted(f, 6)) },
    { name: 'shift-12px', frames: own.map((f) => shifted(f, 12)) },
    { name: 'shift-24px', frames: own.map((f) => shifted(f, 24)) },
    { name: 'mirror', frames: own.map(mirrored) },
    { name: 'mush', frames: own.map((f) => mush(f, 12)) },
  ];
}

export interface ControlReading {
  readonly name: string;
  /** The gate's correlation per frame, with the flight frame it answers. */
  readonly frames: readonly { readonly frame: number; readonly correlation: number }[];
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
  const earlyText = early.length > 0 ? `; flight frames <= ${EARLY_FLIGHT_FRAME}: min ${f3(Math.min(...early))} median ${f3(quantile(early, 0.5))} max ${f3(Math.max(...early))}, under the bar ${under(early)}` : '';
  return `${reading.name.padEnd(11)} min ${f3(worst.correlation)} (flight frame ${worst.frame}) median ${f3(quantile(all, 0.5))} max ${f3(Math.max(...all))}; under the bar ${under(all)}${earlyText}`;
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
  const clips = controlClips(await beautyOf(own.packDir, own.indexes), await beautyOf(other.packDir, other.indexes));
  const readings: ControlReading[] = [];
  for (const clip of clips) {
    say(`scoring the control '${clip.name}'`);
    const dir = await writeClip(join(out, 'controls', clip.name), clip.frames);
    const scored = await scoreClip({ kind: 'dir', path: dir }, pack, opts.thresholds ? { thresholds: opts.thresholds } : {});
    if (scored.mismatch) throw new Error(`control '${clip.name}': ${scored.mismatch}`);
    readings.push({ name: clip.name, frames: scored.frames.map((f) => ({ frame: f.frame, correlation: f.correlation })) });
  }
  return readings;
}

const USAGE = `controls --out <dir> [--seed 1] [--frames 81] [--size 1280x704] [--fps 16] [--stride n] [--min-correlation x]

Renders the control pack for the seed and the next seed, makes controls from the pack's own beauty frames (itself, regraded, the other seed,
shifted 6, 12 and 24 px, mirrored, blurred to mush), scores each with the shape gate and prints each one's frame correlations against the bar.`;

export async function main(argv: readonly string[], out: (line: string) => void = console.log, err: (line: string) => void = console.error): Promise<number> {
  try {
    const { values } = parseArgs({
      args: argv[0] === '--' ? argv.slice(1) : [...argv],
      options: { out: { type: 'string' }, seed: { type: 'string' }, frames: { type: 'string' }, size: { type: 'string' }, fps: { type: 'string' }, stride: { type: 'string' }, 'min-correlation': { type: 'string' }, help: { type: 'boolean', short: 'h' } },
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
    const readings = await measureControls({
      out: values.out, seed: Number(values.seed ?? 1), frames: Number(values.frames ?? 81), width: size ? Number(size[1]) : 1280, height: size ? Number(size[2]) : 704,
      fps: Number(values.fps ?? 16), ...(values.stride !== undefined ? { stride: Number(values.stride) } : {}), thresholds: { ...DEFAULTS, shapeCorrMin: bar }, progress: (line) => err(`... ${line}`),
    });
    out(`the bar: ${bar}`);
    const lines = readings.map((r) => describeReading(r, bar));
    for (const line of lines) out(line);
    await writeFile(join(resolve(values.out), 'controls.txt'), `the bar: ${bar}\n${lines.join('\n')}\n${readings.map((r) => `${r.name}: ${r.frames.map((f) => `${f.frame}:${f.correlation.toFixed(3)}`).join(' ')}`).join('\n')}\n`);
    return 0;
  } catch (error) {
    err(`controls: ${(error as Error).message}\n\n${USAGE}`);
    return 2;
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) process.exitCode = await main(process.argv.slice(2));
