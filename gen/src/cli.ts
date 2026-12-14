import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { resolveKey } from '@masia-media-lab/keys';
import { constantSpeed, makeSlowmoClock, planInterpolation, uniformBakeError, type SpeedLaw } from './interp.ts';
import { anchoredClipStages, readReport, type AnchorSpec, type AnchoredReport, type TakeSpec } from './pipeline.ts';
import { decodePng, encodePng } from './png.ts';
import { createLocalGpuProvider } from './providers/localGpu.ts';
import { createReplicateProvider } from './providers/replicate.ts';
import { dryRunProvider } from './providers/fake.ts';
import { Runner, StageFailed, type RunReport } from './runner.ts';
import { scoreShape } from './shape.ts';
import { ridgeFrame, shiftRgba } from './synthetic.ts';
import type { Provider } from './types.ts';

export interface Io {
  out(line: string): void;
  err(line: string): void;
}

const USAGE = `mml-gen - generation stages with a cost cap, a cache and a log

  demo  [--dir <run dir>] [--max-usd <n>]       offline walk-through: cap refusal, resume, cache, shape score
  run   <spec.json> [--dir D] [--max-usd N] [--live] [--local-dialect jobs|comfy]
                                                run an anchored-clip spec; without --live every provider is a dry run
  make-anchors [--out examples/anchors]         write three synthetic anchor PNGs the example spec points at
  plan  --source-fps 24 --frames 48 --target-fps 24 --duration 10 (--rate 0.1 | --switch S --ramp R --rate 0.1) [--cuts 12,30] [--json]
                                                which in-between instants to ask an interpolator for
  score <reference.png> <other.png> [--width 320]
                                                shape-retention score of two frames
`;

type Flags = Record<string, string | true>;

function parseArgs(argv: string[]): { positional: string[]; flags: Flags } {
  const positional: string[] = [];
  const flags: Flags = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i] as string;
    if (!a.startsWith('--')) { positional.push(a); continue; }
    const eq = a.indexOf('=');
    if (eq > 0) { flags[a.slice(2, eq)] = a.slice(eq + 1); continue; }
    const next = argv[i + 1];
    if (next !== undefined && !next.startsWith('--')) { flags[a.slice(2)] = next; i++; } else flags[a.slice(2)] = true;
  }
  return { positional, flags };
}

const num = (flags: Flags, k: string, d?: number): number => {
  const v = flags[k];
  if (v === undefined) { if (d === undefined) throw new Error(`--${k} is required`); return d; }
  const n = Number(v);
  if (typeof v !== 'string' || !Number.isFinite(n)) throw new Error(`--${k} must be a number`);
  return n;
};

const usd = (n: number) => `$${n.toFixed(3)}`;

function printRun(io: Io, report: RunReport): void {
  for (const s of report.stages) {
    const detail = s.status === 'resumed' ? 'resumed from state' : `${s.paidJobs} paid, ${s.cacheHits} cached, ${usd(s.costUsd)}`;
    io.out(`  ${s.status.padEnd(8)} ${s.id.padEnd(18)} ${detail}${s.error ? `  <- ${s.error}` : ''}`);
  }
  io.out(`  run total ${usd(report.totalUsd)}`);
}

function printScores(io: Io, r: AnchoredReport): void {
  io.out(`  shape retention (aligned >= ${r.minScore}):`);
  for (const t of r.takes) {
    io.out(`    ${t.take.padEnd(14)} min ${String(t.min).padStart(3)}  mean ${String(t.mean).padStart(5)}  ${t.verdict.padEnd(8)} [${t.anchors.map((a) => a.score.score).join(' ')}]`);
  }
  io.out(`  best take: ${r.best ?? 'none'}   passing: ${r.passing.join(', ') || 'none'}`);
}

/** The Replicate key a live run sends: REPLICATE_API_TOKEN from the environment when it is set, else the one saved in the keys file. */
export async function replicateToken(env: Readonly<Record<string, string | undefined>> = process.env): Promise<string | undefined> {
  return (await resolveKey('REPLICATE_API_TOKEN', env))?.value;
}

