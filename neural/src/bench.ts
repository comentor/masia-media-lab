/**
 * The control bench: one model, one pack, one seed, run twice, with the pack's control and without it, and read by the same gates.
 *
 *   with      the adapter as it is meant to run (`control: on`): the pack's depth, edges or beauty frames go to the model
 *   without   the same adapter, prompt, seed, length and size with `control: off`: only the first frame or the text, as the model
 *             allows (each adapter's header says which); for the upscaler (topaz), "without" is the clip before it
 *
 * Each side is a neural pass (`pass.ts`) in `<out>/with` and `<out>/without`. The record, `bench.json`, keeps what the table needs and
 * nothing of this machine's paths: the scene, the clip, the model on each side, the three readings (shape, sky, flicker), whether the
 * side passed, its cost and its time, and where its numbers came from (the commit, whether the tree was clean, a hash of the gates'
 * thresholds, the platform). `sheet.jpg` beside it shows five moments of the clip: the pack's beauty frame, without, with.
 * `benchTable` makes the Markdown table from every record under a folder.
 */
import { spawn } from 'node:child_process';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { decodePng, measurementProvenance, type GitRunner, type MeasurementProvenance } from '@masia-media-lab/gates';
import type { Rgba } from '@masia-media-lab/gen';
import { adapterOf, type AdapterConfig, type Cost } from './adapter.ts';
import { contactSheet, sheetPng } from './contact.ts';
import { FFMPEG } from './control.ts';
import type { FlickerNumbers, ShapeNumbers, SkyNumbers } from './contract.ts';
import { framePath, readControlPack } from './pack.ts';
import { PASS_FPS, runPass, underText, type PassJournal } from './pass.ts';

export const ARMS = ['with', 'without'] as const;
export type Arm = (typeof ARMS)[number];

export interface BenchOptions {
  readonly pack: string;
  readonly adapter: string;
  readonly adapterConfig?: AdapterConfig;
  /** Where the two passes go (frames, videos, journals): a scratch folder. */
  readonly out: string;
  /** Where bench.json and sheet.jpg go (default: `out`): the folder that is kept. */
  readonly record?: string;
  /** The scene the pack is of (`city`, `island`): the table's first column. */
  readonly scene: string;
  /** The clip's name within the scene (default `<scene>-s<seed>`): two records of one clip are two runs of it. */
  readonly clip?: string;
  /** The model's name in the table (default: the "with" side's model). */
  readonly label?: string;
  readonly seed: number;
  readonly prompt?: string;
  readonly fps?: number;
  /** Which sides to run (default both). A side not run is kept from a record already in `record`. */
  readonly arms?: readonly Arm[];
  readonly progress?: (line: string) => void;
  /** Test seam: how git is asked for the commit and the tree's state. */
  readonly git?: GitRunner;
}

export interface BenchSide {
  readonly model: string;
  readonly what: string;
  readonly pass: boolean;
  readonly gates: { readonly shape: ShapeNumbers; readonly sky?: SkyNumbers; readonly flicker?: FlickerNumbers };
  readonly cost: Cost | null;
  readonly wallTimeS: number;
  readonly notes: readonly string[];
  /**
   * Where the side's numbers came from: the commit, whether the tree was clean, a hash of the gates' thresholds, the platform. A side
   * of its own, since a side can be run again later and join the record. Sides written before the field was added have none.
   */
  readonly provenance?: MeasurementProvenance;
}

export interface BenchRecord {
  readonly kind: 'control-bench';
  readonly version: 1;
  readonly scene: string;
  readonly clip: string;
  readonly label: string;
  readonly adapter: string;
  /** Where the model ran: on this machine (a GPU worker) or at a provider (a key). */
  readonly where: 'this machine' | 'provider';
  readonly seed: number;
  readonly fps: number;
  readonly prompt: string | null;
  readonly pack: { readonly engine: string; readonly contentHash: string; readonly frames: number; readonly width: number; readonly height: number };
  readonly sides: { readonly with?: BenchSide; readonly without?: BenchSide };
  readonly ranAt: string;
  /** The sheet's file name beside the record, or null when it could not be made. */
  readonly sheet: string | null;
}

