/**
 * The keyframes of a scene (neural/KEYFRAMES.md): the moments approved as pictures first, then video only between two approved ones. Five
 * tools: add a keyframe, add the candidates an image model made for it, approve one (the approval is the picture's sha256), add a segment's
 * run, read. The tools keep the record; the pictures and the clips are made by the `keyframes` command, whose JSON these take.
 *
 * The record's shape is the keyframes contract (`neural/src/keyframes.ts`); the schemas below are its argument-side copy, held to it by a
 * type test, and so are the pure functions that plan the segments and say what went stale (a test runs both on the same track:
 * test/tools.keyframes.test.ts). The scene keeps the track as `keyframes`, beside the fields the schema knows, until the schema has it.
 *
 * Not in the registry yet: `KEYFRAME_TOOLS` is the list to add to it (зводить лід).
 */
import { z } from 'zod';
import { clone, commit, refuse, sha256Hex, type Change, type FilmSpec, type OpResult, type Refusal, type Scene } from '@masia-media-lab/spec';
import { refuseWith, runPreviewed } from './common.ts';
import { defineTool, expectedDraftVersionArg } from './define.ts';
import { FlickerNumbersSchema, ShapeNumbersSchema, type ArtifactRecord } from './neural.ts';

const shortId = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,63}$/, 'a short lower-case id: letters, digits, - and _, up to 64');
const hex64 = z.string().regex(/^[0-9a-f]{64}$/, '64 lower-case hex digits');
const count = z.number().int().min(0);
const unit = z.number().min(-1).max(1);
const share = z.number().min(0).max(1);
const levels = z.number().min(0).max(255);

export const KeyframeControlSchema = z.object({
  pack: hex64.describe('The control pack\'s contentHash'),
  frame: count.describe('The pack frame the keyframe stands on'),
  sha256: hex64.describe('Of that frame\'s own picture'),
});

export const KeyframeShapeSchema = z
  .object({ status: z.enum(['PASS', 'FAIL']), correlation: unit, bar: unit, own: unit.nullable(), reads: z.enum(['depth+masks', 'masks']) })
  .refine((s) => (s.status === 'PASS') === (s.correlation >= s.bar), { message: 'the status says the other thing than the correlation against the bar' });

export const CandidateSchema = z.object({
  id: shortId,
  image: z.string().min(1).describe('A path relative to the keyframes file or an https URL'),
  sha256: hex64,
  model: z.string().min(1),
  seed: count,
  prompt: z.string(),
  gates: z.object({ shape: KeyframeShapeSchema }),
});

export const KeyframeSchema = z.object({
  id: shortId,
  tMs: count,
  control: KeyframeControlSchema,
  candidates: z.array(CandidateSchema),
  approved: shortId.optional(),
  approvedSha256: hex64.optional(),
});

export const SegmentInputsSchema = z.object({
  from: hex64.nullable(),
  to: hex64.nullable(),
  pack: hex64.nullable(),
  frames: z.tuple([count, count]),
  model: z.string(),
  prompt: z.string(),
});

export const SeamNumbersSchema = z.object({ status: z.enum(['PASS', 'FAIL']), meanAbs: levels, bigShare: share, maxAbs: levels });

export const SegmentRunSchema = z.object({
  id: shortId,
  model: z.string().min(1),
  seed: count,
  video: z.string().min(1).describe('Its frames or its mp4, relative to the keyframes file, or an https URL'),
  frames: count.min(2),
  inputs: SegmentInputsSchema,
  inputsHash: hex64,
  gates: z.object({ shape: ShapeNumbersSchema, seam: z.object({ first: SeamNumbersSchema, last: SeamNumbersSchema }), flicker: FlickerNumbersSchema.optional() }),
});

export const SegmentSchema = z.object({
  id: z.string().min(1),
  from: shortId,
  to: shortId,
  inputs: SegmentInputsSchema,
  inputsHash: hex64,
  runs: z.array(SegmentRunSchema),
  pick: shortId.optional(),
});

export const KeyframeTrackSchema = z.object({
  controlPack: shortId,
  model: z.string(),
  prompt: z.string(),
  keyframes: z.array(KeyframeSchema),
  segments: z.array(SegmentSchema),
});

