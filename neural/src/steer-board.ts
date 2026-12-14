/**
 * A steered clip on disk, and what the `steer` command does to it (steer-cli.ts, STEER.md). A board is a folder:
 *
 *   steer.json             { kind: 'steer', version, pack: { dir, contentHash, engine, fps }, track }: `track` is what a scene keeps
 *   steps/<step>/pack/     the pack's stretch under the step, as a pack of its own (what the model reads)
 *   steps/<step>/<trial>/  a trial: the pass's run (frames/, run.json) and trial.json (the gates, the cost, how it started)
 *   stitched/              the locked steps one after the other, each shared frame once: frames/, stitched.json, output.mp4
 *
 * Everything that decides (what runs next, what the gates pick, what went stale) is the contract's (steer.ts); this file reads and writes,
 * runs the model and the gates, and keeps the hashes honest: the frame a step starts on is read back and refused when it is not the
 * locked frame of the step before.
 */
import { createHash } from 'node:crypto';
import { copyFile, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { checkShape, DEFAULTS, pngFilesOf } from '@masia-media-lab/gates';
import { adapterOf, type AdapterConfig, type Cost } from './adapter.ts';
import type { FlickerNumbers, ShapeNumbers } from './contract.ts';
import { encodeFramesToMp4 } from './control.ts';
import { slicePack } from './keyframe-board.ts';
import { seamOf } from './keyframe-gates.ts';
import { frameName, gateView, readControlPack, type ControlPack } from './pack.ts';
import { flickerNumbersOf, flickerOfFiles, flickerOfFrames, runPass, shapeNumbersOf } from './pass.ts';
import {
  DEFAULT_FLOOR, gatePick, lockOf, nextStep, planSteps, scoreOf, staleSteps, steerProblems, stepPlaces, stepState, whyNotStep, withSettings,
  type Step, type StepCandidate, type SteerFloor, type SteerTrack, type Stretch,
} from './steer.ts';

export const STEER_FILE = 'steer.json';

export interface SteerBoard {
  readonly kind: 'steer';
  readonly version: 1;
  /** The control pack: its folder (relative to the board, or absolute), its content hash, its engine, and the rate the clip plays at. */
  readonly pack: { readonly dir: string; readonly contentHash: string; readonly engine: string; readonly fps: number };
  readonly track: SteerTrack;
}

export type Stale = ReturnType<typeof staleSteps>;

const sha = (b: Uint8Array | string): string => createHash('sha256').update(b).digest('hex');
const exists = (p: string): Promise<boolean> => stat(p).then(() => true, () => false);
const slash = (p: string): string => p.split('\\').join('/');

export async function readSteer(dir: string): Promise<SteerBoard> {
  const file = join(dir, STEER_FILE);
  if (!(await exists(file))) throw new Error(`${resolve(dir)} has no ${STEER_FILE}: start one with \`steer plan <pack> --step <frames>\``);
  const b = JSON.parse(await readFile(file, 'utf8')) as SteerBoard;
  if (b.kind !== 'steer' || b.version !== 1 || !b.track) throw new Error(`${file} is not a steered clip`);
  const problems = steerProblems(b.track);
  if (problems.length > 0) throw new Error(`${file}: ${problems.join('; ')}`);
  return b;
}

export async function writeSteer(dir: string, board: SteerBoard): Promise<void> {
  const problems = steerProblems(board.track);
  if (problems.length > 0) throw new Error(`the steered clip would be broken: ${problems.join('; ')}`);
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, STEER_FILE), `${JSON.stringify(board, null, 2)}\n`);
}

/** The board's pack, read and checked, refused when it is no longer the pack the board was planned on. */
export async function steerPackOf(dir: string, board: SteerBoard): Promise<ControlPack> {
  const packDir = isAbsolute(board.pack.dir) ? board.pack.dir : join(dir, board.pack.dir);
  const pack = await readControlPack(packDir);
  if (pack.contentHash !== board.pack.contentHash) throw new Error(`${packDir} is not the pack the clip was planned on (its content hash changed): plan it again on it, and the steps over what changed go stale`);
  return pack;
}

/**
 * The hash of a pack's stretch (clip places a to b, both included): every layer's file of those frames by its sha256 (from the checked
 * manifest), and their camera, one line each. The same stretch of another pack is the same hash when those frames did not change.
 */
