/**
 * Steering a clip step by step: instead of making a scene again whole, make it a few frames at a time from what is already locked, try
 * several takes of each step, keep the best and go on (STEER.md). The contract a scene keeps of it, and the pure functions that say what
 * can run, what the gates pick and what went stale. Additive to the keyframes contract (keyframes.ts): the same inputs hash, the same seam.
 *
 *   step        a stretch of the clip: `places` [a, b] of the pack, both ends included. The first step starts on the pack (place 0); every
 *               other one starts on the frame the step before ended on (place a is that step's place b), and adds b - a new frames.
 *               What it is made from (`inputs`): the frame it starts on (`start`, the sha256 of the last frame of the step before, as it
 *               was locked), the hash of the pack's stretch, the places, the model and the prompt; `inputsHash` is their hash.
 *   candidate   one trial of a step: a seed, its frames, the gates' numbers (the shape gate against the stretch, the seam to the frame it
 *               starts on, the flicker gate over the locked tail and the trial), one score, and the sha256 of its last frame.
 *   picked      the candidate the step goes on with, and who chose it: the gates (`gate`, the best score that clears the floor) or a
 *               person (`human`, over the gates). `locked` is the picked candidate's last frame (its sha256): what the next step starts on.
 *
 * A change at step k (its stretch of the pack, its prompt, its model, its pick) changes its inputs or its lock, so step k + 1 starts on
 * another frame, or on none: k and every step after it lose their lock, the steps before keep theirs.
 *
 * зводить лід: these types belong to the film's schema (a scene's `steer`, beside `keyframes`). They live here until the schema has them;
 * the studio tools hold a copy (tools/src/steer.ts) to a test that runs both on the same track.
 */
import { createHash } from 'node:crypto';
import type { FlickerNumbers, ShapeNumbers } from './contract.ts';
import type { SeamNumbers } from './keyframes.ts';

/** What a step is made from. */
export interface StepInputs {
  /** The sha256 of the frame it starts on: the locked last frame of the step before. Null for the first step, and while the step before is not locked. */
  readonly start: string | null;
  /** The hash of the pack's stretch under the step (`stretchHash`): every layer of its frames, and their camera. */
  readonly pack: string;
  /** The clip places it spans, both ends included. */
  readonly places: readonly [number, number];
  readonly model: string;
  readonly prompt: string;
}

/** The gates' numbers of one trial: the shape gate against the stretch, the seam to the frame it starts on (none on the first step), the flicker gate. */
export interface StepGates {
  readonly shape: ShapeNumbers;
  readonly seam: SeamNumbers | null;
  readonly flicker: FlickerNumbers;
}

/** One trial of a step. `run` is its frames' folder, relative to the board. */
export interface StepCandidate {
  readonly id: string;
  readonly seed: number;
  readonly model: string;
  readonly run: string;
  readonly frames: number;
  /** The sha256 of its last frame: what the next step starts on when it is locked. */
  readonly lastSha256: string;
  readonly inputs: StepInputs;
  readonly inputsHash: string;
  readonly gates: StepGates;
  /** `scoreOf(gates)`: higher is better. */
  readonly score: number;
}

export type PickedBy = 'gate' | 'human';

export interface Step {
  /** `step-<n>`, from 1. */
  readonly id: string;
  readonly inputs: StepInputs;
  readonly inputsHash: string;
  readonly candidates: readonly StepCandidate[];
  readonly picked?: { readonly id: string; readonly by: PickedBy };
  /** The lock: the picked candidate's last frame, its sha256. */
  readonly locked?: string;
}

/** What a trial must reach to be locked by the gates: the shape gate's median correlation, the seam's mean difference (levels), a flicker gate that did not fail. */
export interface SteerFloor {
  readonly minShape: number;
  readonly maxSeam: number;
}

/**
 * A scene's steered clip: the control pack (the id of one of its artifacts), the model and prompt a step starts with, the new frames a
 * step adds and the trials it makes, the floor (null: the gates lock the best trial whatever it reached, the steps without selection),
 * and the steps.
 */
export interface SteerTrack {
  readonly controlPack: string;
  readonly model: string;
  readonly prompt: string;
  readonly stepFrames: number;
  readonly trials: number;
  readonly floor: SteerFloor | null;
  readonly steps: readonly Step[];
}