export type KeyframeRecord = z.infer<typeof KeyframeSchema>;
export type CandidateRecord = z.infer<typeof CandidateSchema>;
export type SegmentInputsRecord = z.infer<typeof SegmentInputsSchema>;
export type SegmentRunRecord = z.infer<typeof SegmentRunSchema>;
export type SegmentRecord = z.infer<typeof SegmentSchema>;
export type KeyframeTrackRecord = z.infer<typeof KeyframeTrackSchema>;

/** A record as the pure functions read it: deeply read-only (tuples stay tuples), so the contract's own values go in as they are. */
type Frozen<T> = T extends object ? { readonly [K in keyof T]: Frozen<T[K]> } : T;
export type KeyframeView = Frozen<KeyframeRecord>;
export type SegmentInputsView = Frozen<SegmentInputsRecord>;
export type SegmentRunView = Frozen<SegmentRunRecord>;
export type SegmentView = Frozen<SegmentRecord>;
export type KeyframeTrackView = Frozen<KeyframeTrackRecord>;

// -- the contract's pure functions, the copy the tools run (held to neural/src/keyframes.ts by test/tools.keyframes.test.ts) ----------

export const segmentId = (from: string, to: string): string => `${from}_${to}`;

export const inputsHashOf = (i: SegmentInputsView): string => sha256Hex(JSON.stringify([i.from, i.to, i.pack, i.frames[0], i.frames[1], i.model, i.prompt]));

export function segmentInputs(from: KeyframeView, to: KeyframeView, model: string, prompt: string): SegmentInputsView {
  return {
    from: from.approved !== undefined ? (from.approvedSha256 ?? null) : null,
    to: to.approved !== undefined ? (to.approvedSha256 ?? null) : null,
    pack: from.control.pack === to.control.pack ? from.control.pack : null,
    frames: [from.control.frame, to.control.frame],
    model,
    prompt,
  };
}

export const inTime = (keyframes: readonly KeyframeView[]): KeyframeView[] => [...keyframes].sort((a, b) => a.tMs - b.tMs);

export function planSegments(keyframes: readonly KeyframeView[], settings: { readonly model: string; readonly prompt: string }, kept: readonly SegmentView[] = []): SegmentView[] {
  const sorted = inTime(keyframes);
  const out: SegmentView[] = [];
  for (let k = 0; k + 1 < sorted.length; k += 1) {
    const from = sorted[k]!;
    const to = sorted[k + 1]!;
    const id = segmentId(from.id, to.id);
    const had = kept.find((s) => s.id === id);
    const inputs = segmentInputs(from, to, had?.inputs.model ?? settings.model, had?.inputs.prompt ?? settings.prompt);
    out.push({ id, from: from.id, to: to.id, inputs, inputsHash: inputsHashOf(inputs), runs: had?.runs ?? [], ...(had?.pick !== undefined ? { pick: had.pick } : {}) });
  }
  return out;
}

export function whyNotRun(segment: SegmentView): string[] {
  const out: string[] = [];
  if (segment.inputs.from === null) out.push(`${segment.from} is not approved`);
  if (segment.inputs.to === null) out.push(`${segment.to} is not approved`);
  if (segment.inputs.pack === null) out.push(`${segment.from} and ${segment.to} are frames of two different packs`);
  if (!(segment.inputs.frames[1] > segment.inputs.frames[0])) out.push(`${segment.to} is not after ${segment.from} in the pack (frames ${segment.inputs.frames[0]} and ${segment.inputs.frames[1]})`);
  return out;
}

export const canRun = (segment: SegmentView): boolean => whyNotRun(segment).length === 0;

const short = (h: string | null): string => (h === null ? 'none' : h.slice(0, 8));

