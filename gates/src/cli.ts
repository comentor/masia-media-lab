/**
 * `gates check <video.mp4> [options]`: measure a finished film once, hand the numbers to the gates, print the verdicts.
 * `gates shape <frames-dir|film.mp4> --pack <dir>` is the other command (shape-cli.ts): a model's output against a control pack.
 *
 * Exit code: 0 every gate passed (a gate that has nothing to judge, such as the seam gate with no second file, is skipped, and
 * does not fail unless --strict; a gate that could not measure what it was given fails), 1 a gate failed, 2 the command or a
 * tool was used wrongly (bad flag, missing file, no ffmpeg).
 */
import { readFile } from 'node:fs/promises';
import { basename } from 'node:path';
import { parseArgs } from 'node:util';
import { grabFrame, grabPairAt, measureAudio, measureVideo, probe, ToolError } from './ffmpeg.ts';
import { gateBlackFrozen } from './gates/black-frozen.ts';
import { gateCadence, type Span } from './gates/cadence.ts';
import { gateFlicker } from './gates/flicker.ts';
import { gateLoudness } from './gates/loudness.ts';
import { gateMedia } from './gates/media.ts';
import { diffFrames, gateSeam, type SeamInput } from './gates/seam.ts';
import { gateSidecar, readSidecar, type RungFact } from './gates/sidecar.ts';
import { detectMinS, gateSilence } from './gates/silence.ts';
import { exitCode, formatJson, formatTable, summarize, type Report } from './report.ts';
import { runShape } from './shape-cli.ts';
import { runSound } from './sound-cli.ts';
import { DEFAULTS, type Thresholds } from './thresholds.ts';
import type { GateResult, Loudness, MediaInfo, SilenceInterval, VideoSeries } from './types.ts';

export const GATE_IDS = ['media', 'cadence', 'black-frozen', 'loudness', 'silence', 'seam', 'flicker', 'sidecar'] as const;
export type GateId = (typeof GATE_IDS)[number];

export interface CheckOptions {
  readonly sidecar?: string;
  readonly prev?: string;
  /** Rendition files of the same cut, for the ladder check of the sidecar gate. */
  readonly rungs?: readonly string[];
  /** Cuts inside the file that must continue the picture: seconds, or `pN` for the start of page N of the sidecar. */
  readonly seams?: readonly string[];
  readonly expectFps?: number;
  readonly expectDurationS?: number;
  readonly expectWidth?: number;
  readonly expectHeight?: number;
  readonly soundRequired?: boolean;
  /** Stretches [fromS, toS] where a held picture is intended. */
  readonly hold?: ReadonlyArray<readonly [number, number]>;
  readonly targetLufs?: number;
  readonly maxTruePeakDb?: number;
  /** Only these gates run (default all). */
  readonly only?: readonly GateId[];
  readonly thresholds?: Thresholds;
  /** Called with a line of progress before each slow step. */
  readonly progress?: (line: string) => void;
}

const skipped = (id: GateId, why: string): GateResult => ({ id, status: 'SKIP', measured: why, rule: 'n/a', detail: [], data: {} });

async function readJson(file: string): Promise<unknown> {
  const text = await readFile(file, 'utf8');
  try {
    const value = JSON.parse(text) as unknown;
    // `null` would read as "no sidecar given" further down; a file that holds it is a sidecar that is not one
    return value === null ? 'not a JSON object: the file holds null' : value;
  } catch (error) {
    return `not JSON: ${(error as Error).message}`;
  }
}

function rungFact(file: string, info: MediaInfo): RungFact {
  return {
    name: basename(file),
    width: info.video?.width ?? 0,
    height: info.video?.height ?? 0,
    fps: info.video?.fps ?? null,
    frames: info.video?.packets ?? null,
    durationS: info.video?.durationS ?? info.durationS,
  };
}

function frameRate(series: VideoSeries): number {
  const n = series.t.length;
  const span = series.t[n - 1]! - series.t[0]!;
  return n > 1 && span > 0 ? (n - 1) / span : 0;
}