/** The floor unless told otherwise: the shape gate's median at 0.5 or more, a seam of 6 levels or less, no flicker. */
export const DEFAULT_FLOOR: SteerFloor = { minShape: 0.5, maxSeam: 6 };

/** What a level of seam costs a trial's score, in correlation: 0.01 (a seam of 10 levels weighs as much as 0.1 of the shape gate's median). */
export const SEAM_WEIGHT = 0.01;
/** What a flicker gate that failed costs a trial's score. */
export const FLICKER_COST = 0.1;

const sha256 = (text: string): string => createHash('sha256').update(text, 'utf8').digest('hex');

/** The hash of a step's inputs: SHA-256 of the JSON array [start, pack, first place, last place, model, prompt]. */
export const stepInputsHashOf = (i: StepInputs): string => sha256(JSON.stringify([i.start, i.pack, i.places[0], i.places[1], i.model, i.prompt]));

export const stepId = (n: number): string => `step-${n}`;

/** The clip places of each step: [0, S], [S, 2S], ... to the last place `frames - 1`; the last step may be shorter. */
export function stepPlaces(frames: number, stepFrames: number): Array<readonly [number, number]> {
  if (!Number.isInteger(frames) || frames < 2) throw new Error(`a steered clip has two frames or more, got ${frames}`);
  if (!Number.isInteger(stepFrames) || stepFrames < 1) throw new Error(`a step adds one new frame or more, got ${stepFrames}`);
  const out: Array<readonly [number, number]> = [];
  for (let a = 0; a < frames - 1; a += stepFrames) out.push([a, Math.min(a + stepFrames, frames - 1)]);
  return out;
}

/** The one number the gates give a trial: the shape gate's median correlation, less 0.01 a level of seam, less 0.1 when the flicker gate failed. Four decimals. */
export function scoreOf(g: StepGates): number {
  const s = g.shape.medianCorrelation - (g.seam === null ? 0 : g.seam.meanAbs * SEAM_WEIGHT) - (g.flicker.status === 'FAIL' ? FLICKER_COST : 0);
  return Math.round(s * 10000) / 10000;
}

/** Why a trial does not clear the floor, as sentences (none: it does, and so does every trial when there is no floor). */
export function belowFloor(c: StepCandidate, floor: SteerFloor | null): string[] {
  if (floor === null) return [];
  const out: string[] = [];
  if (!(c.gates.shape.medianCorrelation >= floor.minShape)) out.push(`shape median ${c.gates.shape.medianCorrelation} under ${floor.minShape}`);
  if (c.gates.seam !== null && !(c.gates.seam.meanAbs <= floor.maxSeam)) out.push(`seam ${c.gates.seam.meanAbs} levels over ${floor.maxSeam}`);
  if (c.gates.flicker.status === 'FAIL') out.push('the flicker gate failed');
  return out;
}

/** A step's candidates made on its inputs as they are now. */
export const currentCandidates = (step: Step): StepCandidate[] => step.candidates.filter((c) => c.inputsHash === step.inputsHash);

/** What the gates pick of a step: the best score among its current trials that clear the floor (ties: the earlier trial), or none, with why. */
export function gatePick(step: Step, floor: SteerFloor | null): { readonly id: string | null; readonly reasons: readonly string[] } {
  const now = currentCandidates(step);
  if (now.length === 0) return { id: null, reasons: ['no trial of its inputs yet'] };
  const clear = now.filter((c) => belowFloor(c, floor).length === 0);
  if (clear.length === 0) return { id: null, reasons: now.map((c) => `${c.id}: ${belowFloor(c, floor).join(', ')}`) };
  const best = clear.reduce((a, b) => (b.score > a.score ? b : a));
  return { id: best.id, reasons: [] };
}

/** The lock of a step, when it holds: its pick is one of its current trials and `locked` is that trial's last frame. Null otherwise. */
export function lockOf(step: Step): string | null {
  if (step.picked === undefined || step.locked === undefined) return null;
  const c = step.candidates.find((x) => x.id === step.picked!.id);
  return c !== undefined && c.inputsHash === step.inputsHash && c.lastSha256 === step.locked ? step.locked : null;
}

/** The stretches of the pack a clip is stepped over: each step's places and the hash of the pack under them. */
export interface Stretch {
  readonly places: readonly [number, number];
  readonly pack: string;
}