export function inputsChanged(was: SegmentInputsView, now: SegmentInputsView, ends: { readonly from: string; readonly to: string }): string[] {
  const out: string[] = [];
  if (was.from !== now.from) out.push(`${ends.from}: the approved image changed (${short(was.from)} -> ${short(now.from)})`);
  if (was.to !== now.to) out.push(`${ends.to}: the approved image changed (${short(was.to)} -> ${short(now.to)})`);
  if (was.pack !== now.pack) out.push(`the pack changed (${short(was.pack)} -> ${short(now.pack)})`);
  if (was.frames[0] !== now.frames[0] || was.frames[1] !== now.frames[1]) out.push(`the frames moved (${was.frames[0]}-${was.frames[1]} -> ${now.frames[0]}-${now.frames[1]})`);
  if (was.model !== now.model) out.push(`the model changed (${was.model || 'none'} -> ${now.model || 'none'})`);
  if (was.prompt !== now.prompt) out.push('the prompt changed');
  return out;
}

export const runStale = (segment: SegmentView, run: SegmentRunView): string[] => (run.inputsHash === segment.inputsHash ? [] : inputsChanged(run.inputs, segment.inputs, segment));

export function staleSegments(before: readonly SegmentView[], after: readonly SegmentView[]): { readonly id: string; readonly reasons: readonly string[] }[] {
  const out: { id: string; reasons: string[] }[] = [];
  for (const s of after) {
    const was = before.find((b) => b.id === s.id);
    if (!was) out.push({ id: s.id, reasons: ['a new segment'] });
    else if (was.inputsHash !== s.inputsHash) out.push({ id: s.id, reasons: inputsChanged(was.inputs, s.inputs, s) });
  }
  return out;
}

export const runPassed = (run: SegmentRunView): boolean =>
  run.gates.shape.status === 'PASS' && run.gates.seam.first.status === 'PASS' && run.gates.seam.last.status === 'PASS' && run.gates.flicker?.status !== 'FAIL';

export type SegmentStateName = 'waiting' | 'ready' | 'unpicked' | 'current' | 'failed' | 'stale';

export function segmentState(segment: SegmentView): { readonly state: SegmentStateName; readonly reasons: readonly string[] } {
  const why = whyNotRun(segment);
  if (why.length > 0) return { state: 'waiting', reasons: why };
  if (segment.runs.length === 0) return { state: 'ready', reasons: [] };
  const pick = segment.runs.find((r) => r.id === segment.pick);
  if (!pick) return { state: 'unpicked', reasons: [`${segment.runs.length} run${segment.runs.length === 1 ? '' : 's'}, none picked`] };
  const stale = runStale(segment, pick);
  if (stale.length > 0) return { state: 'stale', reasons: stale };
  return runPassed(pick) ? { state: 'current', reasons: [] } : { state: 'failed', reasons: [`${pick.id} failed a check`] };
}

// -- the ops ----------------------------------------------------------------------------------------------------------------------

/** A scene with the fields the film's schema does not have yet. */
type SceneWithKeyframes = Scene & { artifacts?: ArtifactRecord[]; keyframes?: KeyframeTrackView };

const isRefusal = (v: unknown): v is Refusal => typeof v === 'object' && v !== null && (v as { ok?: unknown }).ok === false;
const ids = (xs: readonly { id: string }[] | undefined): string[] => (xs ?? []).map((x) => x.id);

const sceneOf = (spec: FilmSpec, id: string): SceneWithKeyframes | Refusal =>
  (spec.scenes.find((s) => s.id === id) as SceneWithKeyframes | undefined) ??
  refuse('SCENE_UNKNOWN', `There is no scene "${id}". Scenes: ${spec.scenes.map((s) => s.id).join(', ') || '(none)'}.`, { id });

const trackOf = (scene: SceneWithKeyframes): KeyframeTrackView | Refusal =>
  scene.keyframes ?? refuse('BAD_ARGS', `Scene ${scene.id} has no keyframes: add one with studio_keyframe_add.`, { sceneId: scene.id });

const keyframeOf = (scene: SceneWithKeyframes, track: KeyframeTrackView, id: string): KeyframeView | Refusal =>
  track.keyframes.find((k) => k.id === id) ??
  refuse('BAD_ARGS', `Scene ${scene.id} has no keyframe "${id}". Keyframes: ${ids(track.keyframes).join(', ') || '(none)'}.`, { sceneId: scene.id, keyframe: id });

