/**
 * A scene's clip steered step by step (neural/STEER.md): made a few frames at a time from what is locked, N trials of each step, the
 * gates' pick or a person's locked, and on to the next. Three tools: add a step's trials (the gates pick among them here, by the floor
 * the track keeps), pick a trial by hand over the gates, read. The tools keep the record; the frames are made by the `steer` command,
 * whose JSON these take (`steer step --json`, `steer status --json`).
 *
 * The record's shape is the steer contract (`neural/src/steer.ts`); the schemas below are its argument-side copy, held to it by a type
 * test, and so are the pure functions that plan the steps, pick, and say what went stale (a test runs both on the same track:
 * test/tools.steer.test.ts). The scene keeps the track as `steer`, beside the fields the schema knows, until the schema has it.
 *
 * The gates' numbers a trial carries are the film schema's (`@masia-media-lab/spec`), as a keyframe segment's run carries them.
 *
 * `STEER_TOOLS` is in the studio `REGISTRY` (registry.ts), after the keyframe tools.
 */
import { z } from 'zod';
import {
  FlickerNumbersSchema,
  SeamNumbersSchema,
  SegmentRunSchema,
  ShapeNumbersSchema,
  clone,
  commit,
  refuse,
  sha256Hex,
  type Change,
  type FilmSpec,
  type OpResult,
  type Refusal,
  type Scene,
} from '@masia-media-lab/spec';
import { refuseWith, runPreviewed } from './common.ts';
import { defineTool, expectedDraftVersionArg } from './define.ts';

/** The id rule of a trial, the hash rule and the count rule: the schema's, as a keyframe segment's run has them. */
const shortId = SegmentRunSchema.shape.id;
const hex64 = SegmentRunSchema.shape.inputsHash;
const count = SegmentRunSchema.shape.seed;

export const StepInputsSchema = z.object({
  start: hex64.nullable().describe('The sha256 of the frame the step starts on: the locked last frame of the step before; null for the first step'),
  pack: hex64.describe('The hash of the pack\'s stretch under the step'),
  places: z.tuple([count, count]).describe('The clip places it spans, both ends included'),
  model: z.string(),
  prompt: z.string(),
});

export const StepGatesSchema = z.object({ shape: ShapeNumbersSchema, seam: SeamNumbersSchema.nullable(), flicker: FlickerNumbersSchema });

export const StepCandidateSchema = z.object({
  id: shortId,
  seed: count,
  model: z.string().min(1),
  run: z.string().min(1).describe('Its frames\' folder, relative to the steered clip\'s folder'),
  frames: count.min(2),
  lastSha256: hex64,
  inputs: StepInputsSchema,
  inputsHash: hex64,
  gates: StepGatesSchema,
  score: z.number(),
});

export const StepSchema = z.object({
  id: z.string().regex(/^step-[1-9][0-9]*$/, 'step-<n>'),
  inputs: StepInputsSchema,
  inputsHash: hex64,
  candidates: z.array(StepCandidateSchema),
  picked: z.object({ id: shortId, by: z.enum(['gate', 'human']) }).optional(),
  locked: hex64.optional(),
});

export const SteerFloorSchema = z.object({ minShape: z.number().min(-1).max(1), maxSeam: z.number().min(0).max(255) });

export const SteerTrackSchema = z.object({
  controlPack: shortId,
  model: z.string(),
  prompt: z.string(),
  stepFrames: z.number().int().min(1),
  trials: z.number().int().min(1).max(16),
  floor: SteerFloorSchema.nullable(),
  steps: z.array(StepSchema),
});

export type StepInputsRecord = z.infer<typeof StepInputsSchema>;
export type StepCandidateRecord = z.infer<typeof StepCandidateSchema>;
export type StepRecord = z.infer<typeof StepSchema>;
export type SteerTrackRecord = z.infer<typeof SteerTrackSchema>;

