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
import { LIGHTNING_FILES, LIGHTNING_SAMPLING, MODEL_FILES, MODEL_FILES_14B, MODELS, NEGATIVE_PROMPT, PROFILES, PROMPT, SAMPLING, isModel } from './workflow.ts';

export const USAGE = `neural:run -- --url <worker> --out <dir> [options]
neural:run -- --frames-dir <dir> --out <dir> [options]      (frames already on disk: no worker)

A flight of the city becomes a control video; a local video model (Wan 2.2 Fun Control in ComfyUI, the 5B or the 14B pair) restyles it; the shape gate
scores whether the output kept the geometry. Writes <out>/report.json, contact.png, output.mp4, frames/, prepared/ (pack, control.mp4, ref.png unless there is none)
and gen/ (cache, state, generation log: a repeated run with the same request does not call the worker again).

  --url <address>        the ComfyUI server, e.g. http://127.0.0.1:8188 (or --dry)
  --dry                  no worker: a fake ComfyUI in this process answers with the pack's own beauty frames. Wiring, not a model.
  --frames-dir <dir>     no worker: score the PNG frames in <dir> (as many as --frames, in name order) against the pack; the report says the worker was
                         not called. Give the same --seed, --frames, --stride, --from, --window, --windows and --size the frames were made for, and --reuse to keep a pack already in <out>/prepared.
  --out <dir>            where everything goes (required)
  --seed <n>             the city's seed and the sampler's seed (default 1)
  --frames <n>           frames in the clip (one window of it with --windows), 4k + 1 for Wan (default 81; 121 is what the 5B was trained at, with --fps 24)
  --size <WxH>           the picture (default 1280x704; 832x480 with --model 14b)
  --fps <n>              frame rate of the control and output videos (default 16)
  --stride <n>           take every n-th flight frame, instead of spreading the clip over the whole 180-frame flight (from 0, unless --from or --window)
  --from <frame>         start the clip at this flight frame: --frames frames from it, --stride apart (default stride 1)
  --window <a..b>        the clip is the stretch a..b of the flight (a, a + stride, ... up to b): --frames follows from it, and is not given; not with --from
  --windows <n>          cut the clip into n windows of --frames frames that share their boundary frame, and make each as a job of its own, one after the
                         other; the clip is the windows joined (without the first frame of every window but the first). The clip has 1 + n * (frames - 1)
                         frames; with --window, the window's frames are cut into n (they must divide). Every window has its own control video and reference.
  --ref-frame <which>    the frame of a window that is the model's reference image: first (default; mid with --windows), mid (45 % through the window),
                         k<n> (the n-th frame of it, from 0) or a flight frame number the clip holds (not with --windows). The reference is an appearance donor.
                         none: no reference image at all: the graph leaves the conditioning node's optional ref_image unconnected and uploads no picture,
                         so the look comes from the prompt and the control alone (both models, with --windows too).
  --ref-image <file>     a PNG or JPEG from outside as the reference image, in place of a frame of the pack (not with --ref-frame): scaled to cover the
                         picture and cut to size from the middle (not stretched), then used as ref.png. With --windows it is every window's reference.
                         The report names it by its base name, format, own size and the sha256 of the file, not by its path.
  --control <kind>       what the control video shows (default depth):
                           depth             the depth, near bright (the chosen first control)
                           edges             white lines on black: the outline of every body (id boundary or depth jump: the edges the gate holds the
                                             output to) and the creases of the flat-shaded facets; a body under --lod pixels is a filled dot
                           depth-edges       the larger of the edges and 0.6 x the depth
                           edges-over-depth  the depth with the edges drawn black over it
  --crease <deg>         edges: a surface turning by more than this between two pixels is a crease (default ${EDGE_DEFAULTS.creaseDeg})
  --lod <px>             edges: a body whose screen radius is under this is a dot, not outlined (default ${EDGE_DEFAULTS.lodRadiusPx}; 0 = no dots)
  --facet-px <px>        edges: a turn smaller than --crease is still a crease where the facet it bounds is at least this wide (screen radius x the turn in radians; default 0 = off)
  --depth-map <how>      how the depth becomes grey, for the controls that draw it (default minmax):
                           minmax  one frame's nearest and farthest pixel are the ends of the scale (inverse depth)
                           frame   per frame again, clamped to the 1st and 99th percentile of its depth, gamma 0.6; sky 0
                           clip    one scale for the whole clip (its 1st and 99th percentile, logarithmic): a grey level means one distance
  --control-codec <c>    how control.mp4 is compressed: h264 (default, crf 10, 4:2:0) or lossless (x264 crf 0, 4:4:4: exact, and a different size, not always a larger one)
  --init <what>          start the sampler from the window's beauty frames instead of an empty latent: beauty (needs --denoise). The frames go up as a
                         third file, init.mp4, and are encoded by the VAE (LoadVideo, GetVideoComponents, VAEEncode): standard ComfyUI nodes, run live on the 5B (runs 6 to 9 of
                         neural/README.md), not yet on the 14B. The control and the reference stay wired as before.
  --denoise <x>          with --init: the share of the way the sampler denoises, above 0 and under 1. The start is at sigma = shift x / (1 + (shift - 1) x):
                         shift 8 and x 0.25 begin near 0.73, shift 3 and x 0.45 near 0.71. With --model 14b the samplers have no denoise: they start at
                         step steps - round(steps x) (20 steps and 0.25: step 15), and under about a half only the low-noise model works.
  --steps <n>            sampler steps (default ${SAMPLING.steps}; the 14b pair splits them in half, so 2 or more)
  --cfg <x>              guidance (default ${SAMPLING.cfg})
  --cfg-high <x>         --model 14b: the guidance of the high-noise sampler alone (default --cfg). Above 1 that sampler runs the model twice a step and reads the
                         negative prompt; --cfg-low <x> is the low-noise sampler's. With --lightning, --cfg 1 --cfg-high 3.5 is cfg 3.5 on the first half only.
  --shift <x>            ModelSamplingSD3 shift (default ${SAMPLING.shift})
  --sampler <name>       the KSampler's sampler_name, as ComfyUI spells it (default ${SAMPLING.sampler}; the 5B template uses uni_pc)
  --scheduler <name>     the KSampler's scheduler (default ${SAMPLING.scheduler})
  --prompt <text>        the restyle prompt (default: a painterly flight through a cluster of glowing spheres)
  --negative <text>      the negative prompt
  --model <size>         5b (default): one Fun Control 5B model and one sampler; 14b: the Fun Control 14B pair, the high-noise model for the first half of the
                         steps and the low-noise one for the rest (ComfyUI's own 14B template; 832x480; the same steps, cfg and shift as the 5B)
  --lightning            14b only: a 4-step lightx2v LoRA on each model, ${LIGHTNING_SAMPLING.steps} steps (2 and 2) and cfg ${LIGHTNING_SAMPLING.cfg} unless --steps and --cfg say otherwise.
                         They are the image-to-video LoRAs, not made for Fun Control: whether they work with it is for a run to show.
  --unet <file>          UNET file name in ComfyUI's models (default ${MODEL_FILES.unet}; with --model 14b the high-noise model, default ${MODEL_FILES_14B.unet})
  --unet-low <file>      --model 14b: the low-noise model (default ${MODEL_FILES_14B.unetLow})
  --lora-high <file>     --lightning: the LoRA on the high-noise model (default ${LIGHTNING_FILES.high})
  --lora-low <file>      --lightning: the LoRA on the low-noise model (default ${LIGHTNING_FILES.low})
  --lora-strength-high <x>  --lightning: how strongly the high-noise LoRA is applied, -100 to 100 (default 1); --lora-strength-low <x> is the low-noise one's
  --clip <file>          text encoder file name (default ${MODEL_FILES.clip})
  --vae <file>           VAE file name (default ${MODEL_FILES.vae}; with --model 14b ${MODEL_FILES_14B.vae})
  --min-correlation <x>  every frame's edge correlation must reach this (default ${DEFAULTS.shapeCorrMin}), or the lower bar below
  --own-margin <x|none>  the shape gate also reads the pack's own beauty frames and judges frame k at the lower of the bar and its own reading less this
                         (default ${DEFAULTS.shapeOwnMargin}: a frame the pack's own render reads at 0.61 is held to 0.51, one it reads at 0.75 or more to ${DEFAULTS.shapeCorrMin}).
                         The report keeps both counts: failedFrames under the bar, failedFramesRelative under each frame's own; the verdict follows the second.
                         none: the bar on every frame, as before the rule (what a pass or a fail of runs 1 to 21 meant)
  --timeout-min <n>      how long the worker may take, minutes (default 45)
  --reuse                keep the pack in <out>/prepared when it is already there for the same request
  -h, --help

Exit code: 0 the shapes held, 1 the gate failed, 2 bad usage or a broken run.`;