/** What an op gives back: its result, and the segments it made stale (a new segment counts as one, with the reason 'a new segment'). */
export interface Retracked {
  readonly result: OpResult;
  readonly stale: ReturnType<typeof staleSegments>;
}
const no = (r: Refusal): Retracked => ({ result: r, stale: [] });

/** The track with its keyframes (and maybe some segments) replaced and its segments planned again; the scene's change; what went stale. */
function retrack(spec: FilmSpec, scene: SceneWithKeyframes, track: KeyframeTrackView, keyframes: readonly KeyframeView[], segments: readonly SegmentView[] = track.segments, field = 'keyframes'): Retracked {
  const nextSegments = planSegments(keyframes, track, segments);
  const nextTrack: KeyframeTrackView = { ...track, keyframes: inTime(keyframes), segments: nextSegments };
  const next = clone(spec);
  (next.scenes.find((s) => s.id === scene.id) as SceneWithKeyframes).keyframes = nextTrack;
  const change: Change = { kind: 'scene.set', sceneId: scene.id, field, from: summary(scene.keyframes), to: summary(nextTrack) };
  return { result: commit(spec, next, [change]), stale: staleSegments(track.segments, nextSegments) };
}

/** A track in a line a change can carry: each keyframe with what is approved, each segment with its state. */
function summary(track: KeyframeTrackView | undefined): string[] {
  if (!track) return [];
  return [
    ...track.keyframes.map((k) => `${k.id}@${k.tMs}ms: ${k.candidates.length} candidates${k.approved ? `, approved ${k.approved}` : ''}`),
    ...track.segments.map((s) => `${s.id}: ${s.runs.length} runs, ${segmentState(s).state}`),
  ];
}

export interface KeyframeAddArgs {
  scene: string;
  keyframe: { id?: string | undefined; tMs: number; control: z.infer<typeof KeyframeControlSchema> };
  controlPack?: string | undefined;
  model?: string | undefined;
  prompt?: string | undefined;
}

/** A keyframe on a scene, standing on a frame of its control pack (the first one starts the track: name the control pack's artifact). */
export function keyframeAdd(spec: FilmSpec, a: KeyframeAddArgs): Retracked {
  const scene = sceneOf(spec, a.scene);
  if (isRefusal(scene)) return no(scene);
  const had = scene.keyframes;
  if (!had && a.controlPack === undefined) return no(refuse('BAD_ARGS', `Scene ${scene.id} has no keyframes yet: name the control pack (controlPack, the id of one of its artifacts) to start them.`, { sceneId: scene.id }));
  const packId = a.controlPack ?? had!.controlPack;
  if (had && packId !== had.controlPack) return no(refuse('BAD_ARGS', `The keyframes of scene ${scene.id} stand on the control pack ${had.controlPack}, not ${packId}.`, { sceneId: scene.id, controlPack: packId }));
  const artifact = scene.artifacts?.find((x) => x.id === packId);
  if (!artifact) return no(refuse('BAD_ARGS', `Scene ${scene.id} has no artifact "${packId}": add the control pack first (studio_neural_attach adds it). Artifacts: ${ids(scene.artifacts).join(', ') || '(none)'}.`, { sceneId: scene.id, controlPack: packId }));
  if (artifact.sha256 !== undefined && artifact.sha256 !== a.keyframe.control.pack) {
    return no(refuse('BAD_ARGS', `The keyframe stands on the pack ${a.keyframe.control.pack.slice(0, 12)}, but the artifact ${packId} is the pack ${artifact.sha256.slice(0, 12)}.`, { sceneId: scene.id, controlPack: packId }));
  }
  if (a.keyframe.tMs > scene.durMs) return no(refuse('BAD_ARGS', `Scene ${scene.id} is ${scene.durMs} ms long: a keyframe at ${a.keyframe.tMs} ms is past its end.`, { sceneId: scene.id, tMs: a.keyframe.tMs }));
  const track: KeyframeTrackView = had ?? { controlPack: packId, model: a.model ?? '', prompt: a.prompt ?? '', keyframes: [], segments: [] };
  const id = a.keyframe.id ?? `kf-${a.keyframe.tMs}`;
  if (track.keyframes.some((k) => k.id === id)) return no(refuse('ID_TAKEN', `Scene ${scene.id} already has a keyframe "${id}".`, { sceneId: scene.id, id }));
  const at = track.keyframes.find((k) => k.tMs === a.keyframe.tMs);
  if (at) return no(refuse('ID_TAKEN', `Scene ${scene.id} already has a keyframe at ${a.keyframe.tMs} ms (${at.id}).`, { sceneId: scene.id, id: at.id }));
  const settings = { ...track, ...(a.model !== undefined ? { model: a.model } : {}), ...(a.prompt !== undefined ? { prompt: a.prompt } : {}) };
  return retrack(spec, scene, settings, [...track.keyframes, { id, tMs: a.keyframe.tMs, control: a.keyframe.control, candidates: [] }]);
}