type Frozen<T> = T extends object ? { readonly [K in keyof T]: Frozen<T[K]> } : T;
export type StepInputsView = Frozen<StepInputsRecord>;
export type StepCandidateView = Frozen<StepCandidateRecord>;
export type StepView = Frozen<StepRecord>;
export type SteerTrackView = Frozen<SteerTrackRecord>;
type Floor = Frozen<z.infer<typeof SteerFloorSchema>>;
type Gates = Frozen<z.infer<typeof StepGatesSchema>>;

// -- the contract's pure functions, the copy the tools run (held to neural/src/steer.ts by test/tools.steer.test.ts) -----------------

export const DEFAULT_FLOOR: Floor = { minShape: 0.5, maxSeam: 6 };
export const SEAM_WEIGHT = 0.01;
export const FLICKER_COST = 0.1;

export const stepInputsHashOf = (i: StepInputsView): string => sha256Hex(JSON.stringify([i.start, i.pack, i.places[0], i.places[1], i.model, i.prompt]));
export const stepId = (n: number): string => `step-${n}`;

export function scoreOf(g: Gates): number {
  const s = g.shape.medianCorrelation - (g.seam === null ? 0 : g.seam.meanAbs * SEAM_WEIGHT) - (g.flicker.status === 'FAIL' ? FLICKER_COST : 0);
  return Math.round(s * 10000) / 10000;
}

export function belowFloor(c: StepCandidateView, floor: Floor | null): string[] {
  if (floor === null) return [];
  const out: string[] = [];
  if (!(c.gates.shape.medianCorrelation >= floor.minShape)) out.push(`shape median ${c.gates.shape.medianCorrelation} under ${floor.minShape}`);
  if (c.gates.seam !== null && !(c.gates.seam.meanAbs <= floor.maxSeam)) out.push(`seam ${c.gates.seam.meanAbs} levels over ${floor.maxSeam}`);
  if (c.gates.flicker.status === 'FAIL') out.push('the flicker gate failed');
  return out;
}

export const currentCandidates = (step: StepView): StepCandidateView[] => step.candidates.filter((c) => c.inputsHash === step.inputsHash);

export function gatePick(step: StepView, floor: Floor | null): { readonly id: string | null; readonly reasons: readonly string[] } {
  const now = currentCandidates(step);
  if (now.length === 0) return { id: null, reasons: ['no trial of its inputs yet'] };
  const clear = now.filter((c) => belowFloor(c, floor).length === 0);
  if (clear.length === 0) return { id: null, reasons: now.map((c) => `${c.id}: ${belowFloor(c, floor).join(', ')}`) };
  const best = clear.reduce((a, b) => (b.score > a.score ? b : a));
  return { id: best.id, reasons: [] };
}

export function lockOf(step: StepView): string | null {
  if (step.picked === undefined || step.locked === undefined) return null;
  const c = step.candidates.find((x) => x.id === step.picked!.id);
  return c !== undefined && c.inputsHash === step.inputsHash && c.lastSha256 === step.locked ? step.locked : null;
}

export interface StretchView {
  readonly places: readonly [number, number];
  readonly pack: string;
}

export function planSteps(stretches: readonly StretchView[], settings: { readonly model: string; readonly prompt: string }, kept: readonly StepView[] = []): StepView[] {
  const out: StepView[] = [];
  let before: string | null = null;
  for (const [k, s] of stretches.entries()) {
    const id = stepId(k + 1);
    const had = kept.find((x) => x.id === id);
    const inputs: StepInputsView = { start: k === 0 ? null : before, pack: s.pack, places: [s.places[0], s.places[1]], model: had?.inputs.model ?? settings.model, prompt: had?.inputs.prompt ?? settings.prompt };
    const step: StepView = {
      id, inputs, inputsHash: stepInputsHashOf(inputs), candidates: had?.candidates ?? [],
      ...(had?.picked !== undefined ? { picked: had.picked } : {}), ...(had?.locked !== undefined ? { locked: had.locked } : {}),
    };
    out.push(step);
    before = lockOf(step);
  }
  return out;
}

