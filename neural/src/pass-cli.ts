/**
 * `pnpm --filter @masia-media-lab/neural pass -- --pack <dir> --adapter fake --out <dir>`: one neural pass over any engine's control pack
 * (pass.ts). `--record <dir>` prints the record of a run already made, for `studio_neural_run_add`; `--list-adapters` lists the adapters.
 *
 * Exit code: 0 the run passed (the shapes held, no flicker), 1 a check failed, 2 the command was used wrongly or the run broke.
 */
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import { DEFAULTS } from '@masia-media-lab/gates';
import { adapterIds, adapterOf, type AdapterConfig } from './adapter.ts';
import { withoutLeadingDashes } from './cli.ts';
import { neuralPassOf, PASS_FPS, runPass } from './pass.ts';

export const PASS_USAGE = `pass -- --pack <dir> --adapter <id> --out <dir> [options]
pass -- --record <run dir> [--run-id <id>] [--video <src>]
pass -- --list-adapters

A model is given a control pack (frames/ and masks/, depth/ and camera.json when the engine has them; the city's beauty/ and ids/ too), the
checks read what it made, and <out>/run.json keeps it all, with the record a scene keeps of the run. Writes <out>/frames/, output.mp4 and
adapter/ (the adapter's own files, and job.json: the job it started). A model that needs a key reads it from the environment,
else from the keys file the editor's Keys panel saves (keys/README.md); it is handed to the adapter in this process and written
nowhere. Without one the run is refused before anything is sent, with the variable to set and the two places it can go.

  --pack <dir>             the control pack (required)
  --adapter <id>           a model: a file in src/adapters/ (comfy-wan: WAN 2.2 Fun Control through a ComfyUI; fake: no model, the
                           pack's frames, re-graded; replicate, runway, topaz: hosted, each with its key in the environment
                           or the keys file)
  --out <dir>              the run's folder (required)
  --seed <n>               the sampler's seed (default 1)
  --run-id <id>            the run's id in the record (default <adapter>-s<seed>)
  --fps <n>                the rate the clip plays at (default ${PASS_FPS})
  --prompt <text>          the model's prompt (default the chapter's)
  --min-correlation <x>    the shape gate's bar (default ${DEFAULTS.shapeCorrMin})
  --own-margin <x|none>    each frame is judged at the lower of the bar and the pack's own reading of it less this (default ${DEFAULTS.shapeOwnMargin}); none: the bar alone
  --no-video               do not encode output.mp4 (no ffmpeg needed); the record's video is then frames/
  --json                   print the record as JSON, and nothing else
  --record <dir>           print the record of a run already made: a pass's run.json or a neural:run's report.json
  --video <src>            with --record: the video as the film reaches it (a path relative to the film file or an https URL)
  --list-adapters          the adapters this build has, and the environment variables each needs
  --set <key=value>        a setting of the adapter's own, for one that has no flag here (again for more)
  --poll-ms <n>            how often the job is asked about (default 3000)

any:        --timeout-min <n> (default 45): the job is cancelled when it has not answered by then
any:        --set control=off: the same job without the pack's control layers (what the bench compares against)
comfy-wan:  --url <address> (default http://127.0.0.1:8188), --model 5b|14b, --steps <n>, --no-free (leave the models
            loaded; by default the worker is asked to free the card after the run), --set lightning=true (14b: the 4-step LoRA).
            The pack has 4k + 1 frames.
replicate:  REPLICATE_API_TOKEN; --set controlType=depth|canny|pose (default depth), --set maxCost=<usd>, --set inlineMax=<bytes>
runway:     RUNWAY_API_KEY; --set maxCost=<credits>; --set models=aleph (Aleph 2.0 with control, Gen-4.5 without; the default)
            or models=seedance (Seedance 2.5 Flash on both sides); --set task=<id> reads a task sent before again, sending nothing.
            Runway takes a video at least 480 high.
topaz:      TOPAZ_API_KEY; --set source=<mp4> (the clip to upscale; default the pack's frames), --set scale=<x> (default 2),
            --set maxCost=<credits>
fake:       --shift-px <n> moves the picture sideways, on every frame or on the clip places --shift-frames <i,j,...> lists; --grain <levels>.`;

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