export async function stretchHash(pack: ControlPack, places: readonly [number, number]): Promise<string> {
  const manifest = JSON.parse(await readFile(join(pack.dir, 'manifest.json'), 'utf8')) as { files: { path: string; sha256: string }[] };
  const shaOf = new Map(manifest.files.map((f) => [f.path, f.sha256]));
  const frames = pack.written.slice(places[0], places[1] + 1);
  const lines: string[] = [];
  for (const layer of ['frames', 'masks', 'depth', 'normals'] as const) {
    const folder = pack.layers[layer];
    if (folder === null) continue;
    for (const n of frames) lines.push(`${layer} ${n} ${shaOf.get(`${folder}/${frameName(n)}`) ?? 'none'}`);
  }
  if (pack.camera) {
    const cam = JSON.parse(await readFile(join(pack.dir, 'camera.json'), 'utf8')) as { frames?: { frame: number }[] };
    for (const f of cam.frames ?? []) if (frames.includes(f.frame)) lines.push(`camera ${JSON.stringify(f)}`);
  }
  return sha(lines.join('\n'));
}

export async function stretchesOf(pack: ControlPack, stepFrames: number): Promise<Stretch[]> {
  return Promise.all(stepPlaces(pack.written.length, stepFrames).map(async (places) => ({ places, pack: await stretchHash(pack, places) })));
}

const stretchesOfTrack = (track: SteerTrack): Stretch[] => track.steps.map((s) => ({ places: s.inputs.places, pack: s.inputs.pack }));

const stepOf = (track: SteerTrack, id: string): Step => {
  const s = track.steps.find((x) => x.id === id);
  if (!s) throw new Error(`there is no step "${id}"; the steps are ${track.steps.map((x) => x.id).join(', ') || '(none)'}`);
  return s;
};

// -- plan -------------------------------------------------------------------------------------------------------------------------

export interface SteerPlanOptions {
  readonly pack: string;
  /** The new frames a step adds (S). */
  readonly step?: number;
  /** The trials a step makes (N, default 3). */
  readonly trials?: number;
  /** The floor (default `DEFAULT_FLOOR`); null: the gates lock the best trial whatever it reached. */
  readonly floor?: SteerFloor | null;
  /** The rate the clip plays at (default the manifest's). */
  readonly fps?: number;
  readonly model?: string;
  /** The prompt; on a board already planned it is set from the first step on. */
  readonly prompt?: string;
  readonly controlPack?: string;
}

/**
 * Starts a steered clip on a pack, or plans one again (on this pack, these settings): a step whose stretch of the pack is the same keeps
 * its trials and its lock; one over frames that changed goes stale, and every step after it with it.
 */
export async function planSteer(dir: string, o: SteerPlanOptions): Promise<{ board: SteerBoard; stale: Stale }> {
  const pack = await readControlPack(o.pack);
  const fps = o.fps ?? pack.fps;
  if (fps === null || fps === undefined || !(fps > 0)) throw new Error(`${pack.dir}: the manifest says no fps: give the rate the clip plays at with --fps`);
  const had = (await exists(join(dir, STEER_FILE))) ? await readSteer(dir) : null;
  const stepFrames = o.step ?? had?.track.stepFrames;
  if (stepFrames === undefined) throw new Error('steer plan: give the new frames a step adds (--step)');
  let kept = had?.track.steps ?? [];
  if (kept.length > 0 && (o.prompt !== undefined || o.model !== undefined)) kept = withSettings(kept, kept[0]!.id, { ...(o.model !== undefined ? { model: o.model } : {}), ...(o.prompt !== undefined ? { prompt: o.prompt } : {}) });
  const base: SteerTrack = {
    controlPack: o.controlPack ?? had?.track.controlPack ?? 'control-pack',
    model: o.model ?? had?.track.model ?? '',
    prompt: o.prompt ?? had?.track.prompt ?? '',
    stepFrames,
    trials: o.trials ?? had?.track.trials ?? 3,
    floor: o.floor !== undefined ? o.floor : had ? had.track.floor : DEFAULT_FLOOR,
    steps: [],
  };
  const steps = planSteps(await stretchesOf(pack, stepFrames), base, kept);
  const board: SteerBoard = { kind: 'steer', version: 1, pack: { dir: slash(relative(resolve(dir), pack.dir)) || '.', contentHash: pack.contentHash, engine: pack.engine, fps }, track: { ...base, steps } };
  await writeSteer(dir, board);
  return { board, stale: staleSteps(had?.track.steps ?? [], steps) };
}