export function withSettings(steps: readonly StepView[], from: string, set: { readonly model?: string; readonly prompt?: string }): StepView[] {
  const k = steps.findIndex((s) => s.id === from);
  if (k < 0) throw new Error(`there is no step "${from}"; the steps are ${steps.map((s) => s.id).join(', ') || '(none)'}`);
  return steps.map((s, i) => (i < k ? s : { ...s, inputs: { ...s.inputs, ...(set.model !== undefined ? { model: set.model } : {}), ...(set.prompt !== undefined ? { prompt: set.prompt } : {}) } }));
}

const short = (h: string | null): string => (h === null ? 'none' : h.slice(0, 8));

export function stepInputsChanged(was: StepInputsView, now: StepInputsView): string[] {
  const out: string[] = [];
  if (was.start !== now.start) out.push(now.start === null ? 'the step before is no longer locked' : `it starts on another frame (${short(was.start)} -> ${short(now.start)})`);
  if (was.pack !== now.pack) out.push(`the pack changed under it (${short(was.pack)} -> ${short(now.pack)})`);
  if (was.places[0] !== now.places[0] || was.places[1] !== now.places[1]) out.push(`the places moved (${was.places[0]}-${was.places[1]} -> ${now.places[0]}-${now.places[1]})`);
  if (was.model !== now.model) out.push(`the model changed (${was.model || 'none'} -> ${now.model || 'none'})`);
  if (was.prompt !== now.prompt) out.push('the prompt changed');
  return out;
}

export function staleSteps(before: readonly StepView[], after: readonly StepView[]): { readonly id: string; readonly reasons: readonly string[] }[] {
  const out: { id: string; reasons: string[] }[] = [];
  for (const s of after) {
    const was = before.find((b) => b.id === s.id);
    if (!was) out.push({ id: s.id, reasons: ['a new step'] });
    else if (was.inputsHash !== s.inputsHash) out.push({ id: s.id, reasons: stepInputsChanged(was.inputs, s.inputs) });
    else if (lockOf(was) !== null && lockOf(s) === null) out.push({ id: s.id, reasons: ['its lock was taken off'] });
  }
  return out;
}

export function whyNotStep(step: StepView): string[] {
  return step.inputs.places[0] > 0 && step.inputs.start === null ? ['the step before is not locked'] : [];
}

export type StepStateName = 'waiting' | 'ready' | 'open' | 'locked' | 'stale';

export function stepState(step: StepView, floor: Floor | null): { readonly state: StepStateName; readonly reasons: readonly string[] } {
  const why = whyNotStep(step);
  if (why.length > 0) return { state: 'waiting', reasons: why };
  const pick = step.picked === undefined ? undefined : step.candidates.find((c) => c.id === step.picked!.id);
  if (pick !== undefined && pick.inputsHash !== step.inputsHash) return { state: 'stale', reasons: stepInputsChanged(pick.inputs, step.inputs) };
  if (lockOf(step) !== null) return { state: 'locked', reasons: [] };
  if (currentCandidates(step).length === 0) return { state: 'ready', reasons: [] };
  return { state: 'open', reasons: gatePick(step, floor).reasons };
}

// -- the ops ----------------------------------------------------------------------------------------------------------------------

/** A scene with the track the film's schema does not have yet. */
type SceneWithSteer = Scene & { steer?: SteerTrackView };

const isRefusal = (v: unknown): v is Refusal => typeof v === 'object' && v !== null && (v as { ok?: unknown }).ok === false;
const ids = (xs: readonly { id: string }[] | undefined): string[] => (xs ?? []).map((x) => x.id);

const sceneOf = (spec: FilmSpec, id: string): SceneWithSteer | Refusal =>
  (spec.scenes.find((s) => s.id === id) as SceneWithSteer | undefined) ??
  refuse('SCENE_UNKNOWN', `There is no scene "${id}". Scenes: ${spec.scenes.map((s) => s.id).join(', ') || '(none)'}.`, { id });

const stepOf = (scene: SceneWithSteer, track: SteerTrackView, id: string): StepView | Refusal =>
  track.steps.find((s) => s.id === id) ??
  refuse('BAD_ARGS', `Scene ${scene.id} has no step "${id}". Steps: ${ids(track.steps).join(', ') || '(none)'}.`, { sceneId: scene.id, step: id });