export interface KeyframeProposeArgs {
  scene: string;
  keyframe: string;
  candidates: CandidateRecord[];
  reopen?: boolean | undefined;
}

/** Candidates an image model made for a keyframe (what `keyframes propose --json` prints). An approved keyframe takes more only when reopened. */
export function keyframePropose(spec: FilmSpec, a: KeyframeProposeArgs): Retracked {
  const scene = sceneOf(spec, a.scene);
  if (isRefusal(scene)) return no(scene);
  const track = trackOf(scene);
  if (isRefusal(track)) return no(track);
  const kf = keyframeOf(scene, track, a.keyframe);
  if (isRefusal(kf)) return no(kf);
  if (kf.approved !== undefined && a.reopen !== true) {
    return no(refuse('BAD_ARGS', `Keyframe ${kf.id} is approved (${kf.approved}): an approved picture is not made again. Reopen it (reopen: true) to add candidates and approve another.`, { sceneId: scene.id, keyframe: kf.id }));
  }
  const taken = new Set(ids(kf.candidates));
  for (const c of a.candidates) {
    if (taken.has(c.id)) return no(refuse('ID_TAKEN', `Keyframe ${kf.id} already has a candidate "${c.id}".`, { sceneId: scene.id, keyframe: kf.id, id: c.id }));
    taken.add(c.id);
  }
  const { approved: _a, approvedSha256: _h, ...open } = kf;
  const next: KeyframeView = { ...(a.reopen === true ? open : kf), candidates: [...kf.candidates, ...a.candidates] };
  return retrack(spec, scene, track, track.keyframes.map((k) => (k.id === kf.id ? next : k)));
}

export interface KeyframeApproveArgs {
  scene: string;
  keyframe: string;
  candidate: string;
  acceptFailed?: boolean | undefined;
}

/** Approves a candidate: the keyframe's approval is its id and its picture's sha256; the segments that touch the keyframe go stale. */
export function keyframeApprove(spec: FilmSpec, a: KeyframeApproveArgs): Retracked {
  const scene = sceneOf(spec, a.scene);
  if (isRefusal(scene)) return no(scene);
  const track = trackOf(scene);
  if (isRefusal(track)) return no(track);
  const kf = keyframeOf(scene, track, a.keyframe);
  if (isRefusal(kf)) return no(kf);
  const c = kf.candidates.find((x) => x.id === a.candidate);
  if (!c) return no(refuse('BAD_ARGS', `Keyframe ${kf.id} has no candidate "${a.candidate}". Candidates: ${ids(kf.candidates).join(', ') || '(none)'}.`, { sceneId: scene.id, keyframe: kf.id, candidate: a.candidate }));
  if (c.gates.shape.status === 'FAIL' && a.acceptFailed !== true) {
    return no(refuse('BAD_ARGS', `Candidate ${c.id} failed the shape gate (${c.gates.shape.correlation} under its bar of ${c.gates.shape.bar}): approve it only with acceptFailed: true.`, { sceneId: scene.id, keyframe: kf.id, candidate: c.id }));
  }
  return retrack(spec, scene, track, track.keyframes.map((k) => (k.id === kf.id ? { ...k, approved: c.id, approvedSha256: c.sha256 } : k)));
}