/** Measures and judges one film. Pure of the console: the caller prints. */
export async function check(file: string, opts: CheckOptions = {}): Promise<{ readonly results: GateResult[]; readonly facts: Record<string, string | number> }> {
  const th = opts.thresholds ?? DEFAULTS;
  const want = (id: GateId): boolean => !opts.only || opts.only.includes(id);
  const say = opts.progress ?? (() => undefined);

  say(`probing ${basename(file)}`);
  const info = await probe(file);
  const v = info.video;

  const needPicture = want('media') || want('cadence') || want('black-frozen') || want('flicker');
  let series: VideoSeries | null = null;
  if (v && needPicture) {
    say('decoding the picture (luma statistics of every frame)');
    series = await measureVideo(file);
  }

  const needSound = want('loudness') || want('silence');
  let loudness: Loudness | null = null;
  let silence: SilenceInterval[] | null = null;
  let audioDurationS: number | null = info.audio?.durationS ?? info.durationS;
  if (info.audio && needSound) {
    // A file that does not state how long its sound is (a recording written to a pipe, a header with a zero length) is still
    // measured: the pass reports the length it decoded, and a gate that could not be given a length fails, it does not skip.
    say('measuring the sound (EBU R128, silence)');
    const a = await measureAudio(file, th.silenceDb, detectMinS(th), audioDurationS);
    loudness = a.loudness;
    silence = a.silence;
    audioDurationS = a.durationS;
  }

  const fps = opts.expectFps ?? v?.fps ?? (series ? frameRate(series) : 0);
  const sidecarRaw = opts.sidecar ? await readJson(opts.sidecar) : null;
  const parsed = sidecarRaw === null ? null : readSidecar(sidecarRaw);
  const pages = parsed && 'sidecar' in parsed ? parsed.sidecar.pages : [];

  const results: GateResult[] = [];
  const noPicture = (id: GateId): GateResult => skipped(id, v ? 'the picture was not measured' : 'the file has no picture');

  if (want('media')) {
    results.push(
      gateMedia(
        { info, decoded: series ? { frames: series.t.length, lastPtsS: series.t[series.t.length - 1]! } : null },
        { fps: opts.expectFps, durationS: opts.expectDurationS, width: opts.expectWidth, height: opts.expectHeight, soundRequired: opts.soundRequired },
        th,
      ),
    );
  }

  if (want('cadence')) {
    if (!series || !(fps > 0)) results.push(noPicture('cadence'));
    else {
      const spans: Span[] = pages.map((p, i) => ({ label: `page ${i + 1}`, first: Math.round((p.startMs / 1000) * fps), end: Math.round(((p.startMs + p.pageMs) / 1000) * fps) }));
      results.push(gateCadence(series, fps, spans, th));
    }
  }

  if (want('black-frozen')) {
    if (!series || !(fps > 0)) results.push(noPicture('black-frozen'));
    else {
      const durationS = info.durationS ?? series.t[series.t.length - 1]! + 1 / fps;
      results.push(gateBlackFrozen(series, fps, durationS, { allowFrozen: (opts.hold ?? []).map(([fromS, toS]) => ({ fromS, toS })) }, th));
    }
  }

  if (want('loudness')) results.push(info.audio ? gateLoudness(loudness, { targetLufs: opts.targetLufs, truePeakMaxDb: opts.maxTruePeakDb }, th) : skipped('loudness', 'the file has no sound'));
  if (want('silence')) results.push(info.audio ? gateSilence(silence, audioDurationS, th) : skipped('silence', 'the file has no sound'));

  if (want('seam')) {
    const seams: SeamInput[] = [];
    if (opts.prev && v) {
      say(`comparing the last frame of ${basename(opts.prev)} with the first frame of ${basename(file)}`);
      const prevInfo = await probe(opts.prev);
      const pv = prevInfo.video;
      if (!pv) seams.push({ label: `${basename(opts.prev)} -> ${basename(file)}`, diff: null, sizes: 'the previous file has no picture' });
      else if (pv.width !== v.width || pv.height !== v.height) seams.push({ label: `${basename(opts.prev)} -> ${basename(file)}`, diff: null, sizes: `${pv.width}x${pv.height} against ${v.width}x${v.height}` });
      else {
        const [a, b] = await Promise.all([grabFrame(opts.prev, v.width, v.height, 'last'), grabFrame(file, v.width, v.height, 'first')]);
        seams.push({ label: `${basename(opts.prev)} -> ${basename(file)}`, diff: diffFrames(a.rgb, b.rgb, v.width, v.height, th.seamBigLevels) });
      }
    }
    for (const token of opts.seams ?? []) {
      if (!v || !(fps > 0)) break;
      const page = /^p(\d+)$/.exec(token);
      let atS: number;
      let label: string;
      if (page) {
        const p = pages[Number(page[1]) - 1];
        if (!p) {
          seams.push({ label: `page ${page[1]}`, diff: null, sizes: 'no such page in the sidecar (give --sidecar)' });
          continue;
        }
        atS = p.startMs / 1000;
        label = `page ${Number(page[1]) - 1} -> page ${page[1]}`;
      } else {
        atS = Number(token);
        label = `${atS} s`;
      }
      const n = Math.round(atS * fps);
      if (!Number.isFinite(atS) || n < 1) {
        seams.push({ label, diff: null, sizes: 'not a cut inside the file' });
        continue;
      }
      say(`comparing the frames either side of ${label}`);
      const pair = await grabPairAt(file, v.width, v.height, fps, n);
      seams.push({ label, diff: diffFrames(pair.before.rgb, pair.after.rgb, v.width, v.height, th.seamBigLevels) });
    }
    results.push(gateSeam(seams, th));
  }

  if (want('flicker')) results.push(series && fps > 0 ? gateFlicker(series, fps, th) : noPicture('flicker'));

  if (want('sidecar')) {
    const master: RungFact = { ...rungFact(file, info), frames: series ? series.t.length : (v?.packets ?? null) };
    const ladder: RungFact[] = [];
    for (const rung of opts.rungs ?? []) {
      say(`probing ${basename(rung)}`);
      ladder.push(rungFact(rung, await probe(rung)));
    }
    results.push(gateSidecar(sidecarRaw, { master, ladder }, th));
  }

  const facts: Record<string, string | number> = {
    file: basename(file),
    size: v ? `${v.width}x${v.height}` : 'no picture',
    fps: fps > 0 ? Number(fps.toFixed(3)) : 0,
    durationS: info.durationS === null ? 0 : Number(info.durationS.toFixed(3)),
  };
  return { results, facts };
}