/**
 * The steps over these stretches, in order. A step already there (`kept`, same id) keeps its trials, its pick and lock, its model and its
 * prompt; a new one starts with `settings`. Every step's inputs are made again: the first starts on the pack, every next one on the lock
 * of the step before as it holds now (none: it waits), so a step that lost its lock takes every step after it along.
 */
export function planSteps(stretches: readonly Stretch[], settings: { readonly model: string; readonly prompt: string }, kept: readonly Step[] = []): Step[] {
  const out: Step[] = [];
  let before: string | null = null;
  for (const [k, s] of stretches.entries()) {
    const id = stepId(k + 1);
    const had = kept.find((x) => x.id === id);
    const inputs: StepInputs = { start: k === 0 ? null : before, pack: s.pack, places: [s.places[0], s.places[1]], model: had?.inputs.model ?? settings.model, prompt: had?.inputs.prompt ?? settings.prompt };
    const step: Step = {
      id, inputs, inputsHash: stepInputsHashOf(inputs), candidates: had?.candidates ?? [],
      ...(had?.picked !== undefined ? { picked: had.picked } : {}), ...(had?.locked !== undefined ? { locked: had.locked } : {}),
    };
    out.push(step);
    before = lockOf(step);
  }
  return out;
}

/** The steps with the model and the prompt set from step `from` (an id) on: what a change of either at step k does. */
export function withSettings(steps: readonly Step[], from: string, set: { readonly model?: string; readonly prompt?: string }): Step[] {
  const k = steps.findIndex((s) => s.id === from);
  if (k < 0) throw new Error(`there is no step "${from}"; the steps are ${steps.map((s) => s.id).join(', ') || '(none)'}`);
  return steps.map((s, i) => (i < k ? s : { ...s, inputs: { ...s.inputs, ...(set.model !== undefined ? { model: set.model } : {}), ...(set.prompt !== undefined ? { prompt: set.prompt } : {}) } }));
}

const short = (h: string | null): string => (h === null ? 'none' : h.slice(0, 8));

/** What differs between two sets of inputs of one step, as sentences. */
export function stepInputsChanged(was: StepInputs, now: StepInputs): string[] {
  const out: string[] = [];
  if (was.start !== now.start) out.push(now.start === null ? 'the step before is no longer locked' : `it starts on another frame (${short(was.start)} -> ${short(now.start)})`);
  if (was.pack !== now.pack) out.push(`the pack changed under it (${short(was.pack)} -> ${short(now.pack)})`);
  if (was.places[0] !== now.places[0] || was.places[1] !== now.places[1]) out.push(`the places moved (${was.places[0]}-${was.places[1]} -> ${now.places[0]}-${now.places[1]})`);
  if (was.model !== now.model) out.push(`the model changed (${was.model || 'none'} -> ${now.model || 'none'})`);
  if (was.prompt !== now.prompt) out.push('the prompt changed');
  return out;
}

/** The steps of `after` whose inputs are not what they were in `before` (or that are new), with why: what a change made stale. */
export function staleSteps(before: readonly Step[], after: readonly Step[]): { readonly id: string; readonly reasons: readonly string[] }[] {
  const out: { id: string; reasons: string[] }[] = [];
  for (const s of after) {
    const was = before.find((b) => b.id === s.id);
    if (!was) out.push({ id: s.id, reasons: ['a new step'] });
    else if (was.inputsHash !== s.inputsHash) out.push({ id: s.id, reasons: stepInputsChanged(was.inputs, s.inputs) });
    else if (lockOf(was) !== null && lockOf(s) === null) out.push({ id: s.id, reasons: ['its lock was taken off'] });
  }
  return out;
}

/** Why a step cannot run yet, as sentences (none: it can). */
export function whyNotStep(step: Step): string[] {
  return step.inputs.places[0] > 0 && step.inputs.start === null ? ['the step before is not locked'] : [];
}

export type StepStateName = 'waiting' | 'ready' | 'open' | 'locked' | 'stale';

/**
 * Where a step stands: `waiting` (the step before is not locked), `stale` (its pick was made on other inputs: `reasons` says why),
 * `locked` (its pick is one of its current trials), `open` (it has trials of its inputs and none is picked: `reasons` says why the gates
 * took none), `ready` (no trial of its inputs yet).
 */