// -- the locked prefix ------------------------------------------------------------------------------------------------------------

/** The frames of the locked steps before step `k`, in the clip's order (the first step whole, every next one from its second frame). */
export async function lockedFiles(dir: string, track: SteerTrack, k: number): Promise<string[]> {
  const out: string[] = [];
  for (const [i, s] of track.steps.slice(0, k).entries()) {
    if (lockOf(s) === null) throw new Error(`${s.id} is not locked`);
    const c = s.candidates.find((x) => x.id === s.picked!.id)!;
    const files = await pngFilesOf(join(dir, c.run));
    if (files.length !== c.frames) throw new Error(`${s.id}/${c.id} has ${files.length} frames on disk, its record ${c.frames}`);
    out.push(...(i === 0 ? files : files.slice(1)));
  }
  return out;
}

/** The locked last frame of the step before step `k`, read back and checked against the lock. */
async function startFrameOf(dir: string, track: SteerTrack, k: number): Promise<Uint8Array> {
  const before = track.steps[k - 1]!;
  const c = before.candidates.find((x) => x.id === before.picked?.id);
  if (!c || lockOf(before) === null) throw new Error(`${before.id} is not locked`);
  const files = await pngFilesOf(join(dir, c.run));
  const bytes = new Uint8Array(await readFile(files.at(-1)!));
  if (sha(bytes) !== track.steps[k]!.inputs.start) throw new Error(`${before.id}/${c.id}: its last frame is not the frame ${track.steps[k]!.id} starts on (sha256 ${sha(bytes).slice(0, 12)}, the record says ${String(track.steps[k]!.inputs.start).slice(0, 12)})`);
  return bytes;
}

// -- a step -------------------------------------------------------------------------------------------------------------------------

export interface SteerStepOptions {
  readonly adapter: string;
  readonly config?: AdapterConfig;
  /** How many trials (default the track's). */
  readonly trials?: number;
  /** The first trial's seed (default: one more than the step's highest, or 1). */
  readonly seed?: number;
  /** The prompt from this step on (default: what the step has). */
  readonly prompt?: string;
  readonly progress?: (line: string) => void;
}

/** What one trial left beside its frames (trial.json): how it started, what it cost, how long it took. */
export interface TrialNote {
  readonly kind: 'steer-trial';
  readonly step: string;
  readonly candidate: StepCandidate;
  /** `first step`: the step starts on the pack; `given`: the model started on the locked frame; `not given`: the model takes none, so only the control and the seam tie it to the step before. */
  readonly start: 'first step' | 'given' | 'not given';
  readonly cost: Cost | null;
  readonly wallTimeS: number;
  readonly notes: readonly string[];
}

export interface SteerStepResult {
  readonly board: SteerBoard;
  readonly step: Step;
  readonly trials: readonly StepCandidate[];
  /** The trial the gates locked, or null: the step stays open (`reasons`). */
  readonly picked: string | null;
  readonly reasons: readonly string[];
  /** What changed the step's own inputs (another model, another prompt), and the steps after it that lost their lock. */
  readonly stale: Stale;
}

/**
 * Runs the next step (the first that is not locked): `trials` takes of it, each from the locked last frame of the step before when the
 * model starts on a given frame (`ModelInfo.steps.start`), on the pack's stretch; each read by the shape gate (against the stretch), the
 * seam to the frame it starts on and the flicker gate over the locked tail and the take; then the gates lock the best that clears the
 * floor, or the step stays open with why. A model that does not say how it takes steps is refused.
 */