export interface Retracked {
  readonly result: OpResult;
  readonly stale: ReturnType<typeof staleSteps>;
}
const no = (r: Refusal): Retracked => ({ result: r, stale: [] });
const stretchesOf = (steps: readonly StepView[]): StretchView[] => steps.map((s) => ({ places: s.inputs.places, pack: s.inputs.pack }));

/** The track with its steps replaced and planned again; the scene's change; what went stale (a step the track did not have is not). */
function retrack(spec: FilmSpec, scene: SceneWithSteer, track: SteerTrackView, steps: readonly StepView[], field: string): Retracked {
  const nextSteps = planSteps(stretchesOf(track.steps), track, steps);
  const nextTrack: SteerTrackView = { ...track, steps: nextSteps };
  const next = clone(spec);
  (next.scenes.find((s) => s.id === scene.id) as SceneWithSteer).steer = nextTrack;
  const change: Change = { kind: 'scene.set', sceneId: scene.id, field, from: summary(scene.steer), to: summary(nextTrack) };
  const before = scene.steer?.steps ?? [];
  return { result: commit(spec, next, [change]), stale: staleSteps(before, nextSteps).filter((s) => before.some((b) => b.id === s.id && b.candidates.length > 0)) };
}

/** A track in a line a change can carry: each step with its trials, its pick and its state. */
function summary(track: SteerTrackView | undefined): string[] {
  if (!track) return [];
  return track.steps.map((s) => `${s.id} (${s.inputs.places[0]}-${s.inputs.places[1]}): ${s.candidates.length} trials${s.picked ? `, ${s.picked.id} by ${s.picked.by}` : ''}, ${stepState(s, track.floor).state}`);
}

/** How a scene's steered clip starts: the control pack's artifact and hash, the settings, and the pack's stretches (`steer status --json`). */
export const SteerStartSchema = z.object({
  controlPack: shortId.describe('The id of the scene\'s artifact that is the control pack'),
  pack: hex64.describe('The control pack\'s contentHash'),
  stepFrames: z.number().int().min(1),
  trials: z.number().int().min(1).max(16),
  floor: SteerFloorSchema.nullable().describe('What a trial must reach for the gates to lock it; null: the best trial whatever it reached'),
  model: z.string(),
  prompt: z.string(),
  stretches: z.array(z.object({ places: z.tuple([count, count]), pack: hex64 })).min(1),
});

export interface SteerStepArgs {
  scene: string;
  step: string;
  trials: StepCandidateRecord[];
  start?: z.infer<typeof SteerStartSchema> | undefined;
}

/**
 * A step's trials (what `steer step --json` prints as `trials`), made on the step's inputs: a trial made on another start frame, another
 * stretch or other places is refused as stale; one made with another model or prompt makes them the step's and every later step's. Then
 * the gates pick here, by the track's floor: the best trial that clears it is locked (`by: gate`), or the step stays open with why. A
 * step locked by hand keeps its pick.
 */
