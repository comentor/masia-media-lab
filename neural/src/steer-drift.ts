/**
 * The drift a step at a time, measured the same way whatever made the clip (STEER.md):
 *
 *   one-shot   the model over the whole clip in one job (the control bench's run "with control": not made again)
 *   steps      the clip steered step by step, the first trial of each step locked whatever it reached (no selection)
 *   picked     the clip steered step by step, N trials of each step, the gates' pick locked
 *
 * Each clip (81 frames as the bench's, or a longer flight than one job of the model holds) is read by `driftOf` (steer-board.ts) cut into
 * its steps and into thirds: the shape gate's median over each step's new frames and over each third, and the seam into a step against
 * the motion inside it. The record (`steer.json` under neural/steer/<scene>/) keeps those numbers, the trials run and what they cost, and
 * nothing of this machine's paths; `steerTable` makes the README's tables from them all, one per clip length.
 */
import { readdir, readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname, join, relative, resolve } from 'node:path';
import { pngFilesOf, type GitRunner, type MeasurementProvenance } from '@masia-media-lab/gates';
import type { Rgba } from '@masia-media-lab/gen';
import type { Cost } from './adapter.ts';
import { isNum, isObject, isText, jpegOf, pngFrame, provenanceProblems, recordProvenance, withoutPaths } from './bench.ts';
import { contactSheet, sheetPng } from './contact.ts';
import type { FlickerNumbers, ShapeNumbers } from './contract.ts';
import { framePath, readControlPack } from './pack.ts';
import { underText } from './pass.ts';
import { driftOf, readSteer, stitchSteer, type ClipPart, type StepDrift, type TrialNote } from './steer-board.ts';
import { stepPlaces, type SteerFloor } from './steer.ts';

export const MODES = ['one-shot', 'steps', 'picked'] as const;
export type Mode = (typeof MODES)[number];
export const isMode = (v: string): v is Mode => (MODES as readonly string[]).includes(v);

/** The mode in the table's words, with the new frames a step adds for a steered clip. */
export const modeText = (r: Pick<SteerRecord, 'mode' | 'stepFrames'>): string =>
  r.mode === 'one-shot' ? 'one shot, with control' : `steps of ${r.stepFrames}, ${r.mode === 'steps' ? 'no selection' : 'the gates pick'}`;

/** One step of a record: the drift's numbers, and for a steered clip which trial is in the clip, who chose it and of how many. */
export interface DriftStep extends StepDrift {
  readonly trial?: { readonly id: string; readonly by: 'gate' | 'human'; readonly of: number; readonly start: TrialNote['start'] };
}

export interface SteerRecord {
  readonly kind: 'steer-drift';
  readonly version: 1;
  readonly scene: string;
  readonly mode: Mode;
  /** The model's name in the table. */
  readonly label: string;
  readonly adapter: string;
  readonly where: 'this machine' | 'provider';
  readonly fps: number;
  readonly stepFrames: number;
  /** For a steered clip: the trials a step made, and the floor (null: none). */
  readonly trials: number | null;
  readonly floor: SteerFloor | null;
  readonly pack: { readonly engine: string; readonly contentHash: string; readonly frames: number; readonly width: number; readonly height: number };
  readonly steps: readonly DriftStep[];
  /** The clip's first, middle and last third by its frames: whether the drift piles up towards the end. */
  readonly thirds: readonly ClipPart[];
  readonly clip: { readonly shape: ShapeNumbers; readonly flicker: FlickerNumbers };
  /** Every trial run to make the clip (the ones not kept too), and what they cost together; for one shot, its one job. */
  readonly jobs: number;
  readonly cost: Cost | null;
  readonly wallTimeS: number;
  /** Where the frames came from, in words (a bench record, a steered board), with no path of this machine. */
  readonly source: string;
  readonly notes: readonly string[];
  readonly ranAt: string;
  /**
   * Where the record's numbers came from: the commit, whether the tree was clean, a hash of the gates' thresholds, the platform,
   * taken when the clip was read. Records written before the field was added have none.
   */
  readonly provenance?: MeasurementProvenance;
}

const NAME = /^[a-z0-9][a-z0-9_-]{0,47}$/;

