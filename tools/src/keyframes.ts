/**
 * The keyframes of a scene (neural/KEYFRAMES.md): the moments approved as pictures first, then video only between two approved ones. Five
 * tools: add a keyframe, add the candidates an image model made for it, approve one (the approval is the picture's sha256), add a segment's
 * run, read. The tools keep the record; the pictures and the clips are made by the `keyframes` command, whose JSON these take.
 *
 * The record's shape is the film's schema (`Scene.keyframes` in `@masia-media-lab/spec`), the same types the keyframes command reads
 * (`neural/src/keyframes.ts` re-exports them). The pure functions that plan the segments and say what went stale (keyframe-state.ts,
 * re-exported here) are a copy of the command's, held to it by a test that runs both on the same track (test/tools.keyframes.test.ts).
 */
import { z } from 'zod';
import {
  CandidateSchema,
  KeyframeControlSchema,
  KeyframeSchema,
  SegmentRunSchema,
  clone,
  commit,
  refuse,
  type Change,
  type FilmSpec,
  type OpResult,
  type Refusal,
  type Scene,
} from '@masia-media-lab/spec';
import { refuseWith, runPreviewed } from './common.ts';
import { defineTool, expectedDraftVersionArg } from './define.ts';
import {
  canRun,
  inTime,
  inputsChanged,
  inputsHashOf,
  planSegments,
  runPassed,
  segmentState,
  staleSegments,
  whyNotRun,
  type CandidateRecord,
  type KeyframeTrackView,
  type KeyframeView,
  type SegmentRunRecord,
  type SegmentView,
} from './keyframe-state.ts';

// The contract's pure functions and the record types live in keyframe-state.ts (no node module, so a browser reads them too).
export * from './keyframe-state.ts';

/** The id rule of a keyframe, a candidate and a run, and the count rule of a time: the schema's. */
const shortId = KeyframeSchema.shape.id;
const count = KeyframeSchema.shape.tMs;

// -- the ops ----------------------------------------------------------------------------------------------------------------------

/** A scene as the ops read it: its track deeply read-only, as the pure functions take it. */
type SceneWithKeyframes = Omit<Scene, 'keyframes'> & { keyframes?: KeyframeTrackView };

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
  summary: 'Adds a fixed picture at a moment of a scene that a generated clip has to pass through.',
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
  summary: 'Adds candidate pictures for a keyframe, each with its shape score.',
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
  summary: 'Approves one candidate picture of a keyframe.',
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
  summary: 'Records a generated clip between two approved keyframes, and picks it when its checks pass.',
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
  summary: 'Reads a scene\'s keyframes, their candidates and the state of each clip between them.',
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

/** The five tools, for the registry. */
export const KEYFRAME_TOOLS = [studioKeyframeAdd, studioKeyframePropose, studioKeyframeApprove, studioSegmentRun, studioKeyframesGet] as const;