export async function passMain(argv: readonly string[], out: (line: string) => void = console.log, err: (line: string) => void = console.error): Promise<number> {
  let values;
  try {
    ({ values } = parseArgs({
      args: withoutLeadingDashes(argv),
      options: {
        pack: { type: 'string' }, adapter: { type: 'string' }, out: { type: 'string' }, seed: { type: 'string' }, 'run-id': { type: 'string' }, fps: { type: 'string' },
        prompt: { type: 'string' }, 'min-correlation': { type: 'string' }, 'own-margin': { type: 'string' }, 'no-video': { type: 'boolean' }, json: { type: 'boolean' },
        record: { type: 'string' }, video: { type: 'string' }, 'list-adapters': { type: 'boolean' }, set: { type: 'string', multiple: true }, 'poll-ms': { type: 'string' },
        url: { type: 'string' }, model: { type: 'string' }, steps: { type: 'string' }, 'timeout-min': { type: 'string' }, 'no-free': { type: 'boolean' },
        'shift-px': { type: 'string' }, 'shift-frames': { type: 'string' }, grain: { type: 'string' }, help: { type: 'boolean', short: 'h' },
      },
    }));
  } catch (error) {
    err(`${(error as Error).message}\n\n${PASS_USAGE}`);
    return 2;
  }
  if (values.help) {
    out(PASS_USAGE);
    return 0;
  }
  try {
    if (values['list-adapters']) {
      for (const id of await adapterIds()) {
        const info = (await adapterOf(id)).describe();
        const needs = info.needs === 'nothing' ? 'nothing' : info.needs === 'gpu-worker' ? 'a GPU worker' : 'a key';
        out(`${id}: ${info.what} (needs ${needs}${info.needsEnv.length > 0 ? `: ${info.needsEnv.join(', ')} in the environment or the keys file` : ''}${info.deterministic ? ', deterministic' : ''})`);
      }
      return 0;
    }
    if (values.record !== undefined) {
      const record = await neuralPassOf(values.record, { ...(values['run-id'] !== undefined ? { id: values['run-id'] } : {}), ...(values.video !== undefined ? { video: values.video } : {}) });
      out(JSON.stringify(record, null, 2));
      return 0;
    }
    if (!values.pack) throw new UsageError('--pack <dir> is required');
    if (!values.adapter) throw new UsageError(`--adapter <id> is required: ${(await adapterIds()).join(', ')}`);
    if (!values.out) throw new UsageError('--out <dir> is required');
    const own = values['own-margin'];
    const ownMargin = own === undefined ? undefined : own === 'none' ? null : real(own, '--own-margin');
    const config: Record<string, string | number | boolean> = {};
    const set = (key: string, v: string | number | boolean | undefined): void => {
      if (v !== undefined) config[key] = v;
    };
    for (const kv of values.set ?? []) {
      const at = kv.indexOf('=');
      if (at < 1) throw new UsageError(`--set takes key=value, got '${kv}'`);
      config[kv.slice(0, at)] = kv.slice(at + 1);
    }
    set('url', values.url);
    set('model', values.model);
    set('steps', int(values.steps, '--steps', 1));
    set('timeoutMin', real(values['timeout-min'], '--timeout-min'));
    set('pollMs', int(values['poll-ms'], '--poll-ms', 1));
    if (values['no-free']) set('free', false);
    set('shiftPx', real(values['shift-px'], '--shift-px'));
    set('shiftFrames', values['shift-frames']);
    set('grain', real(values.grain, '--grain'));
    const fps = real(values.fps, '--fps');
    const minCorrelation = real(values['min-correlation'], '--min-correlation');
    const say = values.json ? (): void => undefined : out;
    const journal = await runPass({
      pack: values.pack,
      adapter: values.adapter,
      adapterConfig: config as AdapterConfig,
      out: values.out,
      seed: int(values.seed, '--seed') ?? 1,
      ...(values['run-id'] !== undefined ? { runId: values['run-id'] } : {}),
      ...(fps !== undefined ? { fps } : {}),
      ...(values.prompt !== undefined ? { prompt: values.prompt } : {}),
      ...(minCorrelation !== undefined ? { minCorrelation } : {}),
      ...(ownMargin !== undefined ? { ownMargin } : {}),
      video: !values['no-video'],
      progress: say,
    });
    if (values.json) {
      out(JSON.stringify(journal.record, null, 2));
      return journal.pass ? 0 : 1;
    }
    const s = journal.record.gates.shape;
    const f = journal.record.gates.flicker;
    out(`shape ${s.status}: ${s.failedFramesRelative ?? s.failedFrames} of ${s.frames} frames under their bar (${s.failedFrames} under ${s.bar}), worst ${s.worstCorrelation} at clip frame ${s.worstFrame}, median ${s.medianCorrelation}; reads ${s.reads === 'masks' ? 'the outlines of the masks only (the pack has no depth)' : 'the depth and the masks'}`);
    if (f) out(`flicker ${f.status}: ${f.flickeringWindows} of ${f.windows} windows with a tone, ${f.pops} pops${f.status === 'SKIP' ? ' (the clip is shorter than one window)' : ''}`);
    const sky = journal.record.gates.sky;
    if (sky) out(`sky, not judged: ${sky.medianShare ?? 'none'} of the pack's sky lit at the median frame, ${sky.framesOver} of ${sky.framesRead} frames over`);
    for (const note of journal.notes) out(`adapter: ${note}`);
    out(`${journal.pass ? 'PASS' : 'FAIL'}: ${journal.id} in ${journal.wallTimeS.total} s; the journal is ${values.out}/run.json`);
    return journal.pass ? 0 : 1;
  } catch (error) {
    err(error instanceof UsageError ? `${error.message}\n\n${PASS_USAGE}` : `pass: ${(error as Error).message}`);
    return 2;
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) process.exitCode = await passMain(process.argv.slice(2));