/** Real providers with --live; with the same prices but fake output otherwise. */
export function buildProviders(live: boolean, dialect: 'jobs' | 'comfy', token?: string): Record<string, Provider> {
  const replicate = createReplicateProvider({ live, ...(token ? { token } : {}) });
  const local = createLocalGpuProvider({ live, dialect });
  return live ? { replicate, 'local-gpu': local } : { replicate: dryRunProvider(replicate), 'local-gpu': dryRunProvider(local) };
}

interface SpecFile {
  about?: string;
  minScore?: number;
  anchors: { name: string; at: number; file: string }[];
  takes: TakeSpec[];
}

async function runSpec(io: Io, specPath: string, flags: Flags): Promise<number> {
  const spec = JSON.parse(await readFile(specPath, 'utf8')) as SpecFile;
  const live = flags['live'] === true;
  const dialect = flags['local-dialect'] === 'comfy' ? 'comfy' : 'jobs';
  const anchors: AnchorSpec[] = [];
  for (const a of spec.anchors) anchors.push({ name: a.name, at: a.at, png: new Uint8Array(await readFile(resolve(dirname(specPath), a.file))) });
  const shown = typeof flags['dir'] === 'string' ? flags['dir'] : 'gen-run';
  const dir = resolve(shown);
  const runner = await Runner.open({ dir, providers: buildProviders(live, dialect, live ? await replicateToken() : undefined), capUsd: num(flags, 'max-usd', 8), ...(spec.about ? { about: spec.about } : {}) });
  io.out(`${live ? 'LIVE' : 'dry run (no --live): real prices, fake output'} - cap ${usd(runner.cap.capUsd)} - ${shown}`);
  try {
    printRun(io, await runner.run(anchoredClipStages({ anchors, takes: spec.takes, ...(spec.minScore !== undefined ? { minScore: spec.minScore } : {}) })));
    printScores(io, await readReport(runner));
    return 0;
  } catch (err) {
    if (err instanceof StageFailed) { printRun(io, err.report); io.err(err.message); return 1; }
    throw err;
  }
}

/** Anchors are one synthetic landscape sliding 6 px: the "geography" the takes must keep. */
function demoAnchors(): AnchorSpec[] {
  const base = ridgeFrame({ width: 320, height: 180, seed: 3 });
  return [0, 0.5, 1].map((at, i) => ({ name: `a${i}`, at, png: encodePng(shiftRgba(base, 6 * at)) }));
}

async function demo(io: Io, flags: Flags): Promise<number> {
  const shown = typeof flags['dir'] === 'string' ? flags['dir'] : 'gen-demo';
  const dir = resolve(shown);
  const capStrict = num(flags, 'max-usd', 2);
  const takes: TakeSpec[] = [
    { id: 'kling-std', provider: 'replicate', model: 'kwaivgi/kling-v3-video', prompt: 'slow approach over the ridge', params: { mode: 'standard', slide: 6, drift: 0 }, seed: 11, seconds: 5 },
    { id: 'kling-pro', provider: 'replicate', model: 'kwaivgi/kling-v3-video', prompt: 'slow approach over the ridge', params: { mode: 'pro', slide: 6, drift: 0.6 }, seed: 12, seconds: 5 },
    { id: 'seedance', provider: 'replicate', model: 'bytedance/seedance-1.5-pro', prompt: 'slow approach over the ridge', params: { slide: 6, drift: 3 }, seed: 13, seconds: 5 },
  ];
  const stages = anchoredClipStages({ anchors: demoAnchors(), takes });
  const open = (capUsd: number) => Runner.open({ dir, providers: buildProviders(false, 'jobs'), capUsd, about: 'offline demo' });

  io.out(`1. first run, hard cap ${usd(capStrict)} (dry run: real prices, fake output)`);
  let runner = await open(capStrict);
  try {
    printRun(io, await runner.run(stages));
  } catch (err) {
    if (!(err instanceof StageFailed)) throw err;
    printRun(io, err.report);
    io.out(`  refused: ${err.message}`);
  }
  io.out(`2. raise the cap to ${usd(capStrict + 1)} and run again: finished stages are skipped, only the refused take is paid for`);
  runner = await open(capStrict + 1);
  printRun(io, await runner.run(stages));
  const report = await readReport(runner);
  printScores(io, report);
  io.out('3. run again: nothing is paid for');
  runner = await open(capStrict + 1);
  printRun(io, await runner.run(stages));
  io.out(`log: ${join(shown, 'generation-log.json')}   state: ${join(shown, 'state.json')}`);
  await mkdir(join(dir, 'sheets'), { recursive: true });
  for (const [name, art] of Object.entries(runner.outputsOf('score'))) {
    if (name.startsWith('sheet-')) await writeFile(join(dir, 'sheets', `${name}.png`), await runner.cache.get(art.sha256));
  }
  io.out(`evidence sheets: ${join(shown, 'sheets')}`);
  return 0;
}