const USAGE = `gates check <video.mp4> [options]

Measures a finished film and judges it by eight gates: media (length, fps, size), cadence (repeated and double-step
frames), black-frozen, loudness (EBU R128, true peak), silence, seam, flicker, sidecar. Prints a PASS/FAIL table.

  --sidecar <cut.json>        the cut's sidecar: its pages become the spans of the cadence gate, and it is checked itself
  --rung <file.mp4>           another rendition of the same cut (repeatable): the ladder check of the sidecar gate
  --prev <prev.mp4>           the scene before this one: its last frame must continue into this first frame
  --seams <list>              cuts inside the file that must continue the picture: seconds or pN (start of page N), comma-separated
  --expect-fps <n>            the frame rate the film must have (default: do not check, use the file's own)
  --expect-duration <s>       the length it must have, within ${DEFAULTS.durationTolS} s
  --expect-size <WxH>         the picture size it must have
  --no-sound                  the film may be silent (loudness and silence are skipped)
  --hold <a-b,c-d>            stretches in seconds where a held picture is meant (the frozen-frame rule is lifted)
  --target-lufs <n>           integrated loudness target (default ${DEFAULTS.targetLufs}, +/- ${DEFAULTS.lufsTolLu} LU)
  --max-true-peak <n>         true peak ceiling in dBTP (default ${DEFAULTS.truePeakMaxDb})
  --strict-cadence            count every repeated or double-step frame, not only those outside the picture's own jitter
  --seam-exact                a seam must match to the last bit (for lossless frames); default is mean + share of big differences
  --only <ids>                run only these gates, comma-separated (${GATE_IDS.join(', ')})
  --json                      print the verdicts as JSON
  --strict                    a skipped gate fails the run
  -v, --verbose               print the particulars of every gate, not only the failing ones
  --rules                     print the rule each gate judged by
  -h, --help

Exit code: 0 pass, 1 a gate failed, 2 bad usage or no ffmpeg.

A ninth gate has its own command: gates shape <frames-dir|film.mp4> --pack <dir> (gates shape --help).
The voice gates have theirs: gates sound <film.json> [--master <file>] (gates sound --help).`;

class UsageError extends Error {}

function number(name: string, raw: string | undefined): number | undefined {
  if (raw === undefined) return undefined;
  const n = Number(raw);
  if (!Number.isFinite(n)) throw new UsageError(`--${name} wants a number, got '${raw}'`);
  return n;
}