const sumCost = (costs: readonly (Cost | null)[]): Cost | null => {
  const usd = costs.filter((c): c is Cost => c !== null && c.unit === 'usd');
  if (usd.length === 0) return null;
  return { amount: Math.round(usd.reduce((n, c) => n + c.amount, 0) * 10000) / 10000, unit: 'usd', basis: `${usd.length} job${usd.length === 1 ? '' : 's'}, each as its provider reported it` };
};

export interface RecordOptions {
  readonly scene: string;
  readonly mode: Mode;
  readonly label: string;
  readonly adapter: string;
  readonly where: SteerRecord['where'];
  /** The pack the clip was made on (the whole one). */
  readonly pack: string;
  readonly stepFrames: number;
  readonly fps: number;
  /** Scratch for the gate's view of the pack. */
  readonly work: string;
  /** One shot: its frames, its cost and its time (from the bench record), and where they came from. */
  readonly oneShot?: { readonly frames: string; readonly cost: Cost | null; readonly wallTimeS: number; readonly source: string; readonly notes?: readonly string[] };
  /** A steered clip: its board (stitched here, every step must be locked). */
  readonly board?: string;
  /** Other folders the record's run writes to (the record's own): untracked files there do not make the tree dirty. */
  readonly outputDirs?: readonly string[];
  /** Test seam: how git is asked for the commit and the tree's state. */
  readonly git?: GitRunner;
}

/** Reads a clip step by step and makes its record (not written: `writeRecord`). */
export async function steerRecordOf(o: RecordOptions): Promise<SteerRecord> {
  if (!NAME.test(o.scene)) throw new Error(`the scene is a short lower-case name, got "${o.scene}"`);
  const provenance = await recordProvenance([o.work, ...(o.board !== undefined ? [o.board] : []), ...(o.outputDirs ?? [])], o.git);
  const read = await readControlPack(o.pack);
  const pack: SteerRecord['pack'] = { engine: read.engine, contentHash: read.contentHash, frames: read.written.length, width: read.width, height: read.height };
  if (o.mode === 'one-shot') {
    if (!o.oneShot) throw new Error('a one-shot record needs the clip\'s frames');
    const d = await driftOf(o.oneShot.frames, o.pack, o.stepFrames, o.fps, o.work);
    return {
      kind: 'steer-drift', version: 1, scene: o.scene, mode: o.mode, label: o.label, adapter: o.adapter, where: o.where, fps: o.fps, stepFrames: o.stepFrames,
      trials: null, floor: null, pack, steps: d.steps, thirds: d.thirds, clip: d.clip, jobs: 1, cost: o.oneShot.cost, wallTimeS: o.oneShot.wallTimeS,
      source: withoutPaths(o.oneShot.source), notes: (o.oneShot.notes ?? []).map(withoutPaths), ranAt: new Date().toISOString(), provenance,
    };
  }
  if (!o.board) throw new Error('a steered record needs its board');
  const board = await readSteer(o.board);
  if (board.pack.contentHash !== read.contentHash) throw new Error(`${o.board} was steered on another pack than ${o.pack}`);
  if (board.track.stepFrames !== o.stepFrames) throw new Error(`${o.board} steps ${board.track.stepFrames} frames at a time, not ${o.stepFrames}`);
  const stitched = await stitchSteer(o.board);
  if (!stitched.complete) throw new Error(`${o.board}: ${stitched.steps.length} of ${board.track.steps.length} steps are locked; the record is of a whole clip`);
  const d = await driftOf(join(stitched.dir, 'frames'), o.pack, o.stepFrames, o.fps, o.work);
  const notes: TrialNote[] = [];
  for (const s of board.track.steps) {
    for (const c of s.candidates) {
      const file = join(o.board, c.run, '..', 'trial.json');
      notes.push(JSON.parse(await readFile(file, 'utf8')) as TrialNote);
    }
  }
  const steps: DriftStep[] = d.steps.map((x, k) => {
    const s = board.track.steps[k]!;
    const note = notes.find((n) => n.step === s.id && n.candidate.id === s.picked!.id)!;
    return { ...x, trial: { id: s.picked!.id, by: s.picked!.by, of: s.candidates.filter((c) => c.inputsHash === s.inputsHash).length, start: note.start } };
  });
  const said = [...new Set(notes.flatMap((n) => n.notes).map(withoutPaths).map((l) => l.replace(/[a-z0-9]{20,}/g, '…')))];
  return {
    kind: 'steer-drift', version: 1, scene: o.scene, mode: o.mode, label: o.label, adapter: o.adapter, where: o.where, fps: o.fps, stepFrames: o.stepFrames,
    trials: board.track.trials, floor: board.track.floor, pack, steps, thirds: d.thirds, clip: d.clip, jobs: notes.length, cost: sumCost(notes.map((n) => n.cost)),
    wallTimeS: Math.round(notes.reduce((n, x) => n + x.wallTimeS, 0) * 10) / 10,
    source: `a steered clip: ${board.track.steps.length} steps of ${board.track.stepFrames} new frames, ${notes.length} trials run`, notes: said, ranAt: new Date().toISOString(), provenance,
  };
}

