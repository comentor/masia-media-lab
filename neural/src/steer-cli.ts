/**
 * `pnpm --filter @masia-media-lab/neural steer -- <command>`: steer a clip step by step, try N takes of each step, keep the best and go on
 * (STEER.md); and measure the drift a step at a time against one shot (`record`, `table`, `sheet`).
 *
 * Exit code: 0 done (for `step`, the step is locked), 1 a step the gates left open, 2 the command was used wrongly or refused.
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import { type AdapterConfig, type Cost } from './adapter.ts';
import { writeTableInto } from './bench.ts';
import { withoutLeadingDashes } from './cli.ts';
import { pickSteer, planSteer, readSteer, runSteerStep, steerStatusOf, stitchSteer, type Stale } from './steer-board.ts';
import { isMode, steerRecordOf, steerRecords, steerSheet, steerTable, STEER_TABLE_END, STEER_TABLE_START, writeRecord } from './steer-drift.ts';
import type { SteerFloor } from './steer.ts';

export const STEER_USAGE = `steer -- <command> [--dir <board>] [options]

  plan <pack> --step <frames>       steps of that many new frames over a control pack; again: keep what still holds
      [--trials <n>] [--floor <shape,seam> | --no-floor] [--fps <n>] [--model <id>] [--prompt <text>] [--control-pack <artifact id>]
  step --adapter <id>               the next step that is not locked: N trials from the locked frame, the gates lock the best
      [--trials <n>] [--seed <n>] [--prompt <text>] [--set key=value] [--shift-px <n>] [--shift-frames <i,j>] [--shift-seeds <a,b>] [--json]
  pick <step> <trial>               a person's pick over the gates: the step is locked on it, the steps after it lose their lock
  status [--json]                   the steps: places, trials, what is picked and by whom, what can run, what went stale and why
  stitch [--out <dir>] [--video]    the locked steps as one clip, each shared frame once

  record --scene <name> --mode <one-shot|steps|picked> --pack <dir> --step <frames> --label <model> --adapter <id> --out <dir>
      [--frames <dir> --bench <bench.json> --arm with]   one shot: its frames and its bench record
      [--dir <board>]                                     a steered clip: its board (every step locked)
      [--fps <n>] [--work <dir>] [--where provider]
  table [--records <dir>] [--into <README.md>]          the drift table from every steer.json under a folder
  sheet --pack <dir> --step <frames> --row <label=frames dir> ... --out <file.jpg>   the last frame of each step, a row a clip

  --dir <board>   the board's folder (default ./steer); steer.json is in it`;

class UsageError extends Error {}

const int = (v: string | undefined, name: string, min = 0): number | undefined => {
  if (v === undefined) return undefined;
  const n = Number(v);
  if (!Number.isInteger(n) || n < min) throw new UsageError(`${name} is a whole number, ${min} or more, got '${v}'`);
  return n;
};
const real = (v: string | undefined, name: string): number | undefined => {
  if (v === undefined) return undefined;
  const n = Number(v);
  if (!Number.isFinite(n)) throw new UsageError(`${name} is a number, got '${v}'`);
  return n;
};
const staleText = (stale: Stale): string => (stale.length === 0 ? 'nothing went stale' : `stale: ${stale.map((s) => `${s.id} (${s.reasons.join('; ')})`).join(', ')}`);

export async function steerMain(argv: readonly string[], out: (line: string) => void = console.log, err: (line: string) => void = console.error): Promise<number> {
  let values;
  let positionals: string[];
  try {
    ({ values, positionals } = parseArgs({
      args: withoutLeadingDashes(argv),
      allowPositionals: true,
      options: {
        dir: { type: 'string' }, step: { type: 'string' }, trials: { type: 'string' }, floor: { type: 'string' }, 'no-floor': { type: 'boolean' },
        fps: { type: 'string' }, model: { type: 'string' }, prompt: { type: 'string' }, 'control-pack': { type: 'string' },
        adapter: { type: 'string' }, seed: { type: 'string' }, set: { type: 'string', multiple: true },
        'shift-px': { type: 'string' }, 'shift-frames': { type: 'string' }, 'shift-seeds': { type: 'string' }, grain: { type: 'string' },
        json: { type: 'boolean' }, out: { type: 'string' }, video: { type: 'boolean' },
        scene: { type: 'string' }, mode: { type: 'string' }, pack: { type: 'string' }, label: { type: 'string' }, frames: { type: 'string' }, bench: { type: 'string' },
        arm: { type: 'string' }, work: { type: 'string' }, where: { type: 'string' }, records: { type: 'string' }, into: { type: 'string' }, row: { type: 'string', multiple: true },
        help: { type: 'boolean', short: 'h' },
      },
    }));
  } catch (error) {
    err(`${(error as Error).message}\n\n${STEER_USAGE}`);
    return 2;
  }
  const [command, a1, a2] = positionals;
  if (values.help || command === undefined) {
    (values.help ? out : err)(STEER_USAGE);
    return values.help ? 0 : 2;
  }
  const dir = values.dir ?? 'steer';
  const config = (): AdapterConfig => {
    const c: Record<string, string | number | boolean> = {};
    for (const kv of values.set ?? []) {
      const at = kv.indexOf('=');
      if (at < 1) throw new UsageError(`--set takes key=value, got '${kv}'`);
      c[kv.slice(0, at)] = kv.slice(at + 1);
    }
    const shift = real(values['shift-px'], '--shift-px');
    if (shift !== undefined) c['shiftPx'] = shift;
    if (values['shift-frames'] !== undefined) c['shiftFrames'] = values['shift-frames'];
    if (values['shift-seeds'] !== undefined) c['shiftSeeds'] = values['shift-seeds'];
    const grain = real(values.grain, '--grain');
    if (grain !== undefined) c['grain'] = grain;
    return c;
  };
  const need = (v: string | undefined, what: string): string => {
    if (v === undefined || v === '') throw new UsageError(`${command} needs ${what}`);
    return v;
  };
  const floorOf = (): SteerFloor | null | undefined => {
    if (values['no-floor']) return null;
    if (values.floor === undefined) return undefined;
    const [s, m] = values.floor.split(',').map((x) => Number(x.trim()));
    if (!Number.isFinite(s) || !Number.isFinite(m)) throw new UsageError(`--floor is the shape median and the seam in levels, as 0.5,6; got '${values.floor}'`);
    return { minShape: s!, maxSeam: m! };
  };
  try {
    switch (command) {
      case 'plan': {
        const step = int(values.step, '--step', 1);
        const trials = int(values.trials, '--trials', 1);
        const fps = real(values.fps, '--fps');
        const floor = floorOf();
        const r = await planSteer(dir, {
          pack: need(a1, 'the control pack\'s folder'), ...(step !== undefined ? { step } : {}), ...(trials !== undefined ? { trials } : {}), ...(floor !== undefined ? { floor } : {}),
          ...(fps !== undefined ? { fps } : {}), ...(values.model !== undefined ? { model: values.model } : {}), ...(values.prompt !== undefined ? { prompt: values.prompt } : {}),
          ...(values['control-pack'] !== undefined ? { controlPack: values['control-pack'] } : {}),
        });
        out(staleText(r.stale.filter((s) => s.reasons[0] !== 'a new step')));
        out(steerStatusOf(r.board));
        return 0;
      }
      case 'step': {
        const trials = int(values.trials, '--trials', 1);
        const seed = int(values.seed, '--seed');
        const r = await runSteerStep(dir, {
          adapter: need(values.adapter, '--adapter <id> (a video model that says how it takes steps)'), config: config(),
          ...(trials !== undefined ? { trials } : {}), ...(seed !== undefined ? { seed } : {}), ...(values.prompt !== undefined ? { prompt: values.prompt } : {}),
          progress: values.json ? () => undefined : out,
        });
        if (values.json) {
          out(JSON.stringify({ step: r.step.id, trials: r.trials, picked: r.picked, reasons: r.reasons }, null, 2));
          return r.picked === null ? 1 : 0;
        }
        if (r.stale.length > 0) out(staleText(r.stale));
        out(r.picked === null ? `${r.step.id} stays open: ${r.reasons.join('; ')}` : `${r.step.id}: the gates locked ${r.picked}`);
        return r.picked === null ? 1 : 0;
      }
      case 'pick': {
        const r = await pickSteer(dir, need(a1, 'a step id'), need(a2, 'a trial id'));
        out(`${a1}: locked on ${a2} by hand; ${staleText(r.stale.filter((s) => s.id !== a1))}`);
        return 0;
      }
      case 'status': {
        const board = await readSteer(dir);
        out(values.json ? JSON.stringify(board.track, null, 2) : steerStatusOf(board));
        return 0;
      }
      case 'stitch': {
        const r = await stitchSteer(dir, { ...(values.out !== undefined ? { out: values.out } : {}), ...(values.video ? { video: true } : {}) });
        out(`stitched ${r.frames} of ${r.of} frames from ${r.steps.map((s) => `${s.id}/${s.trial} (${s.by})`).join(' + ')}${r.complete ? '' : ': not every step is locked yet'}`);
        out(`frames in ${r.dir}/frames${r.video ? `; ${r.video}` : ''}`);
        return 0;
      }
      case 'record': {
        const mode = need(values.mode, '--mode (one-shot, steps or picked)');
        if (!isMode(mode)) throw new UsageError(`--mode is one-shot, steps or picked, got '${mode}'`);
        const fps = real(values.fps, '--fps') ?? 16;
        const stepFrames = int(values.step, '--step', 1);
        if (stepFrames === undefined) throw new UsageError('record needs --step <frames>');
        const outDir = need(values.out, '--out <the record\'s folder>');
        let oneShot;
        if (mode === 'one-shot') {
          const bench = JSON.parse(await readFile(need(values.bench, '--bench <bench.json> (the one-shot run\'s record)'), 'utf8')) as { sides: Record<string, { cost: Cost | null; wallTimeS: number; notes: string[]; model: string }>; seed: number };
          const arm = values.arm ?? 'with';
          const side = bench.sides[arm];
          if (!side) throw new UsageError(`the bench record has no "${arm}" side`);
          oneShot = { frames: need(values.frames, '--frames <the one-shot run\'s frames>'), cost: side.cost, wallTimeS: side.wallTimeS, source: `the control bench's run ${arm} control, seed ${bench.seed} (${side.model}): not made again`, notes: side.notes };
        }
        const record = await steerRecordOf({
          scene: need(values.scene, '--scene'), mode, label: need(values.label, '--label <the model>'), adapter: need(values.adapter, '--adapter'),
          where: values.where === 'provider' ? 'provider' : 'this machine', pack: need(values.pack, '--pack <the whole pack>'), stepFrames, fps,
          work: values.work ?? join(outDir, '.work'), outputDirs: [outDir], ...(oneShot ? { oneShot } : { board: dir }),
        });
        out(await writeRecord(outDir, record));
        for (const s of record.steps) out(`${s.id} (${s.places[0]}-${s.places[1]}): shape median ${s.shapeMedian}, ${s.under}/${s.frames} under; seam ${s.seam ?? '-'} (motion ${s.motion})${s.trial ? `; ${s.trial.id} by ${s.trial.by} of ${s.trial.of}` : ''}`);
        return 0;
      }
      case 'table': {
        const records = (await steerRecords(values.records ?? 'steer')).map((r) => r.record);
        const table = steerTable(records);
        if (values.into !== undefined) {
          await writeTableInto(values.into, table, { start: STEER_TABLE_START, end: STEER_TABLE_END });
          out(`${values.into}: the table of ${records.length} records`);
        } else out(table);
        return 0;
      }
      case 'sheet': {
        const stepFrames = int(values.step, '--step', 1);
        if (stepFrames === undefined) throw new UsageError('sheet needs --step <frames>');
        const rows = (values.row ?? []).map((r) => {
          const at = r.indexOf('=');
          if (at < 1) throw new UsageError(`--row takes label=frames dir, got '${r}'`);
          return { label: r.slice(0, at), frames: r.slice(at + 1) };
        });
        out(await steerSheet(need(values.pack, '--pack'), stepFrames, rows, need(values.out, '--out <file.jpg>')));
        return 0;
      }
      default:
        throw new UsageError(`no command "${command}"`);
    }
  } catch (error) {
    err(error instanceof UsageError ? `${error.message}\n\n${STEER_USAGE}` : `steer: ${(error as Error).message}`);
    return 2;
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) process.exitCode = await steerMain(process.argv.slice(2));
