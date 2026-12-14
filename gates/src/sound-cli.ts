/**
 * `gates sound <film.json> [options]`: the film's voice and its mix, judged in one language.
 *
 * Exit code: 0 every gate passed (a skipped gate does not fail unless --strict), 1 a gate failed, 2 the command was used
 * wrongly (bad flag, missing file, a spec that is not a film, no ffmpeg).
 */
import { basename } from 'node:path';
import { parseArgs } from 'node:util';
import { ToolError } from './ffmpeg.ts';
import { exitCode, formatJson, formatTable, summarize } from './report.ts';
import { checkSound, SpecError } from './sound-check.ts';
import { DEFAULTS, type Thresholds } from './thresholds.ts';

export const SOUND_USAGE = `gates sound <film.json> [options]

Judges a film's sound in one language from its spec, its files and (given) its mixed master:
voice-missing (a sentence without a picked take), voice-stale (a take of words the sentence no longer has), voice-fit (a take
longer than its sentence), voice-overlap (two voices at once), voice-over-bed (the bed under each voice clip at least
${DEFAULTS.voiceOverBedLu} LU below it, measured on the files as the mix plays them) and loudness (the master, EBU R128).

  --lang <code>               the language to judge (default: the film's first)
  --master <file>             the mixed master of that language (film mix or film render): its loudness is judged
  --voice-over-bed <LU>       how far the bed must sit under the voice (default ${DEFAULTS.voiceOverBedLu})
  --target-lufs <n>           integrated loudness target of the master (default ${DEFAULTS.targetLufs}, +/- ${DEFAULTS.lufsTolLu} LU)
  --max-true-peak <n>         true peak ceiling in dBTP (default ${DEFAULTS.truePeakMaxDb})
  --no-levels                 judge from the spec alone: no file is measured (voice-over-bed is skipped)
  --json                      print the verdicts as JSON
  --strict                    a skipped gate fails the run
  -v, --verbose               print the particulars of every gate, not only the failing ones
  --rules                     print the rule each gate judged by
  -h, --help

Exit code: 0 pass, 1 a gate failed, 2 bad usage.`;

class UsageError extends Error {}

function number(name: string, raw: string | undefined): number | undefined {
  if (raw === undefined) return undefined;
  const n = Number(raw);
  if (!Number.isFinite(n)) throw new UsageError(`--${name} wants a number, got '${raw}'`);
  return n;
}

export async function runSound(argv: readonly string[], out: (line: string) => void, err: (line: string) => void): Promise<number> {
  let parsed;
  try {
    parsed = parseArgs({
      args: [...argv],
      allowPositionals: true,
      options: {
        lang: { type: 'string' },
        master: { type: 'string' },
        'voice-over-bed': { type: 'string' },
        'target-lufs': { type: 'string' },
        'max-true-peak': { type: 'string' },
        'no-levels': { type: 'boolean' },
        json: { type: 'boolean' },
        strict: { type: 'boolean' },
        verbose: { type: 'boolean', short: 'v' },
        rules: { type: 'boolean' },
        help: { type: 'boolean', short: 'h' },
      },
    });
  } catch (error) {
    err(`${(error as Error).message}\n\n${SOUND_USAGE}`);
    return 2;
  }
  const { values, positionals } = parsed;
  if (values.help) {
    out(SOUND_USAGE);
    return 0;
  }
  if (positionals.length !== 1) {
    err('usage: gates sound <film.json>  (gates sound --help for the options)');
    return 2;
  }
  const file = positionals[0]!;
  try {
    const thresholds: Thresholds = { ...DEFAULTS, voiceOverBedLu: number('voice-over-bed', values['voice-over-bed']) ?? DEFAULTS.voiceOverBedLu };
    const { results, facts } = await checkSound(file, {
      lang: values.lang,
      master: values.master,
      targetLufs: number('target-lufs', values['target-lufs']),
      maxTruePeakDb: number('max-true-peak', values['max-true-peak']),
      levels: !values['no-levels'],
      thresholds,
      progress: values.json ? undefined : (line) => err(`... ${line}`),
    });
    const report = summarize(basename(file), results, Boolean(values.strict));
    if (values.json) out(formatJson(report, { facts }));
    else out(formatTable(report, `gates sound ${basename(file)}  (${facts.lang}, ${facts.voiced} of ${facts.sentences} sentences voiced, bed: ${facts.bed})`, { verbose: Boolean(values.verbose), rules: Boolean(values.rules) }));
    return exitCode(report);
  } catch (error) {
    if (error instanceof UsageError || error instanceof ToolError || error instanceof SpecError) {
      err(error.message);
      return 2;
    }
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      err(`no such file: ${(error as NodeJS.ErrnoException).path ?? file}`);
      return 2;
    }
    throw error;
  }
}
