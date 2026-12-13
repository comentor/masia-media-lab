/**
 * `pnpm neural:run -- --url http://127.0.0.1:8188 --seed 1 --out <dir>`: prepare, restyle through a ComfyUI worker, score, report.
 * `pnpm neural:run -- --dry --out <dir>` does the same against a fake worker in this process (what CI runs).
 * `pnpm neural:run -- --frames-dir <dir> --reuse --out <dir>` scores frames that are already on disk and calls no worker.
 *
 * Exit code: 0 the shapes held, 1 the gate failed, 2 the command was used wrongly or the run broke before there was a verdict.
 */
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import { DEFAULTS } from '@masia-media-lab/gates';
import { CONTROL_CODECS, CONTROL_KINDS, DEPTH_MAPS, EDGE_DEFAULTS, isControlCodec, isControlKind, isDepthMap } from './control.ts';
import { runNeural, type NeuralReport } from './run.ts';
import { MODEL_FILES, NEGATIVE_PROMPT, PROMPT, SAMPLING } from './workflow.ts';

export const USAGE = `neural:run -- --url <worker> --out <dir> [options]
neural:run -- --frames-dir <dir> --out <dir> [options]      (frames already on disk: no worker)

A flight of the city becomes a depth control video; a local video model (Wan 2.2 Fun Control 5B in ComfyUI) restyles it; the shape gate
scores whether the output kept the geometry. Writes <out>/report.json, contact.png, output.mp4, frames/, prepared/ (pack, control.mp4, ref.png)
and gen/ (cache, state, generation log: a repeated run with the same request does not call the worker again).

  --url <address>        the ComfyUI server, e.g. http://127.0.0.1:8188 (or --dry)
  --dry                  no worker: a fake ComfyUI in this process answers with the pack's own beauty frames. Wiring, not a model.
  --frames-dir <dir>     no worker: score the PNG frames in <dir> (as many as --frames, in name order) against the pack; the report says the worker was
                         not called. Give the same --seed, --frames, --stride and --size the frames were made for, and --reuse to keep a pack already in <out>/prepared.
  --out <dir>            where everything goes (required)
  --seed <n>             the city's seed and the sampler's seed (default 1)
  --frames <n>           frames in the clip, 4k + 1 for Wan (default 81; 121 is what the 5B was trained at, with --fps 24)
  --size <WxH>           the picture (default 1280x704)
  --fps <n>              frame rate of the control and output videos (default 16)
  --stride <n>           take every n-th flight frame from the start, instead of spreading the clip over the whole 180-frame flight
  --ref-frame <which>    the frame of the clip that is the model's reference image: first (default), mid (45 % through the clip), k<n> (the
                         n-th frame of the clip, from 0) or a flight frame number the clip holds. The reference is an appearance donor.
  --control <kind>       what the control video shows (default depth):
                           depth             the depth, near bright (the chosen first control)
                           edges             white lines on black: the outline of every body (id boundary or depth jump: the edges the gate holds the
                                             output to) and the creases of the flat-shaded facets; a body under --lod pixels is a filled dot
                           depth-edges       the larger of the edges and 0.6 x the depth
                           edges-over-depth  the depth with the edges drawn black over it
  --crease <deg>         edges: a surface turning by more than this between two pixels is a crease (default ${EDGE_DEFAULTS.creaseDeg})
  --lod <px>             edges: a body whose screen radius is under this is a dot, not outlined (default ${EDGE_DEFAULTS.lodRadiusPx}; 0 = no dots)
  --depth-map <how>      how the depth becomes grey, for the controls that draw it (default minmax):
                           minmax  one frame's nearest and farthest pixel are the ends of the scale (inverse depth)
                           frame   per frame again, clamped to the 1st and 99th percentile of its depth, gamma 0.6; sky 0
                           clip    one scale for the whole clip (its 1st and 99th percentile, logarithmic): a grey level means one distance
  --control-codec <c>    how control.mp4 is compressed: h264 (default, crf 10, 4:2:0) or lossless (x264 crf 0, 4:4:4: several times larger)
  --steps <n>            sampler steps (default ${SAMPLING.steps})
  --cfg <x>              guidance (default ${SAMPLING.cfg})
  --shift <x>            ModelSamplingSD3 shift (default ${SAMPLING.shift})
  --sampler <name>       the KSampler's sampler_name, as ComfyUI spells it (default ${SAMPLING.sampler}; the 5B template uses uni_pc)
  --scheduler <name>     the KSampler's scheduler (default ${SAMPLING.scheduler})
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

/** A sampler or scheduler name as ComfyUI spells them: lower-case words joined by underscores (euler, uni_pc, dpmpp_2m, simple, karras). */
const name = (flag: string, raw: string | undefined, fallback: string): string => {
  if (raw === undefined) return fallback;
  if (!/^[a-z][a-z0-9_]*$/.test(raw)) throw new UsageError(`--${flag} wants a name as ComfyUI spells it (euler, uni_pc, simple, ...), got '${raw}'`);
  return raw;
};

/** `pnpm run neural:run -- --flag` hands the script a leading `--` on some pnpm versions: it is not an argument. */
export const withoutLeadingDashes = (argv: readonly string[]): string[] => (argv[0] === '--' ? argv.slice(1) : [...argv]);

export async function main(argv: readonly string[], out: (line: string) => void = console.log, err: (line: string) => void = console.error): Promise<number> {
  let values;
  try {
    ({ values } = parseArgs({
      args: withoutLeadingDashes(argv),
      options: {
        url: { type: 'string' }, dry: { type: 'boolean' }, 'frames-dir': { type: 'string' }, out: { type: 'string' }, seed: { type: 'string' }, frames: { type: 'string' }, size: { type: 'string' },
        fps: { type: 'string' }, stride: { type: 'string' }, 'ref-frame': { type: 'string' }, control: { type: 'string' }, crease: { type: 'string' }, lod: { type: 'string' }, 'depth-map': { type: 'string' }, 'control-codec': { type: 'string' }, steps: { type: 'string' }, cfg: { type: 'string' }, shift: { type: 'string' }, sampler: { type: 'string' }, scheduler: { type: 'string' }, prompt: { type: 'string' },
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
    if (values.control !== undefined && !isControlKind(values.control)) throw new UsageError(`--control is one of ${CONTROL_KINDS.join(', ')}, got '${values.control}'`);
    if (values['depth-map'] !== undefined && !isDepthMap(values['depth-map'])) throw new UsageError(`--depth-map is one of ${DEPTH_MAPS.join(', ')}, got '${values['depth-map']}'`);
    if (values['control-codec'] !== undefined && !isControlCodec(values['control-codec'])) throw new UsageError(`--control-codec is one of ${CONTROL_CODECS.join(', ')}, got '${values['control-codec']}'`);
    const crease = values.crease === undefined ? undefined : num('crease', values.crease, EDGE_DEFAULTS.creaseDeg);
    const lod = values.lod === undefined ? undefined : num('lod', values.lod, EDGE_DEFAULTS.lodRadiusPx);
    if (crease !== undefined && !(crease > 0 && crease < 180)) throw new UsageError(`--crease is an angle in degrees, above 0 and under 180, got '${values.crease}'`);
    if (lod !== undefined && !(lod >= 0)) throw new UsageError(`--lod is a size in pixels, 0 or more, got '${values.lod}'`);
    const stride = values.stride === undefined ? undefined : num('stride', values.stride, 1);
    const report: NeuralReport = await runNeural({
      out: values.out,
      ...(values.url ? { url: values.url } : {}),
      ...(values['frames-dir'] ? { framesDir: values['frames-dir'] } : {}),
      dry: Boolean(values.dry),
      seed: num('seed', values.seed, 1),
      frames: num('frames', values.frames, 81),
      width: size ? Number(size[1]) : 1280,
      height: size ? Number(size[2]) : 704,
      fps: num('fps', values.fps, 16),
      ...(stride !== undefined ? { stride } : {}),
      ...(values['ref-frame'] !== undefined ? { refFrame: values['ref-frame'] } : {}),
      ...(values.control !== undefined ? { control: values.control } : {}),
      ...(values['depth-map'] !== undefined ? { depthMap: values['depth-map'] } : {}),
      ...(values['control-codec'] !== undefined ? { codec: values['control-codec'] } : {}),
      ...(crease !== undefined || lod !== undefined ? { edges: { ...(crease !== undefined ? { creaseDeg: crease } : {}), ...(lod !== undefined ? { lodRadiusPx: lod } : {}) } } : {}),
      steps: num('steps', values.steps, SAMPLING.steps),
      cfg: num('cfg', values.cfg, SAMPLING.cfg),
      shift: num('shift', values.shift, SAMPLING.shift),
      sampler: name('sampler', values.sampler, SAMPLING.sampler),
      scheduler: name('scheduler', values.scheduler, SAMPLING.scheduler),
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
    out(
      `${report.source === 'disk' ? 'frames supplied from disk, worker not called' : `generate ${report.wallTimeS.generate} s`}; wall time ${report.wallTimeS.total} s; report: ${report.files['report']}, contact image: ${report.files['contact']}, in ${values.out}`,
    );
    if (report.dry) out('dry run: a pass here is the wiring, not a model.');
    if (report.source === 'disk') out('frames from disk: this says how these frames score, not how they were made.');
    return report.pass ? 0 : 1;
  } catch (error) {
    err(error instanceof UsageError ? `${error.message}\n\n${USAGE}` : `neural: ${(error as Error).message}`);
    return 2;
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) process.exitCode = await main(process.argv.slice(2));