function parseHold(raw: string | undefined): Array<readonly [number, number]> {
  if (!raw) return [];
  return raw.split(',').map((part) => {
    const m = /^\s*(\d+(?:\.\d+)?)\s*-\s*(\d+(?:\.\d+)?)\s*$/.exec(part);
    if (!m) throw new UsageError(`--hold wants a-b pairs of seconds, got '${part}'`);
    return [Number(m[1]), Number(m[2])] as const;
  });
}

export async function run(argv: readonly string[], out: (line: string) => void = console.log, err: (line: string) => void = console.error): Promise<number> {
  if (argv[0] === 'shape') return runShape(argv.slice(1), out, err);
  if (argv[0] === 'sound') return runSound(argv.slice(1), out, err);
  let parsed;
  try {
    parsed = parseArgs({
      args: [...argv],
      allowPositionals: true,
      options: {
        sidecar: { type: 'string' },
        rung: { type: 'string', multiple: true },
        prev: { type: 'string' },
        seams: { type: 'string' },
        'expect-fps': { type: 'string' },
        'expect-duration': { type: 'string' },
        'expect-size': { type: 'string' },
        'no-sound': { type: 'boolean' },
        hold: { type: 'string' },
        'target-lufs': { type: 'string' },
        'max-true-peak': { type: 'string' },
        'strict-cadence': { type: 'boolean' },
        'seam-exact': { type: 'boolean' },
        only: { type: 'string' },
        json: { type: 'boolean' },
        strict: { type: 'boolean' },
        verbose: { type: 'boolean', short: 'v' },
        rules: { type: 'boolean' },
        help: { type: 'boolean', short: 'h' },
      },
    });
  } catch (error) {
    err(`${(error as Error).message}\n\n${USAGE}`);
    return 2;
  }
  const { values, positionals } = parsed;
  if (values.help || positionals.length === 0) {
    out(USAGE);
    return values.help ? 0 : 2;
  }
  if (positionals[0] !== 'check' || positionals.length !== 2) {
    err(`usage: gates check <video.mp4> [options]  (gates --help for the options)`);
    return 2;
  }
  const file = positionals[1]!;

  try {
    const size = values['expect-size'] ? /^(\d+)x(\d+)$/.exec(values['expect-size']) : null;
    if (values['expect-size'] && !size) throw new UsageError(`--expect-size wants WxH, got '${values['expect-size']}'`);
    const only = values.only ? values.only.split(',').map((s) => s.trim()) : undefined;
    for (const id of only ?? []) if (!(GATE_IDS as readonly string[]).includes(id)) throw new UsageError(`--only: no gate '${id}' (${GATE_IDS.join(', ')})`);
    let thresholds: Thresholds = DEFAULTS;
    if (values['strict-cadence']) thresholds = { ...thresholds, cadenceNoiseK: 0 };
    if (values['seam-exact']) thresholds = { ...thresholds, seamMaxAbs: 0, seamMeanAbs: 0, seamBigShare: 0 };

    const { results, facts } = await check(file, {
      sidecar: values.sidecar,
      prev: values.prev,
      rungs: values.rung,
      seams: values.seams ? values.seams.split(',').map((s) => s.trim()).filter(Boolean) : undefined,
      expectFps: number('expect-fps', values['expect-fps']),
      expectDurationS: number('expect-duration', values['expect-duration']),
      expectWidth: size ? Number(size[1]) : undefined,
      expectHeight: size ? Number(size[2]) : undefined,
      soundRequired: values['no-sound'] ? false : undefined,
      hold: parseHold(values.hold),
      targetLufs: number('target-lufs', values['target-lufs']),
      maxTruePeakDb: number('max-true-peak', values['max-true-peak']),
      only: only as GateId[] | undefined,
      thresholds,
      progress: values.json ? undefined : (line) => err(`... ${line}`),
    });
    const report: Report = summarize(basename(file), results, Boolean(values.strict));
    if (values.json) out(formatJson(report, { facts }));
    else out(formatTable(report, `gates check ${facts.file}  (${facts.size}, ${facts.fps} fps, ${facts.durationS} s)`, { verbose: Boolean(values.verbose), rules: Boolean(values.rules) }));
    return exitCode(report);
  } catch (error) {
    if (error instanceof UsageError || error instanceof ToolError) {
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
