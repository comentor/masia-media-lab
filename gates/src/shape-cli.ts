/**
 * `gates shape <frames-dir|film.mp4> --pack <dir> [options]`: did a model's output keep the geometry of the control pack?
 *
 * Exit code: 0 the shapes held, 1 they did not (or the clip and the pack cannot be compared), 2 the command was used wrongly
 * (bad flag, missing file, a directory that is not a pack, no ffmpeg for a film).
 */
import { basename } from 'node:path';
import { parseArgs } from 'node:util';
import { ToolError } from './ffmpeg.ts';
import { gateShape } from './gates/shape.ts';
import { exitCode, formatJson, formatTable, summarize } from './report.ts';
import { readPack, scoreClip, sourceOf } from './shape-check.ts';
import { DEFAULTS, type Thresholds } from './thresholds.ts';

export const SHAPE_USAGE = `gates shape <frames-dir|film.mp4> --pack <dir> [options]

Holds a model's output against the control pack it was made under (city/README.md): the pack's geometry edges (depth
discontinuities and id boundaries, the sky silhouette among them) against the luminance edges of every output frame. No model
of its own. Frame i of the clip answers frame written[i] of the pack, so the two must have the same number of frames and the
same size. The worst frame decides.

  --pack <dir>                the control pack (manifest.json, camera.json, depth/, ids/)
  --min-correlation <n>       every frame's edge correlation must reach this (default ${DEFAULTS.shapeCorrMin}, measured at 1280 wide)
  --own                       judge each frame at the lower of the bar and the pack's own render's reading of that frame less a margin: the
                              pack's beauty frames are read by this same gate first (default: every frame at the bar)
  --own-margin <n>            the margin below the pack's own reading (default ${DEFAULTS.shapeOwnMargin}); implies --own
  --soft <share>              the edge maps are softened by this share of the width before correlating (default ${DEFAULTS.shapeSoftFrac})
  --temporal <n>              diagnostic, never judged: also read every frame against the pack frames up to n places before and after
                              its own, and say when the shapes are there at another frame (default 0: off)
  --strength                  diagnostic, never judged: also read the pack's own beauty frames, and say how hard the output's edges are
                              along the geometry's, as a share of the render's (1 is as hard)
  --bodies <px>               diagnostic, never judged: for the pack's bodies at least this many pixels across, say how many keep half
                              their outline or more in the output (default 0: off)
  --sky                       diagnostic, never judged: of the pixels the pack marks as sky (clear of its bodies), say how many are lit in the
                              output (luma over ${DEFAULTS.shapeSkyLuma}): the correlation reads edges and no colour, so it cannot fail a black sky gone blue
  --json                      print the verdict as JSON, with every frame's numbers
  -v, --verbose               print the worst frame even when the gate passes
  --rules                     print the rule the gate judged by
  -h, --help

Exit code: 0 the shapes held, 1 they did not, 2 bad usage.`;

class UsageError extends Error {}

function number(name: string, raw: string | undefined): number | undefined {
  if (raw === undefined) return undefined;
  const n = Number(raw);
  if (!Number.isFinite(n)) throw new UsageError(`--${name} wants a number, got '${raw}'`);
  return n;
}

export async function runShape(argv: readonly string[], out: (line: string) => void, err: (line: string) => void): Promise<number> {
  let parsed;
  try {
    parsed = parseArgs({
      args: [...argv],
      allowPositionals: true,
      options: {
        pack: { type: 'string' },
        'min-correlation': { type: 'string' },
        soft: { type: 'string' },
        own: { type: 'boolean' },
        'own-margin': { type: 'string' },
        temporal: { type: 'string' },
        strength: { type: 'boolean' },
        bodies: { type: 'string' },
        sky: { type: 'boolean' },
        json: { type: 'boolean' },
        verbose: { type: 'boolean', short: 'v' },
        rules: { type: 'boolean' },
        help: { type: 'boolean', short: 'h' },
      },
    });
  } catch (error) {
    err(`${(error as Error).message}\n\n${SHAPE_USAGE}`);
    return 2;
  }
  const { values, positionals } = parsed;
  if (values.help) {
    out(SHAPE_USAGE);
    return 0;
  }
  if (positionals.length !== 1 || !values.pack) {
    err(`usage: gates shape <frames-dir|film.mp4> --pack <dir>  (gates shape --help for the options)`);
    return 2;
  }
  const path = positionals[0]!;
  try {
    const thresholds: Thresholds = {
      ...DEFAULTS,
      shapeCorrMin: number('min-correlation', values['min-correlation']) ?? DEFAULTS.shapeCorrMin,
      shapeSoftFrac: number('soft', values.soft) ?? DEFAULTS.shapeSoftFrac,
      shapeOwnMargin: number('own-margin', values['own-margin']) ?? DEFAULTS.shapeOwnMargin,
    };
    if (thresholds.shapeOwnMargin < 0 || thresholds.shapeOwnMargin > 1) throw new UsageError(`--own-margin wants a number from 0 to 1, got '${values['own-margin']}'`);
    const temporalRadius = number('temporal', values.temporal) ?? 0;
    if (!Number.isInteger(temporalRadius) || temporalRadius < 0 || temporalRadius > 10) throw new UsageError(`--temporal wants a whole number from 0 to 10, got '${values.temporal}'`);
    const bodiesPx = number('bodies', values.bodies) ?? 0;
    if (bodiesPx < 0 || bodiesPx > 1000) throw new UsageError(`--bodies wants a number of pixels from 0 to 1000, got '${values.bodies}'`);
    const pack = await readPack(values.pack);
    const clip = await scoreClip(await sourceOf(path), pack, { thresholds, temporalRadius, edgeStrength: Boolean(values.strength), bodiesPx, sky: Boolean(values.sky), own: Boolean(values.own) || values['own-margin'] !== undefined, progress: values.json ? undefined : (line) => err(`... ${line}`) });
    const report = summarize(basename(path), [gateShape(clip, thresholds)], false);
    if (values.json) out(formatJson(report, { facts: { file: basename(path), pack: `${pack.width}x${pack.height}, ${pack.written.length} frames` } }));
    else out(formatTable(report, `gates shape ${basename(path)}  (pack ${pack.width}x${pack.height}, ${pack.written.length} frames)`, { verbose: Boolean(values.verbose), rules: Boolean(values.rules) }));
    return exitCode(report);
  } catch (error) {
    if (error instanceof UsageError || error instanceof ToolError) {
      err(error.message);
      return 2;
    }
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      err(`no such file: ${(error as NodeJS.ErrnoException).path ?? path}`);
      return 2;
    }
    throw error;
  }
}