export async function writeRecord(dir: string, record: SteerRecord): Promise<string> {
  await mkdir(dir, { recursive: true });
  const file = join(dir, 'steer.json');
  await writeFile(file, `${JSON.stringify(record, null, 2)}\n`);
  return file;
}

/** What is wrong with one step of a record, as sentences (none: nothing). */
function stepProblems(s: unknown, at: string): string[] {
  if (!isObject(s)) return [`${at} is not an object`];
  const out: string[] = [];
  for (const key of ['shapeMedian', 'under', 'frames', 'motion'] as const) if (!isNum(s[key])) out.push(`${at}.${key} is not a number`);
  if (s['seam'] !== null && !isNum(s['seam'])) out.push(`${at}.seam is neither null nor a number`);
  const t = s['trial'];
  if (t !== undefined && (!isObject(t) || !isText(t['id']) || (t['by'] !== 'gate' && t['by'] !== 'human') || !isNum(t['of']))) out.push(`${at}.trial is not a trial's id, who chose it and of how many`);
  return out;
}

/** What is wrong with the shape of a `steer.json`, as sentences (none: nothing). Only what the table reads, and what names the clip. */
export function steerRecordProblems(r: unknown): string[] {
  if (!isObject(r)) return ['it is not an object'];
  const out: string[] = [];
  if (r['kind'] !== 'steer-drift') out.push('kind is not "steer-drift"');
  if (r['version'] !== 1) out.push('version is not 1');
  for (const key of ['scene', 'label', 'adapter'] as const) if (!isText(r[key])) out.push(`${key} is not a name`);
  if (typeof r['mode'] !== 'string' || !isMode(r['mode'])) out.push(`mode is not one of ${MODES.join(', ')}`);
  if (r['where'] !== 'this machine' && r['where'] !== 'provider') out.push('where is neither "this machine" nor "provider"');
  for (const key of ['fps', 'stepFrames', 'jobs', 'wallTimeS'] as const) if (!isNum(r[key])) out.push(`${key} is not a number`);
  if (r['trials'] !== null && !isNum(r['trials'])) out.push('trials is neither null nor a number');
  const cost = r['cost'];
  if (cost !== null && (!isObject(cost) || !isNum(cost['amount']))) out.push('cost is neither null nor an amount');
  const pack = r['pack'];
  if (!isObject(pack) || !isText(pack['contentHash']) || !isNum(pack['frames'])) out.push('pack has no contentHash and frames');
  const steps = r['steps'];
  if (!Array.isArray(steps) || steps.length === 0) out.push('steps is not a list of steps');
  else steps.forEach((s, k) => out.push(...stepProblems(s, `steps[${k}]`)));
  const thirds = r['thirds'];
  if (!Array.isArray(thirds) || thirds.length !== 3 || thirds.some((t) => !isObject(t) || !isNum(t['shapeMedian']) || !isNum(t['under']))) out.push('thirds is not three parts, each a shape median and its frames under');
  const clip = r['clip'];
  const shape = isObject(clip) ? clip['shape'] : undefined;
  const flicker = isObject(clip) ? clip['flicker'] : undefined;
  if (!isObject(shape)) out.push('clip.shape is not an object');
  else {
    for (const key of ['frames', 'failedFrames', 'medianCorrelation'] as const) if (!isNum(shape[key])) out.push(`clip.shape.${key} is not a number`);
    if (shape['failedFramesRelative'] !== null && !isNum(shape['failedFramesRelative'])) out.push('clip.shape.failedFramesRelative is neither null nor a number');
  }
  if (!isObject(flicker) || !['PASS', 'FAIL', 'SKIP'].includes(flicker['status'] as string)) out.push('clip.flicker.status is not PASS, FAIL or SKIP');
  out.push(...provenanceProblems(r['provenance'], 'provenance'));
  return out;
}