async function makeAnchors(io: Io, flags: Flags): Promise<number> {
  const out = resolve(typeof flags['out'] === 'string' ? flags['out'] : 'examples/anchors');
  await mkdir(out, { recursive: true });
  const anchors = demoAnchors();
  for (const a of anchors) await writeFile(join(out, `${a.name}.png`), a.png);
  io.out(`wrote ${anchors.length} anchors to ${out}`);
  return 0;
}

function plan(io: Io, flags: Flags): number {
  const sourceFps = num(flags, 'source-fps');
  const frames = num(flags, 'frames');
  const rate = num(flags, 'rate');
  const law: SpeedLaw = flags['switch'] !== undefined
    ? makeSlowmoClock({ switchS: num(flags, 'switch'), rampS: num(flags, 'ramp', 0), rate }).sourceAt
    : constantSpeed(rate);
  const cuts = typeof flags['cuts'] === 'string' ? flags['cuts'].split(',').map(Number) : [];
  const p = planInterpolation({ source: { fps: sourceFps, frames, cuts }, targetFps: num(flags, 'target-fps'), durationS: num(flags, 'duration'), law });
  if (flags['json'] === true) { io.out(JSON.stringify(p, null, 2)); return 0; }
  io.out(`${p.frames.length} output frames: ${p.counts.exact} exact, ${p.counts.interp} interpolated, ${p.counts.hold} held at cuts`);
  io.out(`${p.requests.length} source pairs need an interpolator; first: ${p.requests.slice(0, 2).map((r) => `[${r.j},${r.j + 1}] tau ${r.taus.slice(0, 5).map((t) => t.toFixed(3)).join(' ')}${r.taus.length > 5 ? ' ...' : ''}`).join(' | ') || 'none'}`);
  for (const n of [2, 4, 10]) {
    const e = uniformBakeError(p, sourceFps, n);
    io.out(`a uniform x${n} bake would miss ${e.missed} of ${e.of} instants by up to ${e.maxMs.toFixed(2)} ms`);
  }
  return 0;
}

async function score(io: Io, positional: string[], flags: Flags): Promise<number> {
  const [a, b] = positional;
  if (!a || !b) throw new Error('score needs two PNG files');
  const s = scoreShape(decodePng(new Uint8Array(await readFile(a))), decodePng(new Uint8Array(await readFile(b))), { width: num(flags, 'width', 320) });
  io.out(JSON.stringify(s, null, 2));
  return 0;
}

export async function main(argv: string[], io: Io = { out: (l) => console.log(l), err: (l) => console.error(l) }): Promise<number> {
  const [cmd, ...rest] = argv;
  const { positional, flags } = parseArgs(rest);
  try {
    switch (cmd) {
      case 'demo': return await demo(io, flags);
      case 'run': {
        const spec = positional[0];
        if (!spec) throw new Error('run needs a spec file');
        return await runSpec(io, resolve(spec), flags);
      }
      case 'make-anchors': return await makeAnchors(io, flags);
      case 'plan': return plan(io, flags);
      case 'score': return await score(io, positional, flags);
      default: io.out(USAGE); return cmd === undefined || cmd === 'help' || cmd === '--help' ? 0 : 2;
    }
  } catch (err) {
    io.err(err instanceof Error ? err.message : String(err));
    return 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  process.exitCode = await main(process.argv.slice(2));
}