export interface SegmentRunArgs {
  scene: string;
  segment: string;
  run: SegmentRunRecord;
  pick?: boolean | undefined;
  acceptFailed?: boolean | undefined;
}

/**
 * A segment's run (what `keyframes run --json` prints), made on the segment's approved ends: one made on other ends is refused; one made
 * with another model or prompt makes them the segment's (and its earlier runs stale). It is picked when it passed, unless pick: false; a
 * run that failed a check is picked only with pick: true and acceptFailed: true.
 */
export function segmentRunAdd(spec: FilmSpec, a: SegmentRunArgs): Retracked {
  const scene = sceneOf(spec, a.scene);
  if (isRefusal(scene)) return no(scene);
  const track = trackOf(scene);
  if (isRefusal(track)) return no(track);
  const seg = track.segments.find((s) => s.id === a.segment);
  if (!seg) return no(refuse('BAD_ARGS', `Scene ${scene.id} has no segment "${a.segment}". Segments: ${ids(track.segments).join(', ') || '(none)'}.`, { sceneId: scene.id, segment: a.segment }));
  if (!canRun(seg)) return no(refuse('BAD_ARGS', `Segment ${seg.id} cannot run: ${whyNotRun(seg).join('; ')}.`, { sceneId: scene.id, segment: seg.id }));
  if (a.run.inputsHash !== inputsHashOf(a.run.inputs)) return no(refuse('BAD_ARGS', `Run ${a.run.id}: its inputsHash is not the hash of its inputs.`, { sceneId: scene.id, run: a.run.id }));
  const ends = inputsChanged(a.run.inputs, { ...seg.inputs, model: a.run.inputs.model, prompt: a.run.inputs.prompt }, seg);
  if (ends.length > 0) return no(refuse('BAD_ARGS', `Run ${a.run.id} was made on other inputs than segment ${seg.id} has now (${ends.join('; ')}): it is stale; run it again on the approved ends.`, { sceneId: scene.id, segment: seg.id, run: a.run.id, stale: ends }));
  if (seg.runs.some((r) => r.id === a.run.id)) return no(refuse('ID_TAKEN', `Segment ${seg.id} already has a run "${a.run.id}".`, { sceneId: scene.id, segment: seg.id, id: a.run.id }));
  const passed = runPassed(a.run);
  if (a.pick === true && !passed && a.acceptFailed !== true) return no(refuse('BAD_ARGS', `Run ${a.run.id} failed a check: pick it only with acceptFailed: true.`, { sceneId: scene.id, run: a.run.id }));
  const picked = a.pick === true || (a.pick === undefined && passed);
  const moved: SegmentView = { ...seg, inputs: a.run.inputs };
  const withRun: SegmentView = { ...moved, runs: [...seg.runs, a.run], ...(picked ? { pick: a.run.id } : {}) };
  return retrack(spec, scene, track, track.keyframes, track.segments.map((s) => (s.id === seg.id ? withRun : s)), `keyframes.${seg.id}`);
}

// -- the tools ---------------------------------------------------------------------------------------------------------------------

const previewArgs = {
  apply: z.boolean().optional().describe('Write the change. Without it the call is a preview'),
  planHash: z.string().optional().describe('The planHash the preview returned; needed with apply: true'),
  expectedDraftVersion: expectedDraftVersionArg,
};

/** An op run by the preview gate, keeping what its last run made stale for the answer. */
function tracked<A>(op: (spec: FilmSpec, a: A) => Retracked, a: A): { readonly op: (spec: FilmSpec) => OpResult; readonly stale: () => ReturnType<typeof staleSegments> } {
  let stale: ReturnType<typeof staleSegments> = [];
  return {
    op: (spec) => {
      const r = op(spec, a);
      stale = r.stale;
      return r.result;
    },
    stale: () => stale,
  };
}

const trackIn = (spec: FilmSpec, sceneId: string): KeyframeTrackView | undefined => (spec.scenes.find((s) => s.id === sceneId) as SceneWithKeyframes | undefined)?.keyframes;
const staleText = (stale: ReturnType<typeof staleSegments>): string =>
  stale.length === 0 ? 'no segment went stale' : `stale now: ${stale.map((s) => `${s.id} (${s.reasons.join('; ')})`).join(', ')}`;

