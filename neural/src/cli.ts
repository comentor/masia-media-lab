/**
 * `pnpm neural:run -- --url http://127.0.0.1:8188 --seed 1 --out <dir>`: prepare, restyle through a ComfyUI worker, score, report.
 * `pnpm neural:run -- --dry --out <dir>` does the same against a fake worker in this process (what CI runs).
 *
 * Exit code: 0 the shapes held, 1 the gate failed, 2 the command was used wrongly or the run broke before there was a verdict.
 */
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import { DEFAULTS } from '@masia-media-lab/gates';
import { runNeural, type NeuralReport } from './run.ts';
import { MODEL_FILES, NEGATIVE_PROMPT, PROMPT, SAMPLING } from './workflow.ts';

export const USAGE = `neural:run -- --url <worker> --out <dir> [options]

A flight of the city becomes a depth control video; a local video model (Wan 2.2 Fun Control 5B in ComfyUI) restyles it; the shape gate
scores whether the output kept the geometry. Writes <out>/report.json, contact.png, output.mp4, frames/, prepared/ (pack, control.mp4, ref.png)
and gen/ (cache, state, generation log: a repeated run with the same request does not call the worker again).

  --url <address>        the ComfyUI server, e.g. http://127.0.0.1:8188 (or --dry)
  --dry                  no worker: a fake ComfyUI in this process answers with the pack's own beauty frames. Wiring, not a model.
  --out <dir>            where everything goes (required)
  --seed <n>             the city's seed and the sampler's seed (default 1)
  --frames <n>           frames in the clip, 4k + 1 for Wan (default 81)
  --size <WxH>           the picture (default 1280x704)
  --fps <n>              frame rate of the control and output videos (default 16)
  --stride <n>           take every n-th flight frame from the start, instead of spreading the clip over the whole 180-frame flight
  --steps <n>            sampler steps (default ${SAMPLING.steps})
  --cfg <x>              guidance (default ${SAMPLING.cfg})
  --shift <x>            ModelSamplingSD3 shift (default ${SAMPLING.shift})
  --prompt <text>        the restyle prompt (default: a painterly flight through a cluster of glowing spheres)
  --negative <text>      the negative prompt
  --unet <file>          UNET file name in ComfyUI's models (default ${MODEL_FILES.unet})
  --clip <file>          text encoder file name (default ${MODEL_FILES.clip})
  --vae <file>           VAE file name (default ${MODEL_FILES.vae})
  --min-correlation <x>  every frame's edge correlation must reach this (default ${DEFAULTS.shapeCorrMin})
  --timeout-min <n>      how long the worker may take, minutes (default 45)
  --reuse                keep the pack in <out>/prepared when it is already there for the same request
  -h, --help

Exit code: 0 the shapes held, 1 the gate failed, 2 bad usage or a broken run.`;

class UsageError extends Error {}

const num = (name: string, raw: string | undefined, fallback: number): number => {
  if (raw === undefined) return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n)) throw new UsageError(`--${name} wants a number, got '${raw}'`);
  return n;
};

/** `pnpm run neural:run -- --flag` hands the script a leading `--` on some pnpm versions: it is not an argument. */
export const withoutLeadingDashes = (argv: readonly string[]): string[] => (argv[0] === '--' ? argv.slice(1) : [...argv]);

export async function main(argv: readonly string[], out: (line: string) => void = console.log, err: (line: string) => void = console.error): Promise<number> {
  let values;
  try {
    ({ values } = parseArgs({
      args: withoutLeadingDashes(argv),
      options: {
        url: { type: 'string' }, dry: { type: 'boolean' }, out: { type: 'string' }, seed: { type: 'string' }, frames: { type: 'string' }, size: { type: 'string' },
        fps: { type: 'string' }, stride: { type: 'string' }, steps: { type: 'string' }, cfg: { type: 'string' }, shift: { type: 'string' }, prompt: { type: 'string' },
        negative: { type: 'string' }, unet: { type: 'string' }, clip: { type: 'string' }, vae: { type: 'string' }, 'min-correlation': { type: 'string' },
        'timeout-min': { type: 'string' }, reuse: { type: 'boolean' }, help: { type: 'boolean', short: 'h' },
      },
    }));
  } catch (error) {
    err(`${(error as Error).message}\n\n${USAGE}`);
    return 2;
  }
  if (values.help) {
    out(USAGE);
    return 0;
  }
  try {
    if (!values.out) throw new UsageError('--out <dir> is required');
    const size = values.size ? /^(\d+)x(\d+)$/.exec(values.size) : null;
    if (values.size && !size) throw new UsageError(`--size wants WxH, got '${values.size}'`);
    const stride = values.stride === undefined ? undefined : num('stride', values.stride, 1);
    const report: NeuralReport = await runNeural({
      out: values.out,
      ...(values.url ? { url: values.url } : {}),
      dry: Boolean(values.dry),
      seed: num('seed', values.seed, 1),
      frames: num('frames', values.frames, 81),
      width: size ? Number(size[1]) : 1280,
      height: size ? Number(size[2]) : 704,
      fps: num('fps', values.fps, 16),
      ...(stride !== undefined ? { stride } : {}),
      steps: num('steps', values.steps, SAMPLING.steps),
      cfg: num('cfg', values.cfg, SAMPLING.cfg),
      shift: num('shift', values.shift, SAMPLING.shift),
      sampler: SAMPLING.sampler,
      scheduler: SAMPLING.scheduler,
      prompt: values.prompt ?? PROMPT,
      negative: values.negative ?? NEGATIVE_PROMPT,
      models: { unet: values.unet ?? MODEL_FILES.unet, clip: values.clip ?? MODEL_FILES.clip, vae: values.vae ?? MODEL_FILES.vae },
      ...(values['min-correlation'] !== undefined ? { minCorrelation: num('min-correlation', values['min-correlation'], DEFAULTS.shapeCorrMin) } : {}),
      timeoutMin: num('timeout-min', values['timeout-min'], 45),
      reuse: Boolean(values.reuse),
      progress: (line) => err(`... ${line}`),
    });
    out(`${report.pass ? 'PASS' : 'FAIL'}  ${report.gate.measured}`);
    out(`ceiling (the pack's own beauty frames, same gate): worst ${report.ceiling.worstCorrelation}, median ${report.ceiling.medianCorrelation}`);
    out(`wall time ${report.wallTimeS.total} s (generate ${report.wallTimeS.generate} s); report: ${report.files['report']}, contact image: ${report.files['contact']}, in ${values.out}`);
    if (report.dry) out('dry run: a pass here is the wiring, not a model.');
    return report.pass ? 0 : 1;
  } catch (error) {
    err(error instanceof UsageError ? `${error.message}\n\n${USAGE}` : `neural: ${(error as Error).message}`);
    return 2;
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) process.exitCode = await main(process.argv.slice(2));