const NAME = /^[a-z0-9][a-z0-9_-]{0,47}$/;

/** A path of this machine in a line of text (a drive's, or under a home or temp folder), cut to its last two names: the record is published. */
const MACHINE_PATH = /(?:(?<![A-Za-z0-9])[A-Za-z]:[\\/]|\/(?:home|Users|tmp|var|mnt|private)\/)[^\s'"`),;]*/g;
export const withoutPaths = (line: string): string =>
  line.replace(MACHINE_PATH, (path) => `…/${path.split(/[\\/]+/).filter(Boolean).slice(-2).join('/')}`);

function sideOf(j: PassJournal, provenance: MeasurementProvenance): BenchSide {
  return { model: j.model, what: withoutPaths(j.adapter.what), pass: j.pass, gates: j.record.gates, cost: j.cost, wallTimeS: j.wallTimeS.total, notes: j.notes.map(withoutPaths), provenance };
}

/** This package's own folder: where git is asked which commit a record was made at. */
const OWN_DIR = fileURLToPath(new URL('..', import.meta.url));

/**
 * The provenance of a record this package writes (the gates' `measurementProvenance`): git is asked in this package's folder, and
 * untracked files under the folders the run writes to do not make the tree dirty. Taken before the run writes anything. Git's own
 * words, when it could not answer, lose their paths: the record is published.
 */
export async function recordProvenance(outputDirs: readonly string[], git?: GitRunner): Promise<MeasurementProvenance> {
  const p = await measurementProvenance({ cwd: OWN_DIR, outputDirs, ...(git ? { git } : {}) });
  return p.gitNote === undefined ? p : { ...p, gitNote: withoutPaths(p.gitNote) };
}

// what a record's reader checks a field for (the steer records are read with the same three)
export const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
export const isText = (v: unknown): v is string => typeof v === 'string' && v !== '';
export const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** What is wrong with a record's provenance, as sentences (none: nothing). A record written before the field was added has none, and that is no fault. */
export function provenanceProblems(p: unknown, at: string): string[] {
  if (p === undefined) return [];
  if (!isObject(p)) return [`${at} is not an object`];
  const out: string[] = [];
  if (p['commit'] !== null && !isText(p['commit'])) out.push(`${at}.commit is neither null nor a commit`);
  if (p['clean'] !== null && typeof p['clean'] !== 'boolean') out.push(`${at}.clean is neither null nor true or false`);
  if (!isText(p['thresholdsHash'])) out.push(`${at}.thresholdsHash is missing`);
  const platform = p['platform'];
  if (!isObject(platform) || !isText(platform['os']) || !isText(platform['arch']) || !isText(platform['node'])) out.push(`${at}.platform is not an os, an arch and a Node version`);
  return out;
}

/** What is wrong with the shape of one side of a record, as sentences (none: nothing). */
function sideProblems(side: unknown, arm: string): string[] {
  if (!isObject(side)) return [`sides.${arm} is not an object`];
  const out: string[] = [];
  if (!isText(side['model'])) out.push(`sides.${arm}.model is not a name`);
  if (typeof side['pass'] !== 'boolean') out.push(`sides.${arm}.pass is not true or false`);
  const gates = side['gates'];
  const shape = isObject(gates) ? gates['shape'] : undefined;
  if (!isObject(shape)) out.push(`sides.${arm}.gates.shape is not an object`);
  else {
    for (const key of ['frames', 'failedFrames', 'worstCorrelation', 'medianCorrelation'] as const) if (!isNum(shape[key])) out.push(`sides.${arm}.gates.shape.${key} is not a number`);
    if (shape['status'] !== 'PASS' && shape['status'] !== 'FAIL') out.push(`sides.${arm}.gates.shape.status is not PASS or FAIL`);
  }
  if (side['cost'] !== null && !isObject(side['cost'])) out.push(`sides.${arm}.cost is neither null nor an object`);
  out.push(...provenanceProblems(side['provenance'], `sides.${arm}.provenance`));
  return out;
}

/** What is wrong with the shape of a `bench.json` that says it is a control bench, as sentences (none: nothing). Only what the table reads. */
export function recordProblems(r: unknown): string[] {
  if (!isObject(r)) return ['it is not an object'];
  const out: string[] = [];
  if (r['kind'] !== 'control-bench') out.push(`kind is not "control-bench"`);
  if (r['version'] !== 1) out.push('version is not 1');
  for (const key of ['scene', 'clip', 'label', 'adapter'] as const) if (!isText(r[key])) out.push(`${key} is not a name`);
  if (r['where'] !== 'this machine' && r['where'] !== 'provider') out.push('where is neither "this machine" nor "provider"');
  if (!isNum(r['seed'])) out.push('seed is not a number');
  const pack = r['pack'];
  if (!isObject(pack) || !isText(pack['contentHash'])) out.push('pack.contentHash is missing');
  const sides = r['sides'];
  if (!isObject(sides)) out.push('sides is not an object');
  else {
    const present = ARMS.filter((arm) => sides[arm] !== undefined);
    if (present.length === 0) out.push('sides has neither with nor without');
    for (const arm of present) out.push(...sideProblems(sides[arm], arm));
  }
  return out;
}

/**
 * The JSON of a file, or null when there is no such file. A file that is there and cannot be read as JSON, or is not a record of a
 * control bench, is an error naming it: a record that is skipped or written over without a word is a table that is wrong without a word.
 */
async function readRecord(file: string): Promise<BenchRecord | null> {
  let text: string;
  try {
    text = await readFile(file, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    throw new Error(`${file} is not JSON (${(error as Error).message}): mend or remove it`);
  }
  const problems = recordProblems(parsed);
  if (problems.length > 0) throw new Error(`${file} is not a record of a control bench: ${problems.join('; ')}`);
  return parsed as BenchRecord;
}

/** An 8-bit PNG (grey or colour) as RGBA, for a sheet. */
export async function pngFrame(file: string): Promise<Rgba> {
  const img = decodePng(await readFile(file));
  if (img.depth !== 8) throw new Error(`${file}: not an 8-bit PNG`);
  const data = new Uint8Array(img.width * img.height * 4);
  for (let p = 0; p < img.width * img.height; p += 1) {
    const c = img.channels;
    const g = img.samples[p * c]!;
    data[p * 4] = g;
    data[p * 4 + 1] = c >= 3 ? img.samples[p * c + 1]! : g;
    data[p * 4 + 2] = c >= 3 ? img.samples[p * c + 2]! : g;
    data[p * 4 + 3] = 255;
  }
  return { width: img.width, height: img.height, data };
}

/** A PNG to a JPEG by ffmpeg (quality 4 on its 2 to 31 scale), small enough for a README. */
export function jpegOf(png: Uint8Array, file: string): Promise<void> {
  return new Promise((done, fail) => {
    const child = spawn(FFMPEG, ['-hide_banner', '-v', 'error', '-y', '-f', 'image2pipe', '-c:v', 'png', '-i', '-', '-q:v', '4', file], { stdio: ['pipe', 'ignore', 'pipe'] });
    let err = '';
    child.stderr.on('data', (d: Buffer) => {
      err += d.toString('utf8');
    });
    child.on('error', fail);
    child.on('close', (code) => (code === 0 ? done() : fail(new Error(`ffmpeg could not write ${file}: ${err.trim()}`))));
    child.stdin.end(png);
  });
}

/** Five moments of the clip, one a row: the pack's beauty frame, the side without control, the side with it. */
async function writeSheet(packDir: string, out: string, frames: number, file: string): Promise<void> {
  const pack = await readControlPack(packDir);
  const at = [...new Set([0, 0.25, 0.5, 0.75, 1].map((t) => Math.round(t * (frames - 1))))];
  const rows: Rgba[][] = [];
  for (const k of at) {
    const row = [await pngFrame(framePath(pack, 'frames', pack.written[k]!))];
    for (const arm of ['without', 'with'] as const) {
      const f = join(out, arm, 'frames', `f${String(k).padStart(4, '0')}.png`);
      row.push(await pngFrame(f).catch(() => ({ width: pack.width, height: pack.height, data: new Uint8Array(pack.width * pack.height * 4) })));
    }
    rows.push(row);
  }
  await jpegOf(sheetPng(contactSheet(rows, 320)), file);
}

/** Runs the pair (or the sides asked for) and writes the record. A side that breaks throws; one that fails a gate is a record that says so. */
export async function runBench(opts: BenchOptions): Promise<BenchRecord> {
  const say = opts.progress ?? (() => undefined);
  if (!NAME.test(opts.scene)) throw new Error(`the scene is a short lower-case name, got "${opts.scene}"`);
  const clip = opts.clip ?? `${opts.scene}-s${opts.seed}`;
  if (!NAME.test(clip)) throw new Error(`the clip is a short lower-case name, got "${clip}"`);
  const arms = opts.arms ?? ARMS;
  const fps = opts.fps ?? PASS_FPS;
  const out = resolve(opts.out);
  const keep = resolve(opts.record ?? opts.out);
  await mkdir(keep, { recursive: true });
  const before = await readRecord(join(keep, 'bench.json'));
  const kept = before && before.adapter === opts.adapter && before.seed === opts.seed && before.clip === clip ? before.sides : {};
  const sides: { with?: BenchSide; without?: BenchSide } = { ...kept };
  const provenance = await recordProvenance([out, keep], opts.git);
  for (const arm of arms) {
    say(`bench: ${arm} control, ${opts.adapter}, ${clip}, seed ${opts.seed}`);
    const journal = await runPass({
      pack: opts.pack,
      adapter: opts.adapter,
      adapterConfig: { ...(opts.adapterConfig ?? {}), control: arm === 'with' ? 'on' : 'off' },
      out: join(out, arm),
      seed: opts.seed,
      runId: `${clip}-${arm}`.slice(0, 64),
      fps,
      ...(opts.prompt !== undefined ? { prompt: opts.prompt } : {}),
      progress: say,
    });
    sides[arm] = sideOf(journal, provenance);
    const s = journal.record.gates.shape;
    say(`bench: ${arm}: shape ${s.status}, ${underText([s])}, worst ${s.worstCorrelation}${journal.cost ? `; cost ${journal.cost.amount} ${journal.cost.unit}` : ''}`);
  }
  const info = (await adapterOf(opts.adapter, { ...(opts.adapterConfig ?? {}), control: 'on' })).describe();
  const read = await readControlPack(opts.pack);
  const pack: BenchRecord['pack'] = { engine: read.engine, contentHash: read.contentHash, frames: read.written.length, width: read.width, height: read.height };
  let sheet: string | null = 'sheet.jpg';
  try {
    await writeSheet(opts.pack, out, pack.frames, join(keep, 'sheet.jpg'));
  } catch (error) {
    say(`bench: no sheet (${(error as Error).message})`);
    sheet = before?.sheet ?? null;
  }
  const record: BenchRecord = {
    kind: 'control-bench',
    version: 1,
    scene: opts.scene,
    clip,
    label: opts.label ?? sides.with?.model ?? info.model,
    adapter: opts.adapter,
    where: info.needs === 'api-key' ? 'provider' : 'this machine',
    seed: opts.seed,
    fps,
    prompt: opts.prompt ?? null,
    pack,
    sides,
    ranAt: new Date().toISOString(),
    sheet,
  };
  await writeFile(join(keep, 'bench.json'), `${JSON.stringify(record, null, 2)}\n`);
  return record;
}

/** Every bench.json under a folder, with its path relative to it, in path order. */
export async function benchRecords(dir: string): Promise<{ path: string; record: BenchRecord }[]> {
  const root = resolve(dir);
  const found: { path: string; record: BenchRecord }[] = [];
  const seen = new Map<string, string>();
  const walk = async (at: string): Promise<void> => {
    for (const e of (await readdir(at, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
      const p = join(at, e.name);
      if (e.isDirectory()) await walk(p);
      else if (e.name === 'bench.json') {
        const record = await readRecord(p);
        const rel = relative(root, p).replace(/\\/g, '/');
        // one run recorded twice (the same clip, seed, adapter and model name in two folders) is counted twice by the table
        const key = [record!.scene, record!.clip, record!.label, record!.adapter, record!.seed].join('\u0000');
        const twin = seen.get(key);
        if (twin !== undefined) throw new Error(`${p} records the same run as ${join(root, twin)} (scene ${record!.scene}, clip ${record!.clip}, ${record!.label}, seed ${record!.seed}): one of the two is to go`);
        seen.set(key, rel);
        found.push({ path: rel, record: record! });
      }
    }
  };
  await walk(root);
  return found;
}

const median = (xs: readonly number[]): number => {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
};
const f2 = (x: number): string => x.toFixed(2);

/**
 * A row's shape cell: runs that passed of N, frames under the gate's 0.65 of all frames and then under the relative bar, the worst
 * frame of all, the median of the medians.
 */
export function shapeCell(sides: readonly BenchSide[]): string {
  const sh = sides.map((s) => s.gates.shape);
  const passed = sh.filter((s) => s.status === 'PASS').length;
  return `**${passed}/${sh.length} pass** · ${underText(sh)} · worst ${f2(Math.min(...sh.map((s) => s.worstCorrelation)))} · median ${f2(median(sh.map((s) => s.medianCorrelation)))}`;
}

export function skyCell(sides: readonly BenchSide[]): string {
  const sky = sides.map((s) => s.gates.sky).filter((s): s is SkyNumbers => s !== undefined);
  if (sky.length === 0) return 'not read';
  const med = sky.map((s) => s.medianShare).filter((x): x is number => x !== null);
  const worst = sky.map((s) => s.worstShare).filter((x): x is number => x !== null);
  const over = sky.reduce((n, s) => n + s.framesOver, 0);
  const read = sky.reduce((n, s) => n + s.framesRead, 0);
  return `${med.length ? f2(median(med)) : '-'} median · ${worst.length ? f2(Math.max(...worst)) : '-'} worst · ${over}/${read} frames over 0.1`;
}

export function flickerCell(sides: readonly BenchSide[]): string {
  const counts = new Map<string, number>();
  for (const s of sides) {
    const k = s.gates.flicker?.status ?? 'not read';
    counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  return [...counts].map(([k, n]) => (sides.length === 1 ? k : `${n} ${k}`)).join(', ');
}

export function priceCell(sides: readonly BenchSide[], where: BenchRecord['where']): string {
  const costs = sides.map((s) => s.cost);
  if (costs.every((c) => c === null)) return where === 'this machine' ? 'this machine' : 'none sent';
  const usd = costs.reduce((n, c) => n + (c?.unit === 'usd' ? c.amount : 0), 0);
  const credits = costs.reduce((n, c) => n + (c?.unit === 'credits' ? c.amount : 0), 0);
  return [usd > 0 ? `$${usd.toFixed(3)}` : '', credits > 0 ? `${Math.round(credits * 100) / 100} credits` : ''].filter(Boolean).join(' + ') || '0';
}

/**
 * Packs that records were read from and that no command writes any more, by `pack.contentHash`. A row with such a record says
 * "old pack" in its scene cell, and the caption says what that means. Recording the pairs again from a fresh pack drops the mark by
 * itself, since the new records carry the new hash.
 */
export const RETIRED_PACKS: ReadonlySet<string> = new Set([
  // the island's 832x480 pack drawn while its scene stood in a dark room, before it was flown under a sky; of the records, only
  // Runway's pair (bench/island/runway-aleph-s1) still reads it. The others were run again from a fresh pack, and so was the
  // 1248x704 pack's (968ed6e3...), which no record reads any more.
  'd498f7e758969ba1f451c72ac4738864dc0db2de81c4dda51ee1ed16e2447f1c',
]);

export const TABLE_START = '<!-- bench-table -->';
export const TABLE_END = '<!-- /bench-table -->';

/**
 * The Markdown table of the records: one row per scene, model and side, every clip of that scene in it (N), in the order scene, model,
 * with before without. The caption says what N is and that each clip was run once.
 */
export function benchTable(records: readonly BenchRecord[], retired: ReadonlySet<string> = RETIRED_PACKS): string {
  const rows = new Map<string, { scene: string; label: string; arm: Arm; where: BenchRecord['where']; sides: BenchSide[]; clips: Set<string>; old: boolean }>();
  for (const r of records) {
    for (const arm of ARMS) {
      const side = r.sides[arm];
      if (!side) continue;
      const key = `${r.scene}\u0000${r.label}\u0000${arm}`;
      const row = rows.get(key) ?? { scene: r.scene, label: r.label, arm, where: r.where, sides: [], clips: new Set<string>(), old: false };
      row.sides.push(side);
      row.clips.add(r.clip);
      row.old ||= retired.has(r.pack.contentHash);
      rows.set(key, row);
    }
  }
  const sorted = [...rows.values()].sort((a, b) => a.scene.localeCompare(b.scene) || a.label.localeCompare(b.label) || ARMS.indexOf(a.arm) - ARMS.indexOf(b.arm));
  const runs = [...rows.values()].reduce((n, r) => n + r.sides.length, 0);
  const anyOld = sorted.some((r) => r.old);
  const lines = [
    `${runs} runs from ${records.length} records. **N is the number of runs in the row; each is one run of one clip with one seed, on one machine for the local model and on the provider's for the hosted ones.** One run a clip is not a measure of a model: it says what these runs did, not what the model does. The gate holds every frame to 0.65; the relative bar holds each frame to the lower of 0.65 and the pack's own reading of it less 0.10, a looser count, given second.${anyOld ? ' A scene marked *old pack* was read from a pack no command writes any more: its rows are not to be read against the others until its pairs are run again from a fresh pack.' : ''}`,
    '',
    '| scene | model | control | shape gate (pass/N · frames under 0.65 · under the relative bar · worst · median) | sky lit share (not judged) | flicker | N | price |',
    '|---|---|---|---|---|---|---|---|',
    ...sorted.map((r) => `| ${r.old ? `${r.scene}, *old pack*` : r.scene} | ${r.label} | ${r.arm} | ${shapeCell(r.sides)} | ${skyCell(r.sides)} | ${flickerCell(r.sides)} | ${r.sides.length} | ${priceCell(r.sides, r.where)} |`),
  ];
  return lines.join('\n');
}

/** Puts the table between the two markers of a file (they must be there), so the README's table is the command's output. */
export async function writeTableInto(file: string, table: string, markers: { readonly start: string; readonly end: string } = { start: TABLE_START, end: TABLE_END }): Promise<void> {
  const text = await readFile(file, 'utf8');
  const a = text.indexOf(markers.start);
  const b = text.indexOf(markers.end);
  if (a < 0 || b < a) throw new Error(`${file} has no ${markers.start} ... ${markers.end} to put the table between`);
  await writeFile(file, `${text.slice(0, a + markers.start.length)}\n${table}\n${text.slice(b)}`);
}