export async function runSteerStep(dir: string, o: SteerStepOptions): Promise<SteerStepResult> {
  const board = await readSteer(dir);
  const pack = await steerPackOf(dir, board);
  const adapter = await adapterOf(o.adapter, o.config ?? {});
  const info = adapter.describe();
  if (!info.steps) throw new Error(`${info.id} does not say how it takes the steps of a steered clip (describe() gives no steps); a model that does: comfy-wan, fake, replicate with --set frames=pack`);
  const first = nextStep(board.track);
  if (!first) throw new Error('every step is locked: stitch the clip, or pick another trial of a step to steer it again from there');
  const k = board.track.steps.indexOf(first);
  const why = whyNotStep(first);
  if (why.length > 0) throw new Error(`${first.id} cannot run: ${why.join('; ')}`);
  // The track's model is what new steps start with; the first model run on it becomes that when none was planned.
  const base = board.track.model === '' ? { ...board.track, model: info.model } : board.track;
  const prompt = o.prompt ?? first.inputs.prompt;
  let steps: readonly Step[] = board.track.steps;
  if (info.model !== first.inputs.model || prompt !== first.inputs.prompt) steps = withSettings(steps, first.id, { model: info.model, prompt });
  // A pick made on other inputs is taken off: the step is steered again.
  steps = steps.map((s) => (s.id === first.id && s.picked !== undefined ? (({ picked: _p, locked: _l, ...rest }) => rest)(s) : s));
  let track: SteerTrack = { ...base, steps: planSteps(stretchesOfTrack(base), base, steps) };
  const stale = staleSteps(board.track.steps, track.steps).filter((s) => (board.track.steps.find((b) => b.id === s.id)?.candidates.length ?? 0) > 0);
  let step = stepOf(track, first.id);
  const newFrames = step.inputs.places[1] - step.inputs.places[0];
  const terms = info.steps;
  if (newFrames < terms.minNew || newFrames % terms.multipleOf !== 0) {
    throw new Error(`${info.id} takes steps of ${terms.minNew} new frames or more, a multiple of ${terms.multipleOf}; ${step.id} adds ${newFrames} (places ${step.inputs.places[0]}-${step.inputs.places[1]}): plan the clip with another --step`);
  }
  const trials = o.trials ?? track.trials;
  if (!Number.isInteger(trials) || trials < 1 || trials > 16) throw new Error(`trials is 1 to 16, got ${trials}`);
  const say = o.progress ?? (() => undefined);
  const start = k === 0 ? null : await startFrameOf(dir, track, k);
  const given = start !== null && terms.start;
  const prefix = k === 0 ? [] : await lockedFiles(dir, track, k);
  const stepDir = join(dir, 'steps', step.id);
  const slice = await slicePack(pack, pack.written[step.inputs.places[0]]!, pack.written[step.inputs.places[1]]!, join(stepDir, 'pack'), board.pack.fps);
  const firstSeed = o.seed ?? Math.max(0, ...step.candidates.map((c) => c.seed)) + 1;
  const made: StepCandidate[] = [];
  for (let i = 0; i < trials; i += 1) {
    const seed = firstSeed + i;
    const taken = step.candidates.map((c) => c.id);
    let id = `${adapter.id}-s${seed}`;
    for (let n = 2; taken.includes(id); n += 1) id = `${adapter.id}-s${seed}-${n}`;
    const runDir = join(stepDir, id);
    say(`${step.id} (places ${step.inputs.places[0]}-${step.inputs.places[1]}), trial ${i + 1} of ${trials}: ${id}${start === null ? '' : given ? ', started on the locked frame' : ', the model takes no start frame'}`);
    const journal = await runPass({
      pack: slice.dir, adapter: o.adapter, adapterConfig: o.config ?? {}, out: runDir, seed, runId: id, fps: board.pack.fps, prompt: step.inputs.prompt,
      ...(given ? { firstFrame: start } : {}), video: false, progress: say,
    });
    const files = await pngFilesOf(join(runDir, 'frames'));
    const seam = start === null ? null : seamOf(new Uint8Array(await readFile(files[0]!)), start, `${step.id}/${id} frame 0 -> the locked frame`).numbers;
    const added = start === null ? files : files.slice(1);
    const tail = prefix.slice(Math.max(0, prefix.length - Math.max(0, Math.ceil(2 * board.pack.fps) - added.length)));
    const flicker = flickerNumbersOf(await flickerOfFiles([...tail, ...added], board.pack.fps));
    const gates = { shape: journal.record.gates.shape, seam, flicker };
    const candidate: StepCandidate = {
      id, seed, model: journal.model, run: slash(relative(dir, join(runDir, 'frames'))), frames: files.length,
      lastSha256: sha(new Uint8Array(await readFile(files.at(-1)!))), inputs: step.inputs, inputsHash: step.inputsHash, gates, score: scoreOf(gates),
    };
    const note: TrialNote = { kind: 'steer-trial', step: step.id, candidate, start: start === null ? 'first step' : given ? 'given' : 'not given', cost: journal.cost, wallTimeS: journal.wallTimeS.total, notes: journal.notes };
    await writeFile(join(runDir, 'trial.json'), `${JSON.stringify(note, null, 2)}\n`);
    made.push(candidate);
    step = { ...step, candidates: [...step.candidates, candidate] };
    track = { ...track, steps: track.steps.map((s) => (s.id === step!.id ? step! : s)) };
    await writeSteer(dir, { ...board, track });
    say(`${id}: shape median ${gates.shape.medianCorrelation}, seam ${seam === null ? '-' : `${seam.meanAbs} levels`}, flicker ${flicker.status}; score ${candidate.score}`);
  }
  const pick = gatePick(step, track.floor);
  const done: Step = pick.id === null ? step : { ...step, picked: { id: pick.id, by: 'gate' }, locked: step.candidates.find((c) => c.id === pick.id)!.lastSha256 };
  const after = planSteps(stretchesOfTrack(track), track, track.steps.map((s) => (s.id === done.id ? done : s)));
  const next: SteerBoard = { ...board, track: { ...track, steps: after } };
  await writeSteer(dir, next);
  return { board: next, step: stepOf(next.track, done.id), trials: made, picked: pick.id, reasons: pick.reasons, stale };
}