export function steerStep(spec: FilmSpec, a: SteerStepArgs): Retracked {
  const scene = sceneOf(spec, a.scene);
  if (isRefusal(scene)) return no(scene);
  let track = scene.steer;
  if (!track) {
    if (!a.start) return no(refuse('BAD_ARGS', `Scene ${scene.id} has no steered clip yet: give start (the control pack, the settings and the pack's stretches) to begin it.`, { sceneId: scene.id }));
    const artifact = scene.artifacts?.find((x) => x.id === a.start!.controlPack);
    if (!artifact) return no(refuse('BAD_ARGS', `Scene ${scene.id} has no artifact "${a.start.controlPack}": add the control pack first (studio_neural_attach adds it). Artifacts: ${ids(scene.artifacts).join(', ') || '(none)'}.`, { sceneId: scene.id, controlPack: a.start.controlPack }));
    if (artifact.sha256 !== undefined && artifact.sha256 !== a.start.pack) return no(refuse('BAD_ARGS', `The clip is steered on the pack ${a.start.pack.slice(0, 12)}, but the artifact ${artifact.id} is the pack ${artifact.sha256.slice(0, 12)}.`, { sceneId: scene.id, controlPack: artifact.id }));
    const { stretches, pack: _p, ...settings } = a.start;
    for (const [k, s] of stretches.entries()) {
      const before = stretches[k - 1];
      if ((k === 0 ? s.places[0] !== 0 : s.places[0] !== before!.places[1]) || !(s.places[1] > s.places[0])) return no(refuse('BAD_ARGS', `Stretch ${k + 1} (places ${s.places[0]}-${s.places[1]}) does not go on from where the one before ends.`, { sceneId: scene.id, stretch: k + 1 }));
    }
    track = { ...settings, steps: planSteps(stretches, settings) };
  } else if (a.start) return no(refuse('BAD_ARGS', `Scene ${scene.id} already has a steered clip: leave start out.`, { sceneId: scene.id }));
  const st = stepOf(scene, track, a.step);
  if (isRefusal(st)) return no(st);
  const why = whyNotStep(st);
  if (why.length > 0) return no(refuse('BAD_ARGS', `Step ${st.id} cannot run: ${why.join('; ')}.`, { sceneId: scene.id, step: st.id }));
  if (a.trials.length === 0) return no(refuse('BAD_ARGS', 'Give the step one trial or more.', { sceneId: scene.id, step: st.id }));
  const first = a.trials[0]!.inputs;
  for (const c of a.trials) {
    if (c.inputsHash !== stepInputsHashOf(c.inputs)) return no(refuse('BAD_ARGS', `Trial ${c.id}: its inputsHash is not the hash of its inputs.`, { sceneId: scene.id, trial: c.id }));
    if (c.score !== scoreOf(c.gates)) return no(refuse('BAD_ARGS', `Trial ${c.id}: its score is not the gates' (${scoreOf(c.gates)}).`, { sceneId: scene.id, trial: c.id }));
    if (c.frames !== c.inputs.places[1] - c.inputs.places[0] + 1) return no(refuse('BAD_ARGS', `Trial ${c.id}: ${c.frames} frames for places ${c.inputs.places[0]}-${c.inputs.places[1]}.`, { sceneId: scene.id, trial: c.id }));
    if (c.inputsHash !== a.trials[0]!.inputsHash) return no(refuse('BAD_ARGS', `Trials ${a.trials[0]!.id} and ${c.id} were made on other inputs: add one step's trials of one run at a time.`, { sceneId: scene.id, trial: c.id }));
  }
  const ends = stepInputsChanged(first, { ...st.inputs, model: first.model, prompt: first.prompt });
  if (ends.length > 0) return no(refuse('BAD_ARGS', `The trials were made on other inputs than step ${st.id} has now (${ends.join('; ')}): they are stale; run the step again.`, { sceneId: scene.id, step: st.id, stale: ends }));
  const taken = new Set(ids(st.candidates));
  for (const c of a.trials) {
    if (taken.has(c.id)) return no(refuse('ID_TAKEN', `Step ${st.id} already has a trial "${c.id}".`, { sceneId: scene.id, step: st.id, id: c.id }));
    taken.add(c.id);
  }
  const base = track.model === '' ? { ...track, model: first.model } : track;
  const moved = first.model !== st.inputs.model || first.prompt !== st.inputs.prompt ? withSettings(track.steps, st.id, { model: first.model, prompt: first.prompt }) : track.steps;
  const replanned = planSteps(stretchesOf(track.steps), base, moved);
  const now = replanned.find((s) => s.id === st.id)!;
  const kept = lockOf(now) !== null && now.picked?.by === 'human';
  const { picked: _p, locked: _l, ...open } = now;
  const withTrials: StepView = { ...(kept ? now : open), candidates: [...now.candidates, ...a.trials] };
  const pick = kept ? null : gatePick(withTrials, base.floor);
  const done: StepView = pick !== null && pick.id !== null ? { ...withTrials, picked: { id: pick.id, by: 'gate' }, locked: withTrials.candidates.find((c) => c.id === pick.id)!.lastSha256 } : withTrials;
  return retrack(spec, scene, base, replanned.map((s) => (s.id === done.id ? done : s)), `steer.${st.id}`);
}