class UsageError extends Error {}

/** A whole number of at least `min`. */
const whole = (name: string, raw: string | undefined, fallback: number, min: number): number => {
  const n = num(name, raw, fallback);
  if (!Number.isInteger(n) || n < min) throw new UsageError(`--${name} is a whole number, ${min} or more, got '${raw}'`);
  return n;
};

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
        fps: { type: 'string' }, stride: { type: 'string' }, 'ref-frame': { type: 'string' }, 'ref-image': { type: 'string' }, from: { type: 'string' }, window: { type: 'string' }, windows: { type: 'string' }, control: { type: 'string' }, 'facet-px': { type: 'string' }, model: { type: 'string' }, lightning: { type: 'boolean' }, 'unet-low': { type: 'string' }, 'lora-high': { type: 'string' }, 'lora-low': { type: 'string' }, 'lora-strength-high': { type: 'string' }, 'lora-strength-low': { type: 'string' }, 'cfg-high': { type: 'string' }, 'cfg-low': { type: 'string' }, crease: { type: 'string' }, lod: { type: 'string' }, 'depth-map': { type: 'string' }, 'control-codec': { type: 'string' }, init: { type: 'string' }, denoise: { type: 'string' }, steps: { type: 'string' }, cfg: { type: 'string' }, shift: { type: 'string' }, sampler: { type: 'string' }, scheduler: { type: 'string' }, prompt: { type: 'string' },
        negative: { type: 'string' }, unet: { type: 'string' }, clip: { type: 'string' }, vae: { type: 'string' }, 'min-correlation': { type: 'string' }, 'own-margin': { type: 'string' },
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
    if (size && !(Number(size[1]) >= 16 && Number(size[2]) >= 16 && Number(size[1]) % 16 === 0 && Number(size[2]) % 16 === 0)) throw new UsageError(`--size is two multiples of 16, 16 or more (the conditioning node's own step and minimum), got '${values.size}'`);
    if (values.control !== undefined && !isControlKind(values.control)) throw new UsageError(`--control is one of ${CONTROL_KINDS.join(', ')}, got '${values.control}'`);
    if (values['depth-map'] !== undefined && !isDepthMap(values['depth-map'])) throw new UsageError(`--depth-map is one of ${DEPTH_MAPS.join(', ')}, got '${values['depth-map']}'`);
    if (values['control-codec'] !== undefined && !isControlCodec(values['control-codec'])) throw new UsageError(`--control-codec is one of ${CONTROL_CODECS.join(', ')}, got '${values['control-codec']}'`);
    if (values['ref-image'] !== undefined && values['ref-frame'] !== undefined) throw new UsageError('--ref-image and --ref-frame both say what the reference image is: give one (--ref-frame none is no reference at all)');
    if (values['ref-image'] === '') throw new UsageError('--ref-image wants a PNG or JPEG file');
    const model = values.model ?? '5b';
    if (!isModel(model)) throw new UsageError(`--model is one of ${MODELS.join(', ')}, got '${model}'`);
    const profile = PROFILES[model];
    const lightning = Boolean(values.lightning);
    if (lightning && model !== '14b') throw new UsageError('--lightning is the 4-step LoRAs of the 14B pair: give --model 14b with it');
    if (model !== '14b' && values['unet-low'] !== undefined) throw new UsageError('--unet-low is the low-noise model of the 14B pair: give --model 14b with it');
    if (!lightning && (values['lora-high'] !== undefined || values['lora-low'] !== undefined)) throw new UsageError('--lora-high and --lora-low are the LoRAs of --lightning: give --lightning with them');
    if (!lightning && (values['lora-strength-high'] !== undefined || values['lora-strength-low'] !== undefined)) throw new UsageError('--lora-strength-high and --lora-strength-low are how strongly the LoRAs of --lightning are applied: give --lightning with them');
    if (model !== '14b' && (values['cfg-high'] !== undefined || values['cfg-low'] !== undefined)) throw new UsageError('--cfg-high and --cfg-low are the guidance of the two samplers of the 14B pair: give --model 14b with them');
    const sampling = lightning ? { ...profile.sampling, ...LIGHTNING_SAMPLING } : profile.sampling;
    if (values.init !== undefined && values.init !== 'beauty') throw new UsageError(`--init is beauty, got '${values.init}'`);
    const crease = values.crease === undefined ? undefined : num('crease', values.crease, EDGE_DEFAULTS.creaseDeg);
    const lod = values.lod === undefined ? undefined : num('lod', values.lod, EDGE_DEFAULTS.lodRadiusPx);
    const facet = values['facet-px'] === undefined ? undefined : num('facet-px', values['facet-px'], 0);
    if (crease !== undefined && !(crease > 0 && crease < 180)) throw new UsageError(`--crease is an angle in degrees, above 0 and under 180, got '${values.crease}'`);
    if (lod !== undefined && !(lod >= 0)) throw new UsageError(`--lod is a size in pixels, 0 or more, got '${values.lod}'`);
    if (facet !== undefined && !(facet >= 0)) throw new UsageError(`--facet-px is a size in pixels, 0 or more, got '${values['facet-px']}'`);
    const stride = values.stride === undefined ? undefined : num('stride', values.stride, 1);
    const from = values.from === undefined ? undefined : whole('from', values.from, 0, 0);
    const windows = values.windows === undefined ? undefined : whole('windows', values.windows, 1, 1);
    // --window a..b: the stretch of the flight, so the number of frames is not a thing to give
    let stretch: { from: number; stride: number; frames: number } | undefined;
    if (values.window !== undefined) {
      if (values.from !== undefined) throw new UsageError('--window and --from both say where the clip starts: give one');
      if (values.frames !== undefined) throw new UsageError('--window sets the number of frames (the stretch divided by the stride): drop --frames');
      const at = /^(\d+)\.\.(\d+)$/.exec(values.window);
      if (!at) throw new UsageError(`--window wants a..b, two flight frames with two dots between, got '${values.window}'`);
      const [a, b] = [Number(at[1]), Number(at[2])];
      const step = stride ?? 1;
      if (!Number.isInteger(step) || step < 1) throw new UsageError(`--stride is a whole number of frames, 1 or more, got '${values.stride}'`);
      if (!(a < b) || b > 179) throw new UsageError(`--window a..b wants two flight frames with a under b, both from 0 to 179, got '${values.window}'`);
      stretch = { from: a, stride: step, frames: Math.floor((b - a) / step) + 1 };
    }
    const each = whole('frames', values.frames, 81, 1);
    const report: NeuralReport = await runNeural({
      out: values.out,
      ...(values.url ? { url: values.url } : {}),
      ...(values['frames-dir'] ? { framesDir: values['frames-dir'] } : {}),
      dry: Boolean(values.dry),
      seed: whole('seed', values.seed, 1, 0),
      frames: stretch ? stretch.frames : each + ((windows ?? 1) - 1) * (each - 1),
      width: size ? Number(size[1]) : profile.size.width,
      height: size ? Number(size[2]) : profile.size.height,
      ...(model !== '5b' ? { model } : {}),
      ...(lightning ? { lightning } : {}),
      fps: whole('fps', values.fps, 16, 1),
      ...(stretch ? { stride: stretch.stride, from: stretch.from } : { ...(stride !== undefined ? { stride } : {}), ...(from !== undefined ? { from } : {}) }),
      ...(windows !== undefined ? { windows } : {}),
      ...(values['ref-frame'] !== undefined ? { refFrame: values['ref-frame'] } : {}),
      ...(values['ref-image'] !== undefined ? { refImage: values['ref-image'] } : {}),
      ...(values.control !== undefined ? { control: values.control } : {}),
      ...(values['depth-map'] !== undefined ? { depthMap: values['depth-map'] } : {}),
      ...(values['control-codec'] !== undefined ? { codec: values['control-codec'] } : {}),
      ...(values.init === 'beauty' ? { init: 'beauty' as const } : {}),
      ...(values.denoise !== undefined ? { denoise: num('denoise', values.denoise, 1) } : {}),
      ...(crease !== undefined || lod !== undefined || facet !== undefined ? { edges: { ...(crease !== undefined ? { creaseDeg: crease } : {}), ...(lod !== undefined ? { lodRadiusPx: lod } : {}), ...(facet !== undefined ? { facetPx: facet } : {}) } } : {}),
      steps: whole('steps', values.steps, sampling.steps, 1),
      cfg: num('cfg', values.cfg, sampling.cfg),
      ...(values['cfg-high'] !== undefined ? { cfgHigh: num('cfg-high', values['cfg-high'], 0) } : {}),
      ...(values['cfg-low'] !== undefined ? { cfgLow: num('cfg-low', values['cfg-low'], 0) } : {}),
      ...(values['lora-strength-high'] !== undefined ? { loraStrengthHigh: num('lora-strength-high', values['lora-strength-high'], 1) } : {}),
      ...(values['lora-strength-low'] !== undefined ? { loraStrengthLow: num('lora-strength-low', values['lora-strength-low'], 1) } : {}),
      shift: num('shift', values.shift, sampling.shift),
      sampler: name('sampler', values.sampler, sampling.sampler),
      scheduler: name('scheduler', values.scheduler, sampling.scheduler),
      prompt: values.prompt ?? PROMPT,
      negative: values.negative ?? NEGATIVE_PROMPT,
      models: {
        unet: values.unet ?? profile.files.unet,
        ...(model === '14b' ? { unetLow: values['unet-low'] ?? MODEL_FILES_14B.unetLow } : {}),
        clip: values.clip ?? profile.files.clip,
        vae: values.vae ?? profile.files.vae,
        ...(lightning ? { loraHigh: values['lora-high'] ?? LIGHTNING_FILES.high, loraLow: values['lora-low'] ?? LIGHTNING_FILES.low } : {}),
      },
      ...(values['min-correlation'] !== undefined ? { minCorrelation: num('min-correlation', values['min-correlation'], DEFAULTS.shapeCorrMin) } : {}),
      ...(values['own-margin'] !== undefined ? { ownMargin: values['own-margin'] === 'none' ? null : num('own-margin', values['own-margin'], DEFAULTS.shapeOwnMargin) } : {}),
      timeoutMin: num('timeout-min', values['timeout-min'], 45),
      reuse: Boolean(values.reuse),
      progress: (line) => err(`... ${line}`),
    });
    out(`${report.pass ? 'PASS' : 'FAIL'}  ${report.gate.measured}`);
    if (report.gate.ownMargin !== null) {
      const g = report.gate;
      out(`the bar is the lower of ${g.minCorrelation} and the pack's own reading of the frame less ${g.ownMargin}: ${g.bars ? g.bars.filter((b) => b < g.minCorrelation).length : 0} of ${report.request.frames} frames are held to less than ${g.minCorrelation}; ${g.failedFrames ?? 'no'} frames are under ${g.minCorrelation}, ${g.failedFramesRelative ?? 'no'} under their own bar (--own-margin none for the bar alone)`);
    }
    out(`the pack's own beauty frames, read by the same gate: worst ${report.packOwn.worstCorrelation}, median ${report.packOwn.medianCorrelation}`);
    out(
      `${report.source === 'disk' ? 'frames supplied from disk, worker not called' : `generate ${report.wallTimeS.generate} s`}; wall time ${report.wallTimeS.total} s; report: ${report.files['report']}, contact image: ${report.files['contact']}, in ${values.out}`,
    );
    const t = report.gate.temporal;
    if (t && !report.pass) {
      out(`temporal diagnostic, not judged: ${t.framesBestElsewhere} of ${report.request.frames} frames correlate better with a pack frame up to ${t.radius} places away than with their own; ${t.failedFramesReachingTheBarElsewhere} of the ${report.gate.failedFrames} frames under ${report.gate.minCorrelation} reach it against one of them`);
    }
    const { strength, bodies } = report.gate;
    if (strength && bodies && !report.pass) {
      out(`edge strength and bodies, not judged: along the geometry's edges the output's gradient is ${strength.medianRatio} of the pack render's (median; lowest ${strength.lowestRatio} at clip frame ${strength.lowestFrame}); ${bodies.kept} of ${bodies.seen} bodies of ${bodies.minPx} px or more keep half their outline or more`);
    }
    const sky = report.gate.sky;
    if (sky) {
      const own = report.packOwn.sky;
      out(`sky, not judged: of the pixels the pack marks as sky, ${sky.medianShare ?? 'none'} are lit (luma over ${sky.lumaOver}) at the median frame and ${sky.worstShare ?? 'none'} at the most (flight frame ${sky.worstFrame ?? 'none'}); ${sky.framesOver} of ${sky.framesRead} frames have more than ${sky.overShare} of them lit${own ? `; the pack's own render: ${own.medianShare ?? 'none'} at the median frame, ${own.framesOver} frames over` : ''}`);
    }
    for (const w of report.windows ?? []) {
      out(`window ${w.index + 1}: clip frames ${w.clipFrames[0]}-${w.clipFrames[1]} (flight ${w.flightFrames[0]}-${w.flightFrames[1]}), ${w.reference.flightFrame === null ? (report.request.reference.asked === 'none' ? 'no reference' : 'reference picture from outside') : `reference flight frame ${w.reference.flightFrame}`}; worst ${w.gate.worstCorrelation} (clip frame ${w.gate.worstFrame}), median ${w.gate.medianCorrelation}, ${w.gate.failedFrames} below ${report.gate.minCorrelation}`);
    }
    if (report.dry) out('dry run: a pass here is the wiring, not a model.');
    if (report.source === 'disk') out('frames from disk: this says how these frames score, not how they were made.');
    return report.pass ? 0 : 1;
  } catch (error) {
    err(error instanceof UsageError ? `${error.message}\n\n${USAGE}` : `neural: ${(error as Error).message}`);
    return 2;
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) process.exitCode = await main(process.argv.slice(2));