// -- a person's pick ----------------------------------------------------------------------------------------------------------------

/**
 * A person picks a trial of a step over the gates: the step is locked on it (`by: human`), and every step after it starts on another frame
 * now, so it loses its lock. A trial made on other inputs than the step has now is refused (it is stale), and so is a step still waiting.
 */
export async function pickSteer(dir: string, stepId: string, candidateId: string): Promise<{ board: SteerBoard; stale: Stale }> {
  const board = await readSteer(dir);
  const step = stepOf(board.track, stepId);
  const why = whyNotStep(step);
  if (why.length > 0) throw new Error(`${step.id} cannot be picked: ${why.join('; ')}`);
  const c = step.candidates.find((x) => x.id === candidateId);
  if (!c) throw new Error(`${step.id} has no trial "${candidateId}"; its trials are ${step.candidates.map((x) => x.id).join(', ') || '(none): run the step first'}`);
  if (c.inputsHash !== step.inputsHash) throw new Error(`${c.id} was made on other inputs than ${step.id} has now: it is stale; run the step again`);
  const files = await pngFilesOf(join(dir, c.run));
  const last = sha(new Uint8Array(await readFile(files.at(-1)!)));
  if (last !== c.lastSha256) throw new Error(`${step.id}/${c.id}: its last frame on disk is not the one recorded (sha256 ${last.slice(0, 12)}, the record says ${c.lastSha256.slice(0, 12)})`);
  const picked = board.track.steps.map((s) => (s.id === step.id ? { ...s, picked: { id: c.id, by: 'human' as const }, locked: c.lastSha256 } : s));
  const steps = planSteps(stretchesOfTrack(board.track), board.track, picked);
  const next: SteerBoard = { ...board, track: { ...board.track, steps } };
  await writeSteer(dir, next);
  return { board: next, stale: staleSteps(board.track.steps, steps) };
}

// -- status -------------------------------------------------------------------------------------------------------------------------