export interface SteerPickArgs {
  scene: string;
  step: string;
  trial: string;
}

/** A person's pick over the gates: the step is locked on the trial (`by: human`), and every step after it loses its lock. A stale trial is refused. */
export function steerPick(spec: FilmSpec, a: SteerPickArgs): Retracked {
  const scene = sceneOf(spec, a.scene);
  if (isRefusal(scene)) return no(scene);
  const track = scene.steer;
  if (!track) return no(refuse('BAD_ARGS', `Scene ${scene.id} has no steered clip: add a step's trials with studio_steer_step.`, { sceneId: scene.id }));
  const st = stepOf(scene, track, a.step);
  if (isRefusal(st)) return no(st);
  const why = whyNotStep(st);
  if (why.length > 0) return no(refuse('BAD_ARGS', `Step ${st.id} cannot be picked: ${why.join('; ')}.`, { sceneId: scene.id, step: st.id }));
  const c = st.candidates.find((x) => x.id === a.trial);
  if (!c) return no(refuse('BAD_ARGS', `Step ${st.id} has no trial "${a.trial}". Trials: ${ids(st.candidates).join(', ') || '(none)'}.`, { sceneId: scene.id, step: st.id, trial: a.trial }));
  if (c.inputsHash !== st.inputsHash) return no(refuse('BAD_ARGS', `Trial ${c.id} was made on other inputs than step ${st.id} has now (${stepInputsChanged(c.inputs, st.inputs).join('; ')}): it is stale.`, { sceneId: scene.id, step: st.id, trial: c.id }));
  return retrack(spec, scene, track, track.steps.map((s) => (s.id === st.id ? { ...s, picked: { id: c.id, by: 'human' as const }, locked: c.lastSha256 } : s)), `steer.${st.id}`);
}

// -- the tools ---------------------------------------------------------------------------------------------------------------------

const previewArgs = {
  apply: z.boolean().optional().describe('Write the change. Without it the call is a preview'),
  planHash: z.string().optional().describe('The planHash the preview returned; needed with apply: true'),
  expectedDraftVersion: expectedDraftVersionArg,
};

function tracked<A>(op: (spec: FilmSpec, a: A) => Retracked, a: A): { readonly op: (spec: FilmSpec) => OpResult; readonly stale: () => ReturnType<typeof staleSteps> } {
  let stale: ReturnType<typeof staleSteps> = [];
  return {
    op: (spec) => {
      const r = op(spec, a);
      stale = r.stale;
      return r.result;
    },
    stale: () => stale,
  };
}

const trackIn = (spec: FilmSpec, sceneId: string): SteerTrackView | undefined => (spec.scenes.find((s) => s.id === sceneId) as SceneWithSteer | undefined)?.steer;
const staleText = (stale: ReturnType<typeof staleSteps>): string =>
  stale.length === 0 ? 'no step went stale' : `stale now: ${stale.map((s) => `${s.id} (${s.reasons.join('; ')})`).join(', ')}`;

export const studioSteerStep = defineTool({
  name: 'studio_steer_step',
  summary: 'Records the trial clips of one short step of a scene\'s clip, and lets the checks lock the best one.',
  description:
    'Add the trials of one step of a scene\'s steered clip (as `steer step --json` prints them): each a few frames from the locked frame of the step before, with the shape gate, the seam to that frame and the flicker gate. Trials made on another start frame or stretch are refused as stale; another model or prompt becomes the step\'s and every later step\'s. The gates then lock the best trial that clears the track\'s floor, or the step stays open with why. The first call starts the clip: give start. Previews until you repeat it with apply: true and the preview\'s planHash.',
  write: true,
  schema: z.object({
    scene: z.string().describe('Scene id'),
    step: z.string().describe('The step\'s id, step-<n>'),
    trials: z.array(StepCandidateSchema).min(1),
    start: SteerStartSchema.optional().describe('Only on the first call of a scene: what the steered clip is made on'),
    ...previewArgs,
  }),
  run: (args, run) => {
    const { apply: _a, planHash: _p, expectedDraftVersion: _v, ...opArgs } = args;
    const t = tracked(steerStep, opArgs);
    return runPreviewed(
      run,
      'studio_steer_step',
      args,
      opArgs,
      t.op,
      (_c, after) => {
        const tr = trackIn(after, args.scene)!;
        const s = tr.steps.find((x) => x.id === args.step)!;
        const st = stepState(s, tr.floor);
        return `Step ${s.id} of scene ${args.scene} has ${args.trials.length} more trial${args.trials.length === 1 ? '' : 's'}; ${st.state === 'locked' ? `locked on ${s.picked!.id} by ${s.picked!.by}` : `${st.state}${st.reasons.length > 0 ? ` (${st.reasons.join('; ')})` : ''}`}; ${staleText(t.stale())}.`;
      },
      'Nothing to change.',
      () => ({ stale: t.stale() }),
    );
  },
});

