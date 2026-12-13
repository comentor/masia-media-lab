/**
 * `pnpm --filter @masia-media-lab/neural keyframes -- <command>`: keyframes first, then video between the approved ones (KEYFRAMES.md).
 *
 * Exit code: 0 done (and for `run`, the run passed its checks), 1 a run that failed a check, 2 the command was used wrongly or refused.
 */
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import { adapterIds, type AdapterConfig } from './adapter.ts';
import { withoutLeadingDashes } from './cli.ts';
import { imageAdapterIds } from './image-adapter.ts';
import { approve, planBoard, propose, readBoard, runSegment, sheet, statusOf, stitch, type Stale } from './keyframe-board.ts';
import { demo } from './keyframes-demo.ts';

export const KEYFRAMES_USAGE = `keyframes -- <command> [--dir <board>] [options]

  plan <pack> --at <ms,ms,...>      keyframes at these times on a control pack (two or more); again: move them, keep what still holds
      [--fps <n>] [--model <id>] [--prompt <text>] [--control-pack <artifact id>]
  propose <keyframe> --adapter <id> candidates from an image model (src/adapters/image/), each read by the shape gate
      [--count <n>] [--seed <n>] [--prompt <text>] [--reopen] [--set key=value] [--shift-px <n>] [--grain <n>]
  approve <keyframe> <candidate>    lock one: the approval is its id and its picture's sha256 [--accept-failed]
  run <segment> --adapter <id>      a video model between the two approved ends (one that takes a first and a last frame)
      [--seed <n>] [--prompt <text>] [--run-id <id>] [--no-pick] [--video] [--set key=value] [--shift-px <n>] [--shift-frames <i,j>] [--grain <n>]
  status [--json]                   the keyframes, the segments, what can run, what is current, what went stale and why
  stitch [--out <dir>] [--video] [--accept-failed]   the picked runs as one clip, each seam frame once
  sheet [--out <file.png>]          the board as one picture (KEYFRAMES.md says what each row is)
  demo [--pack <dir>] [--at <ms,...>] [--fps <n>] [--video]   the whole loop on the fakes, on three drawn discs or a pack of yours
  adapters                          the image and the video models this build has

  --dir <board>   the board's folder (default ./keyframes); keyframes.json is in it`;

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
const times = (v: string | undefined): number[] | undefined =>
  v === undefined ? undefined : v.split(',').map((s) => {
    const n = Number(s.trim());
    if (!Number.isInteger(n) || n < 0) throw new UsageError(`--at lists whole milliseconds, 0 or more, got '${s}'`);
    return n;
  });
const staleText = (stale: Stale): string => (stale.length === 0 ? 'nothing went stale' : `stale: ${stale.map((s) => `${s.id} (${s.reasons.join('; ')})`).join(', ')}`);