/** The board as a table: each step's places, model, trials (and how many are stale), what is picked and by whom, its state and why. */
export function steerStatusOf(board: SteerBoard): string {
  const t = board.track;
  const rows = t.steps.map((s) => {
    const st = stepState(s, t.floor);
    const now = s.candidates.filter((c) => c.inputsHash === s.inputsHash).length;
    const pick = s.candidates.find((c) => c.id === s.picked?.id);
    const pickCell = pick ? `${pick.id} by ${s.picked!.by}: score ${pick.score} (shape ${pick.gates.shape.medianCorrelation}, seam ${pick.gates.seam === null ? '-' : pick.gates.seam.meanAbs}, flicker ${pick.gates.flicker.status})` : '-';
    return `| ${s.id} | ${s.inputs.places[0]}-${s.inputs.places[1]} | ${s.inputs.model || '-'} | ${s.candidates.length}${s.candidates.length > now ? ` (${s.candidates.length - now} stale)` : ''} | ${pickCell} | ${st.state}${st.reasons.length > 0 ? `: ${st.reasons.join('; ')}` : ''} |`;
  });
  return [
    `pack ${board.pack.engine} ${board.pack.contentHash.slice(0, 12)} at ${board.pack.fps} fps; ${t.stepFrames} new frames a step, ${t.trials} trial${t.trials === 1 ? '' : 's'}; floor ${t.floor === null ? 'none (the best trial is locked whatever it reached)' : `shape median ${t.floor.minShape}, seam ${t.floor.maxSeam} levels, no flicker`}; model ${t.model || '(none yet)'}`,
    '',
    '| Step | Places | Model | Trials | Picked | State |',
    '|---|---|---|---|---|---|',
    ...rows,
  ].join('\n');
}

// -- stitch -------------------------------------------------------------------------------------------------------------------------

export interface SteerStitched {
  readonly dir: string;
  readonly frames: number;
  /** The clip's length when every step is locked. */
  readonly of: number;
  readonly complete: boolean;
  readonly steps: readonly { readonly id: string; readonly trial: string; readonly by: 'gate' | 'human'; readonly frames: number }[];
  readonly video: string | null;
}

/** The locked steps from the first on, one after the other, as one clip: the first whole, every next one from its second frame (the frame it starts on is the one before's last). */
export async function stitchSteer(dir: string, o: { readonly out?: string; readonly video?: boolean } = {}): Promise<SteerStitched> {
  const board = await readSteer(dir);
  const locked: Step[] = [];
  for (const s of board.track.steps) {
    if (lockOf(s) === null) break;
    locked.push(s);
  }
  if (locked.length === 0) throw new Error('no step is locked: run the first one');
  const files = await lockedFiles(dir, board.track, locked.length);
  const out = resolve(o.out ?? join(dir, 'stitched'));
  await rm(join(out, 'frames'), { recursive: true, force: true });
  await mkdir(join(out, 'frames'), { recursive: true });
  for (const [n, f] of files.entries()) await copyFile(f, join(out, 'frames', frameName(n)));
  let video: string | null = null;
  if (o.video === true) {
    await encodeFramesToMp4(join(out, 'frames', 'f%04d.png'), board.pack.fps, join(out, 'output.mp4'));
    video = join(out, 'output.mp4');
  }
  const last = board.track.steps.at(-1)!;
  const result: SteerStitched = {
    dir: out,
    frames: files.length,
    of: last.inputs.places[1] + 1,
    complete: locked.length === board.track.steps.length,
    steps: locked.map((s) => ({ id: s.id, trial: s.picked!.id, by: s.picked!.by, frames: s.candidates.find((c) => c.id === s.picked!.id)!.frames })),
    video,
  };
  await writeFile(join(out, 'stitched.json'), `${JSON.stringify({ kind: 'steer-stitched', fps: board.pack.fps, ...result, dir: undefined, video: video === null ? null : 'output.mp4' }, null, 2)}\n`);
  return result;
}

// -- drift: a clip read step by step ------------------------------------------------------------------------------------------------

/** One step of a clip as the drift reads it: the shape gate over its new frames, and the seam into it. */
export interface StepDrift {
  readonly id: string;
  readonly places: readonly [number, number];
  /** The shape gate's median correlation over the step's new frames (the first step: all of its frames), against the whole pack. */
  readonly shapeMedian: number;
  /** Of those frames, how many are under their bar (the lower of 0.65 and the pack's own reading less 0.1). */
  readonly under: number;
  readonly frames: number;
  /** Mean difference (levels) from the step before's last frame to this step's first new frame: the seam a viewer sees. None on the first step. */
  readonly seam: number | null;
  /** Median mean difference between neighbouring frames inside the step: how much the picture moves anyway, to read the seam against. */
  readonly motion: number;
}