export const studioSteerPick = defineTool({
  name: 'studio_steer_pick',
  summary: 'Picks a step\'s trial clip by hand instead of the checks\' choice.',
  description:
    'Pick a trial of a step by hand, over the gates: the step is locked on it (by: human), and every step after it starts on another frame now, so it loses its lock. A trial made on other inputs than the step has now is refused. Previews until you repeat it with apply: true and the preview\'s planHash; the preview lists what would go stale.',
  write: true,
  schema: z.object({
    scene: z.string().describe('Scene id'),
    step: z.string().describe('The step\'s id, step-<n>'),
    trial: z.string().describe('The trial\'s id'),
    ...previewArgs,
  }),
  run: (args, run) => {
    const { apply: _a, planHash: _p, expectedDraftVersion: _v, ...opArgs } = args;
    const t = tracked(steerPick, opArgs);
    return runPreviewed(
      run,
      'studio_steer_pick',
      args,
      opArgs,
      t.op,
      () => `Step ${args.step} of scene ${args.scene} is locked on ${args.trial} by hand; ${staleText(t.stale())}.`,
      `Step ${args.step} is already locked on ${args.trial} by hand.`,
      () => ({ stale: t.stale() }),
    );
  },
});

export const studioSteerGet = defineTool({
  name: 'studio_steer_get',
  summary: 'Reads a scene\'s clip made step by step: each step, its trials and whether it is locked.',
  description:
    'Read the steered clips: for each scene that has one (or the one named), the control pack, the settings, the floor, and every step with its places, inputs hash, trials (with their gates and score), pick (by gate or by hand) and state (waiting, ready, open, locked, stale) with why.',
  write: false,
  schema: z.object({ scene: z.string().optional().describe('Only this scene id') }),
  async run(args, run) {
    const spec = await run.open();
    if (args.scene !== undefined) {
      const one = sceneOf(spec, args.scene);
      if (isRefusal(one)) refuseWith(one);
    }
    const scenes = (spec.scenes as SceneWithSteer[])
      .filter((s) => s.steer !== undefined && (args.scene === undefined || s.id === args.scene))
      .map((s) => ({ id: s.id, ...s.steer!, steps: s.steer!.steps.map((x) => ({ ...x, ...stepState(x, s.steer!.floor) })) }));
    const steps = scenes.reduce((a, s) => a + s.steps.length, 0);
    const locked = scenes.reduce((a, s) => a + s.steps.filter((x) => x.state === 'locked').length, 0);
    const byHand = scenes.reduce((a, s) => a + s.steps.filter((x) => x.state === 'locked' && x.picked?.by === 'human').length, 0);
    return {
      success: true,
      message: `${steps} step${steps === 1 ? '' : 's'} (${locked} locked, ${byHand} of them by hand) on ${scenes.length} scene${scenes.length === 1 ? '' : 's'}, draft version ${spec.draft.version}.`,
      draftVersion: spec.draft.version,
      scenes,
    };
  },
});

/** The three tools, in the studio `REGISTRY`. */
export const STEER_TOOLS = [studioSteerStep, studioSteerPick, studioSteerGet] as const;