export const studioKeyframeAdd = defineTool({
  name: 'studio_keyframe_add',
  description:
    'Add a keyframe to a scene: its time (tMs) and the control pack frame it stands on (control: pack = contentHash, frame, sha256 of the frame\'s picture). The first keyframe starts the track: name the control pack\'s artifact (controlPack), and the model and prompt new segments start with. The segments between neighbours are planned again. Previews until you repeat it with apply: true and the preview\'s planHash.',
  write: true,
  schema: z.object({
    scene: z.string().describe('Scene id'),
    keyframe: z.object({ id: shortId.optional().describe('Default kf-<tMs>'), tMs: count, control: KeyframeControlSchema }),
    controlPack: shortId.optional().describe('The id of the scene\'s artifact that is the control pack'),
    model: z.string().optional(),
    prompt: z.string().optional(),
    ...previewArgs,
  }),
  run: (args, run) => {
    const { apply: _a, planHash: _p, expectedDraftVersion: _v, ...opArgs } = args;
    return runPreviewed(
      run,
      'studio_keyframe_add',
      args,
      opArgs,
      (spec) => keyframeAdd(spec, opArgs).result,
      (_c, after) => {
        const t = trackIn(after, args.scene)!;
        return `Scene ${args.scene} has ${t.keyframes.length} keyframe${t.keyframes.length === 1 ? '' : 's'} (${ids(t.keyframes).join(', ')}) and ${t.segments.length} segment${t.segments.length === 1 ? '' : 's'}.`;
      },
      'Nothing to change.',
    );
  },
});

export const studioKeyframePropose = defineTool({
  name: 'studio_keyframe_propose',
  description:
    'Add candidates for a keyframe: the pictures an image model made of its pack frame, each with its sha256 and the shape gate\'s numbers, as `keyframes propose --json` prints them. An approved keyframe takes more only with reopen: true, which drops its approval and makes the segments that touch it stale. Previews until you repeat it with apply: true and the preview\'s planHash.',
  write: true,
  schema: z.object({
    scene: z.string().describe('Scene id'),
    keyframe: z.string().describe('The keyframe\'s id'),
    candidates: z.array(CandidateSchema).min(1),
    reopen: z.boolean().optional().describe('Drop the approval to add candidates to an approved keyframe'),
    ...previewArgs,
  }),
  run: (args, run) => {
    const { apply: _a, planHash: _p, expectedDraftVersion: _v, ...opArgs } = args;
    const t = tracked(keyframePropose, opArgs);
    return runPreviewed(
      run,
      'studio_keyframe_propose',
      args,
      opArgs,
      t.op,
      () => `Keyframe ${args.keyframe} of scene ${args.scene} has ${args.candidates.length} more candidate${args.candidates.length === 1 ? '' : 's'} (${args.candidates.map((c) => `${c.id}: shape ${c.gates.shape.status}`).join(', ')}); ${staleText(t.stale())}.`,
      'Nothing to change.',
      () => ({ stale: t.stale() }),
    );
  },
});

export const studioKeyframeApprove = defineTool({
  name: 'studio_keyframe_approve',
  description:
    'Approve one candidate of a keyframe: the approval is its id and its picture\'s sha256, and the two segments that touch the keyframe go stale (no other). A candidate that failed the shape gate only with acceptFailed: true. Previews until you repeat it with apply: true and the preview\'s planHash; the preview lists what would go stale.',
  write: true,
  schema: z.object({
    scene: z.string().describe('Scene id'),
    keyframe: z.string().describe('The keyframe\'s id'),
    candidate: z.string().describe('The candidate\'s id'),
    acceptFailed: z.boolean().optional().describe('Approve a candidate that failed the shape gate'),
    ...previewArgs,
  }),
  run: (args, run) => {
    const { apply: _a, planHash: _p, expectedDraftVersion: _v, ...opArgs } = args;
    const t = tracked(keyframeApprove, opArgs);
    return runPreviewed(
      run,
      'studio_keyframe_approve',
      args,
      opArgs,
      t.op,
      () => `Keyframe ${args.keyframe} of scene ${args.scene} is approved as ${args.candidate}; ${staleText(t.stale())}.`,
      `Keyframe ${args.keyframe} is already approved as ${args.candidate}.`,
      () => ({ stale: t.stale() }),
    );
  },
});