/** A third of a clip by its frames (first, middle, last), whatever its steps: whether the drift piles up towards the end. */
export interface ClipPart {
  readonly places: readonly [number, number];
  /** The shape gate's median correlation over the part's frames, against the whole pack. */
  readonly shapeMedian: number;
  readonly under: number;
  readonly frames: number;
}

export interface Drift {
  readonly steps: readonly StepDrift[];
  readonly thirds: readonly ClipPart[];
  readonly clip: { readonly shape: ShapeNumbers; readonly flicker: FlickerNumbers };
}

/** The places of a clip's three thirds: [0, a - 1], [a, b - 1], [b, frames - 1], a and b the nearest whole frames to a third and two. */
export const thirdsOf = (frames: number): [number, number][] => {
  const a = Math.round(frames / 3);
  const b = Math.round((2 * frames) / 3);
  return [[0, a - 1], [a, b - 1], [b, frames - 1]];
};

const median = (xs: readonly number[]): number => {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length === 0 ? Number.NaN : s.length % 2 === 1 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
};
const r4 = (n: number): number => Math.round(n * 10000) / 10000;

/**
 * A whole clip read step by step, the same way whatever made it (one shot, or steps): the shape gate over the clip against the whole pack,
 * its frame-by-frame correlations cut into the steps' new frames, and into the clip's thirds; the seam at each step's first new frame; the
 * motion inside each step.
 */
export async function driftOf(framesDir: string, packDir: string, stepFrames: number, fps: number, workDir: string): Promise<Drift> {
  const pack = await readControlPack(packDir);
  const files = await pngFilesOf(framesDir);
  if (files.length !== pack.written.length) throw new Error(`${framesDir} has ${files.length} frames, the pack ${pack.written.length}`);
  const view = await gateView(pack, join(workDir, 'gate-pack'));
  const shape = await checkShape(framesDir, view, { thresholds: DEFAULTS, own: true, sky: false });
  const per = ((shape.data as { perFrame?: { correlation: number; bar?: number }[] }).perFrame ?? []);
  if (per.length !== files.length) throw new Error(`the shape gate read ${per.length} frames of ${files.length}: ${shape.measured}`);
  // a frame the gate gave no correlation for is not measured, and is not read as 0 (the record's numbers are plain numbers)
  const unread = per.flatMap((f, i) => (typeof f?.correlation === 'number' && Number.isFinite(f.correlation) ? [] : [i]));
  if (unread.length > 0) throw new Error(`the shape gate gave no correlation for frame${unread.length === 1 ? '' : 's'} ${unread.slice(0, 8).join(', ')}${unread.length > 8 ? ', …' : ''}: not measured (${shape.measured})`);
  const bytes = await Promise.all(files.map(async (f) => new Uint8Array(await readFile(f))));
  const diff = (a: number, b: number): number => seamOf(bytes[a]!, bytes[b]!, `${a} -> ${b}`).numbers.meanAbs;
  const steps = stepPlaces(files.length, stepFrames).map(([a, b], k): StepDrift => {
    const places = Array.from({ length: b - a + (k === 0 ? 1 : 0) }, (_, i) => a + i + (k === 0 ? 0 : 1));
    const inside = places.slice(1).map((p) => diff(p - 1, p));
    return {
      id: `step-${k + 1}`,
      places: [a, b],
      shapeMedian: r4(median(places.map((p) => per[p]!.correlation))),
      under: places.filter((p) => !(per[p]!.correlation >= (per[p]!.bar ?? DEFAULTS.shapeCorrMin))).length,
      frames: places.length,
      seam: k === 0 ? null : diff(a, a + 1),
      motion: r4(median(inside)),
    };
  });
  const thirds = thirdsOf(files.length).map(([a, b]): ClipPart => {
    const places = Array.from({ length: b - a + 1 }, (_, i) => a + i);
    return {
      places: [a, b],
      shapeMedian: r4(median(places.map((p) => per[p]!.correlation))),
      under: places.filter((p) => !(per[p]!.correlation >= (per[p]!.bar ?? DEFAULTS.shapeCorrMin))).length,
      frames: places.length,
    };
  });
  return { steps, thirds, clip: { shape: shapeNumbersOf(shape, DEFAULTS.shapeCorrMin, DEFAULTS.shapeOwnMargin, pack.reads), flicker: flickerNumbersOf(await flickerOfFrames(framesDir, fps)) } };
}