export async function keyframesMain(argv: readonly string[], out: (line: string) => void = console.log, err: (line: string) => void = console.error): Promise<number> {
  let values;
  let positionals: string[];
  try {
    ({ values, positionals } = parseArgs({
      args: withoutLeadingDashes(argv),
      allowPositionals: true,
      options: {
        dir: { type: 'string' }, at: { type: 'string' }, fps: { type: 'string' }, model: { type: 'string' }, prompt: { type: 'string' }, 'control-pack': { type: 'string' },
        adapter: { type: 'string' }, count: { type: 'string' }, seed: { type: 'string' }, reopen: { type: 'boolean' }, set: { type: 'string', multiple: true },
        'shift-px': { type: 'string' }, 'shift-frames': { type: 'string' }, grain: { type: 'string' }, 'accept-failed': { type: 'boolean' },
        'run-id': { type: 'string' }, 'no-pick': { type: 'boolean' }, video: { type: 'boolean' }, json: { type: 'boolean' }, out: { type: 'string' }, pack: { type: 'string' },
        help: { type: 'boolean', short: 'h' },
      },
    }));
  } catch (error) {
    err(`${(error as Error).message}\n\n${KEYFRAMES_USAGE}`);
    return 2;
  }
  const [command, a1, a2] = positionals;
  if (values.help || command === undefined) {
    (values.help ? out : err)(KEYFRAMES_USAGE);
    return values.help ? 0 : 2;
  }
  const dir = values.dir ?? 'keyframes';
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
    const grain = real(values.grain, '--grain');
    if (grain !== undefined) c['grain'] = grain;
    return c;
  };
  const need = (v: string | undefined, what: string): string => {
    if (v === undefined || v === '') throw new UsageError(`${command} needs ${what}`);
    return v;
  };
  try {
    switch (command) {
      case 'plan': {
        const at = times(values.at);
        if (!at) throw new UsageError('plan needs --at <ms,ms,...>');
        const fps = real(values.fps, '--fps');
        const r = await planBoard(dir, {
          pack: need(a1, 'the control pack\'s folder'), at, ...(fps !== undefined ? { fps } : {}),
          ...(values.model !== undefined ? { model: values.model } : {}), ...(values.prompt !== undefined ? { prompt: values.prompt } : {}),
          ...(values['control-pack'] !== undefined ? { controlPack: values['control-pack'] } : {}),
        });
        if (r.added.length > 0) out(`added ${r.added.join(', ')}`);
        if (r.removed.length > 0) out(`removed ${r.removed.join(', ')}`);
        if (r.reset.length > 0) out(`the pack frame under ${r.reset.join(', ')} changed: their candidates and approval are dropped`);
        out(staleText(r.stale.filter((s) => s.reasons[0] !== 'a new segment')));
        out(statusOf(r.board));
        return 0;
      }
      case 'propose': {
        const count = int(values.count, '--count', 1);
        const seed = int(values.seed, '--seed');
        const r = await propose(dir, need(a1, 'a keyframe id'), {
          adapter: need(values.adapter, '--adapter <id> (an image model)'), config: config(), ...(count !== undefined ? { count } : {}), ...(seed !== undefined ? { seed } : {}),
          ...(values.prompt !== undefined ? { prompt: values.prompt } : {}), ...(values.reopen ? { reopen: true } : {}), progress: values.json ? () => undefined : out,
        });
        if (values.json) {
          out(JSON.stringify(r.candidates, null, 2));
          return 0;
        }
        for (const c of r.candidates) out(`${c.id}: shape ${c.gates.shape.status}, ${c.gates.shape.correlation} against a bar of ${c.gates.shape.bar} (the pack's own picture reads ${c.gates.shape.own}); ${c.image}`);
        if (values.reopen) out(staleText(r.stale));
        return 0;
      }
      case 'approve': {
        const r = await approve(dir, need(a1, 'a keyframe id'), need(a2, 'a candidate id'), { ...(values['accept-failed'] ? { acceptFailed: true } : {}) });
        out(`${a1}: approved ${a2}; ${staleText(r.stale)}`);
        return 0;
      }
      case 'run': {
        const seed = int(values.seed, '--seed');
        const r = await runSegment(dir, need(a1, 'a segment id'), {
          adapter: need(values.adapter, '--adapter <id> (a video model that takes a first and a last frame)'), config: config(), ...(seed !== undefined ? { seed } : {}),
          ...(values.prompt !== undefined ? { prompt: values.prompt } : {}), ...(values['run-id'] !== undefined ? { runId: values['run-id'] } : {}),
          ...(values['no-pick'] ? { pick: false } : {}), ...(values.video ? { video: true } : {}), progress: values.json ? () => undefined : out,
        });
        if (values.json) {
          out(JSON.stringify(r.run, null, 2));
          return r.passed ? 0 : 1;
        }
        for (const line of r.settings) out(`the segment's settings: ${line}; its earlier runs are stale`);
        const g = r.run.gates;
        out(`shape ${g.shape.status}: ${g.shape.failedFrames} of ${g.shape.frames} frames under their bar, worst ${g.shape.worstCorrelation}`);
        out(`seams: first frame ${g.seam.first.status} (mean ${g.seam.first.meanAbs}, ${(g.seam.first.bigShare * 100).toFixed(2)} % big), last frame ${g.seam.last.status} (mean ${g.seam.last.meanAbs}, ${(g.seam.last.bigShare * 100).toFixed(2)} % big)`);
        if (g.flicker) out(`flicker ${g.flicker.status}`);
        out(`${r.passed ? 'PASS' : 'FAIL'}: ${r.run.id}, ${r.run.frames} frames${r.picked ? ', picked' : ''}`);
        return r.passed ? 0 : 1;
      }
      case 'status': {
        const board = await readBoard(dir);
        out(values.json ? JSON.stringify(board.track, null, 2) : statusOf(board));
        return 0;
      }
      case 'stitch': {
        const r = await stitch(dir, { ...(values.out !== undefined ? { out: values.out } : {}), ...(values.video ? { video: true } : {}), ...(values['accept-failed'] ? { acceptFailed: true } : {}) });
        out(`stitched ${r.frames} frames from ${r.segments.map((s) => `${s.id}/${s.run} (${s.frames})`).join(' + ')}: ${r.segments.reduce((n, s) => n + s.frames, 0)} less ${r.seams.length} seam frame${r.seams.length === 1 ? '' : 's'}`);
        for (const s of r.seams) out(`seam at ${s.at}: ${s.numbers.status}, mean ${s.numbers.meanAbs}, ${(s.numbers.bigShare * 100).toFixed(2)} % big`);
        out(`frames in ${r.dir}/frames${r.video ? `; ${r.video}` : ''}`);
        return 0;
      }
      case 'sheet': {
        out(await sheet(dir, values.out ?? `${dir}/sheet.png`));
        return 0;
      }
      case 'demo': {
        const at = times(values.at);
        const fps = real(values.fps, '--fps');
        const r = await demo({ dir, ...(values.pack !== undefined ? { pack: values.pack } : {}), ...(at ? { at } : {}), ...(fps !== undefined ? { fps } : {}), ...(values.video ? { video: true } : {}), say: out });
        out(`done: ${r.frames} frames stitched; the board is ${dir}/keyframes.json`);
        return 0;
      }
      case 'adapters': {
        out(`image: ${(await imageAdapterIds()).join(', ')}`);
        out(`video: ${(await adapterIds()).join(', ')}`);
        return 0;
      }
      default:
        throw new UsageError(`no command "${command}"`);
    }
  } catch (error) {
    err(error instanceof UsageError ? `${error.message}\n\n${KEYFRAMES_USAGE}` : `keyframes: ${(error as Error).message}`);
    return 2;
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) process.exitCode = await keyframesMain(process.argv.slice(2));