export const studioSegmentRun = defineTool({
  name: 'studio_segment_run',
  description:
    'Add a segment\'s run (as `keyframes run --json` prints it): refused unless both ends are approved and the run was made on those approved pictures (its inputs); a run with another model or prompt makes them the segment\'s and its earlier runs stale. It is picked when its checks passed (shape, both seams, flicker), unless pick: false. Previews until you repeat it with apply: true and the preview\'s planHash.',
  write: true,
  schema: z.object({
    scene: z.string().describe('Scene id'),
    segment: z.string().describe('The segment\'s id, <from>_<to>'),
    run: SegmentRunSchema,
    pick: z.boolean().optional().describe('Pick it (default: when it passed)'),
    acceptFailed: z.boolean().optional().describe('With pick: true, pick a run that failed a check'),
    ...previewArgs,
  }),
  run: (args, run) => {
    const { apply: _a, planHash: _p, expectedDraftVersion: _v, ...opArgs } = args;
    const t = tracked(segmentRunAdd, opArgs);
    return runPreviewed(
      run,
      'studio_segment_run',
      args,
      opArgs,
      t.op,
      (_c, after) => {
        const s = trackIn(after, args.scene)!.segments.find((x) => x.id === args.segment)!;
        const st = segmentState(s);
        return `Segment ${s.id} of scene ${args.scene} has the run ${args.run.id} (${args.run.model}, seed ${args.run.seed}, ${runPassed(args.run) ? 'passed' : 'failed a check'})${s.pick === args.run.id ? ', picked' : ''}; the segment is ${st.state}${st.reasons.length > 0 ? ` (${st.reasons.join('; ')})` : ''}.`;
      },
      'Nothing to change.',
      () => ({ stale: t.stale() }),
    );
  },
});

export const studioKeyframesGet = defineTool({
  name: 'studio_keyframes_get',
  description:
    'Read the keyframes: for each scene that has them (or the one named), the control pack, every keyframe with its time, pack frame, candidates and approval, and every segment with its inputs hash, runs, pick and state (waiting, ready, unpicked, current, failed, stale) with why.',
  write: false,
  schema: z.object({ scene: z.string().optional().describe('Only this scene id') }),
  async run(args, run) {
    const spec = await run.open();
    if (args.scene !== undefined) {
      const one = sceneOf(spec, args.scene);
      if (isRefusal(one)) refuseWith(one);
    }
    const scenes = (spec.scenes as SceneWithKeyframes[])
      .filter((s) => s.keyframes !== undefined && (args.scene === undefined || s.id === args.scene))
      .map((s) => ({ id: s.id, ...s.keyframes!, segments: s.keyframes!.segments.map((g) => ({ ...g, ...segmentState(g) })) }));
    const n = (xs: readonly unknown[]): number => xs.length;
    const kfs = scenes.reduce((a, s) => a + n(s.keyframes), 0);
    const approved = scenes.reduce((a, s) => a + s.keyframes.filter((k) => k.approved !== undefined).length, 0);
    const current = scenes.reduce((a, s) => a + s.segments.filter((g) => g.state === 'current').length, 0);
    const segs = scenes.reduce((a, s) => a + n(s.segments), 0);
    return {
      success: true,
      message: `${kfs} keyframe${kfs === 1 ? '' : 's'} (${approved} approved) and ${segs} segment${segs === 1 ? '' : 's'} (${current} current) on ${scenes.length} scene${scenes.length === 1 ? '' : 's'}, draft version ${spec.draft.version}.`,
      draftVersion: spec.draft.version,
      scenes,
    };
  },
});

/** The five tools, for the registry (зводить лід). */
export const KEYFRAME_TOOLS = [studioKeyframeAdd, studioKeyframePropose, studioKeyframeApprove, studioSegmentRun, studioKeyframesGet] as const;