export function stepState(step: Step, floor: SteerFloor | null): { readonly state: StepStateName; readonly reasons: readonly string[] } {
  const why = whyNotStep(step);
  if (why.length > 0) return { state: 'waiting', reasons: why };
  const pick = step.picked === undefined ? undefined : step.candidates.find((c) => c.id === step.picked!.id);
  if (pick !== undefined && pick.inputsHash !== step.inputsHash) return { state: 'stale', reasons: stepInputsChanged(pick.inputs, step.inputs) };
  if (lockOf(step) !== null) return { state: 'locked', reasons: [] };
  if (currentCandidates(step).length === 0) return { state: 'ready', reasons: [] };
  return { state: 'open', reasons: gatePick(step, floor).reasons };
}

/** The step to run next: the first that is not locked (none: every step is). */
export const nextStep = (track: SteerTrack): Step | undefined => track.steps.find((s) => lockOf(s) === null);

const ID = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const HEX = /^[0-9a-f]{64}$/;

/** What is wrong with a track, as sentences (none: nothing): the steps are the stretches in order, hashes are of their inputs, picks are trials and locks their last frames, scores are the gates'. */
export function steerProblems(track: SteerTrack): string[] {
  const out: string[] = [];
  if (!Number.isInteger(track.stepFrames) || track.stepFrames < 1) out.push(`stepFrames is a whole number of new frames, 1 or more, got ${track.stepFrames}`);
  if (!Number.isInteger(track.trials) || track.trials < 1 || track.trials > 16) out.push(`trials is 1 to 16, got ${track.trials}`);
  if (track.floor !== null && !(track.floor.minShape >= -1 && track.floor.minShape <= 1 && track.floor.maxSeam >= 0 && track.floor.maxSeam <= 255)) out.push('the floor is a shape median from -1 to 1 and a seam from 0 to 255 levels');
  const want = planSteps(track.steps.map((s) => ({ places: s.inputs.places, pack: s.inputs.pack })), track, track.steps);
  for (const [k, s] of track.steps.entries()) {
    if (s.id !== stepId(k + 1)) out.push(`step ${k + 1} is called "${s.id}", not ${stepId(k + 1)}`);
    if (!HEX.test(s.inputs.pack)) out.push(`${s.id}: the pack's hash is 64 hex digits`);
    const before = track.steps[k - 1];
    if (k === 0 ? s.inputs.places[0] !== 0 : s.inputs.places[0] !== before!.inputs.places[1]) out.push(`${s.id} does not start where the step before ends`);
    if (!(s.inputs.places[1] > s.inputs.places[0])) out.push(`${s.id} adds no frame (places ${s.inputs.places[0]}-${s.inputs.places[1]})`);
    if (s.inputsHash !== stepInputsHashOf(s.inputs)) out.push(`${s.id}: its inputsHash is not the hash of its inputs`);
    else if (want[k]!.inputsHash !== s.inputsHash) out.push(`${s.id}: it does not start on the lock of the step before`);
    const ids = new Set<string>();
    for (const c of s.candidates) {
      if (!ID.test(c.id)) out.push(`${s.id}: "${c.id}" is not a short lower-case id`);
      if (ids.has(c.id)) out.push(`${s.id}: two trials are called "${c.id}"`);
      ids.add(c.id);
      if (!HEX.test(c.lastSha256)) out.push(`${s.id}, ${c.id}: lastSha256 is 64 hex digits`);
      if (c.inputsHash !== stepInputsHashOf(c.inputs)) out.push(`${s.id}, ${c.id}: its inputsHash is not the hash of its inputs`);
      if (c.score !== scoreOf(c.gates)) out.push(`${s.id}, ${c.id}: its score is not the gates' (${scoreOf(c.gates)})`);
      if (c.frames !== c.inputs.places[1] - c.inputs.places[0] + 1) out.push(`${s.id}, ${c.id}: ${c.frames} frames for places ${c.inputs.places[0]}-${c.inputs.places[1]}`);
    }
    if ((s.picked === undefined) !== (s.locked === undefined)) out.push(`${s.id}: picked and locked are both set or both left out`);
    if (s.picked !== undefined) {
      const c = s.candidates.find((x) => x.id === s.picked!.id);
      if (!c) out.push(`${s.id}: the pick "${s.picked.id}" is not one of its trials`);
      else if (c.lastSha256 !== s.locked) out.push(`${s.id}: locked is not the last frame of the pick`);
    }
  }
  return out;
}