/** A steer.json read: a file that is not JSON, or not a steer record, is an error naming it, never a row left out of the table. */
async function readRecord(file: string): Promise<SteerRecord> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(await readFile(file, 'utf8'));
  } catch (error) {
    throw new Error(`${file} is not JSON (${(error as Error).message}): mend or remove it`);
  }
  const problems = steerRecordProblems(parsed);
  if (problems.length > 0) throw new Error(`${file} is not a steer record: ${problems.join('; ')}`);
  return parsed as SteerRecord;
}

/** Every steer.json under a folder, in path order. The same clip recorded in two folders is an error: the table would show it twice. */
export async function steerRecords(dir: string): Promise<{ path: string; record: SteerRecord }[]> {
  const root = resolve(dir);
  const found: { path: string; record: SteerRecord }[] = [];
  const seen = new Map<string, string>();
  const walk = async (at: string): Promise<void> => {
    for (const e of (await readdir(at, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
      const p = join(at, e.name);
      if (e.isDirectory()) await walk(p);
      else if (e.name === 'steer.json') {
        const record = await readRecord(p);
        const rel = relative(root, p).replace(/\\/g, '/');
        const key = [record.scene, record.pack.contentHash, record.label, record.adapter, record.mode, record.stepFrames].join('\u0000');
        const twin = seen.get(key);
        if (twin !== undefined) throw new Error(`${p} records the same clip as ${join(root, twin)} (scene ${record.scene}, ${record.label}, ${modeText(record)}): one of the two is to go`);
        seen.set(key, rel);
        found.push({ path: rel, record });
      }
    }
  };
  await walk(root);
  return found;
}

const f2 = (x: number): string => x.toFixed(2);
const f1 = (x: number): string => x.toFixed(1);

const costCell = (r: SteerRecord): string =>
  r.cost === null ? (r.where === 'this machine' ? `this machine, ${Math.round(r.wallTimeS / 60)} min` : '-') : `$${r.cost.amount.toFixed(3)}`;

export const STEER_TABLE_START = '<!-- steer-table -->';
export const STEER_TABLE_END = '<!-- /steer-table -->';

/** A clip length whose records have more steps than this shows them in one cell a row, not a column a step. */
const STEP_COLUMNS = 6;

const median = (xs: readonly number[]): number => {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 === 1 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
};

/** The thirds count against the relative bar only (the records keep no count of theirs under 0.65); the clip counts against both. */
const THIRDS_HEAD = 'thirds: shape (frames under the relative bar)';
const CLIP_HEAD = 'clip: frames under 0.65 · under the relative bar · median';

const thirdsCell = (r: SteerRecord): string => r.thirds.map((t) => `${f2(t.shapeMedian)} (${t.under})`).join(' · ');

const seedOf = (s: DriftStep): string => (s.trial ? (s.trial.by === 'human' ? 'by hand' : s.trial.id.replace(/^.*-s/, 's')) : '');

/**
 * The Markdown tables of the records, one per clip length: a row per scene, model, mode and step length; each step's shape median and
 * the seam into it (with the motion inside it, to read the seam against), the shape median of the clip's thirds, the whole clip's
 * numbers, the jobs it took and their price (on this machine, their time). A length whose clips have more than six steps puts the
 * steps' shape medians in one cell and their seams in another.
 */
export function steerTable(records: readonly SteerRecord[]): string {
  const sorted = [...records].sort(
    (a, b) => a.pack.frames - b.pack.frames || a.scene.localeCompare(b.scene) || a.label.localeCompare(b.label) || MODES.indexOf(a.mode) - MODES.indexOf(b.mode) || b.stepFrames - a.stepFrames,
  );
  const lines = [
    `${records.length} clips, each made once with one seed (a steered clip: one seed a trial). **The shape median is the gate's median correlation over a step's new frames against the whole pack (the bar is 0.65); the seam is the mean difference in levels from the frame a step starts on to its first new frame, beside it in brackets the median difference between neighbouring frames inside the step; the thirds are the shape median over the clip's first, middle and last third of its frames, whatever its steps, beside each in brackets its frames under the relative bar.** The gate holds every frame to 0.65; the relative bar holds each frame to the lower of 0.65 and the pack's own reading of it less 0.10, a looser count, given second. One clip a mode is not a measure of a model: it says what these clips did.`,
  ];
  for (const n of [...new Set(sorted.map((r) => r.pack.frames))]) {
    const group = sorted.filter((r) => r.pack.frames === n);
    const stepsOf = Math.max(0, ...group.map((r) => r.steps.length));
    const tail = (r: SteerRecord): string => {
      const sh = r.clip.shape;
      return `${thirdsCell(r)} | ${underText([sh])} · median ${f2(sh.medianCorrelation)} | ${r.clip.flicker.status} | ${r.jobs} | ${costCell(r)} |`;
    };
    lines.push('', `**Clips of ${n} frames.**`, '');
    if (stepsOf <= STEP_COLUMNS) {
      const head = Array.from({ length: stepsOf }, (_, k) => `step ${k + 1}`);
      lines.push(
        `| scene | model | mode | ${head.map((h) => `${h}: shape · seam (motion)`).join(' | ')} | ${THIRDS_HEAD} | ${CLIP_HEAD} | flicker | jobs | price |`,
        `|---|---|---|${head.map(() => '---|').join('')}---|---|---|---|---|`,
        ...group.map((r) => {
          const cells = head.map((_, k) => {
            const s = r.steps[k];
            if (!s) return '-';
            const by = s.trial?.by === 'human' ? ' · picked by hand' : r.mode === 'picked' && s.trial ? ` · ${seedOf(s)} of ${s.trial.of}` : '';
            return `${f2(s.shapeMedian)} · ${s.seam === null ? '-' : f1(s.seam)} (${f1(s.motion)})${by}`;
          });
          return `| ${r.scene} | ${r.label} | ${modeText(r)} | ${cells.join(' | ')} | ${tail(r)}`;
        }),
      );
    } else {
      lines.push(
        `| scene | model | mode | shape by step | seams: median · worst (motion) | ${THIRDS_HEAD} | ${CLIP_HEAD} | flicker | jobs | price |`,
        '|---|---|---|---|---|---|---|---|---|---|',
        ...group.map((r) => {
          const shapes = r.steps.map((s) => f2(s.shapeMedian)).join(' ');
          const kept = r.mode === 'picked' ? ` (${r.steps.map(seedOf).join(' ')} of ${r.trials ?? '?'})` : '';
          const seams = r.steps.flatMap((s) => (s.seam === null ? [] : [s.seam]));
          const seamCell = seams.length === 0 ? '-' : `${f1(median(seams))} · ${f1(Math.max(...seams))} (${f1(median(r.steps.map((s) => s.motion)))})`;
          return `| ${r.scene} | ${r.label} | ${modeText(r)} | ${shapes}${kept} | ${seamCell} | ${tail(r)}`;
        }),
      );
    }
  }
  return lines.join('\n');
}

/**
 * One picture of the modes: a row each (the pack's own frames first), a column for the last frame of each step, so a drift reads across
 * and a mode against another down. `rows` are the clips' frame folders, each as many frames as the pack.
 */
export async function steerSheet(pack: string, stepFrames: number, rows: readonly { readonly label: string; readonly frames: string }[], file: string, cellWidth = 240): Promise<string> {
  const p = await readControlPack(pack);
  const at = stepPlaces(p.written.length, stepFrames).map(([, b]) => b);
  const blank = (): Rgba => ({ width: p.width, height: p.height, data: new Uint8Array(p.width * p.height * 4) });
  const out: Rgba[][] = [await Promise.all(at.map((k) => pngFrame(framePath(p, 'frames', p.written[k]!))))];
  for (const r of rows) {
    const files = await pngFilesOf(r.frames);
    if (files.length !== p.written.length) throw new Error(`${r.label}: ${files.length} frames, the pack has ${p.written.length}`);
    out.push(await Promise.all(at.map((k) => pngFrame(files[k]!).catch(blank))));
  }
  await mkdir(dirname(resolve(file)), { recursive: true });
  await jpegOf(sheetPng(contactSheet(out, cellWidth)), file);
  return file;
}
