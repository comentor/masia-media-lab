/**
 * The neural pass of a scene (neural/README.md): the control pack a model was given, the runs it made with the numbers of the checks,
 * and the run the scene shows. Four tools: attach a pass, add a run's record, pick a run (it becomes a video layer of the scene), read.
 *
 * The record's shape is the neural chapter's contract (`neural/src/contract.ts`); the schemas below are its argument-side copy, held to
 * it by a type test (test/tools.neural.test.ts) until the contract moves into the film's schema. Until then the scene keeps the two
 * fields (`artifacts`, `neural`) beside the ones the schema knows, and the stores keep them as they are.
 *
 * Not in the registry yet: `NEURAL_TOOLS` is the list to add to it.
 */
import { z } from 'zod';
import { clone, commit, layerAdd, layerSet, refuse, type Change, type FilmSpec, type OpResult, type Refusal, type Scene } from '@masia-media-lab/spec';
import { refuseWith, runPreviewed, seconds } from './common.ts';
import { defineTool, expectedDraftVersionArg } from './define.ts';

const shortId = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,63}$/, 'a short lower-case id: letters, digits, - and _, up to 64');
const count = z.number().int().min(0);
const unit = z.number().min(-1).max(1);
const share = z.number().min(0).max(1);

export const ARTIFACT_KINDS = ['model', 'texture', 'sprite-pack', 'image', 'video', 'audio', 'data', 'engine'] as const;

export const ArtifactSchema = z.object({
  id: shortId,
  kind: z.enum(ARTIFACT_KINDS),
  title: z.string().min(1),
  src: z.string().min(1).describe('A path relative to the film file or an https URL'),
  sha256: z.string().regex(/^[0-9a-f]{64}$/).optional().describe('Of the file; of a control pack, its manifest\'s contentHash'),
  bytes: count.optional(),
  note: z.string().optional(),
});

export const ShapeNumbersSchema = z.object({
  status: z.enum(['PASS', 'FAIL']),
  frames: count.min(1),
  bar: unit,
  ownMargin: share.nullable(),
  failedFrames: count,
  failedFramesRelative: count.nullable(),
  worstCorrelation: unit,
  worstFrame: count,
  medianCorrelation: unit,
  reads: z.enum(['depth+masks', 'masks']),
});

export const SkyNumbersSchema = z.object({ framesRead: count, medianShare: share.nullable(), worstShare: share.nullable(), worstFrame: count.nullable(), framesOver: count });

export const FlickerNumbersSchema = z.object({ status: z.enum(['PASS', 'FAIL', 'SKIP']), windows: count, flickeringWindows: count, strongestLevels: z.number().min(0), pops: count });

export const NeuralRunSchema = z
  .object({
    id: shortId,
    model: z.string().min(1),
    seed: count,
    video: z.string().min(1).describe('The run\'s video as the film reaches it: a path relative to the film file or an https URL'),
    gates: z.object({ shape: ShapeNumbersSchema, sky: SkyNumbersSchema.optional(), flicker: FlickerNumbersSchema.optional() }),
  })
  .superRefine((run, ctx) => {
    const s = run.gates.shape;
    const issue = (message: string): void => ctx.addIssue({ code: 'custom', path: ['gates', 'shape'], message });
    if (s.failedFrames > s.frames || (s.failedFramesRelative ?? 0) > s.frames) issue('more frames under the bar than frames read');
    if ((s.ownMargin === null) !== (s.failedFramesRelative === null)) issue('ownMargin and failedFramesRelative are both set or both null');
    const failing = s.failedFramesRelative ?? s.failedFrames;
    if ((s.status === 'PASS') !== (failing === 0)) issue(`the status says ${s.status} but ${failing} frames are under their bar`);
  });

export const NeuralPassSchema = z.object({
  id: shortId,
  adapter: z.string().min(1),
  controlPack: shortId.describe('The id of the scene\'s artifact that is the control pack'),
  runs: z.array(NeuralRunSchema),
  pick: shortId.optional(),
});

export type ArtifactRecord = z.infer<typeof ArtifactSchema>;
export type NeuralRunRecord = z.infer<typeof NeuralRunSchema>;
export type NeuralPassRecord = z.infer<typeof NeuralPassSchema>;

/** A scene with the two fields the film's schema does not have yet. */
type SceneWithNeural = Scene & { artifacts?: ArtifactRecord[]; neural?: NeuralPassRecord[] };

const sceneOf = (spec: FilmSpec, id: string): SceneWithNeural | Refusal =>
  (spec.scenes.find((s) => s.id === id) as SceneWithNeural | undefined) ??
  refuse('SCENE_UNKNOWN', `There is no scene "${id}". Scenes: ${spec.scenes.map((s) => s.id).join(', ') || '(none)'}.`, { id });

const isRefusal = (v: unknown): v is Refusal => typeof v === 'object' && v !== null && (v as { ok?: unknown }).ok === false;

const passOf = (scene: SceneWithNeural, id: string): NeuralPassRecord | Refusal =>
  scene.neural?.find((p) => p.id === id) ??
  refuse('BAD_ARGS', `Scene ${scene.id} has no neural pass "${id}". Passes: ${(scene.neural ?? []).map((p) => p.id).join(', ') || '(none)'}.`, { sceneId: scene.id, pass: id });

const ids = (xs: readonly { id: string }[] | undefined): string[] => (xs ?? []).map((x) => x.id);
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/** The scene of a clone of `spec`, to edit in place. */
function editable(spec: FilmSpec, sceneId: string): { next: FilmSpec; scene: SceneWithNeural } {
  const next = clone(spec);
  return { next, scene: next.scenes.find((s) => s.id === sceneId) as SceneWithNeural };
}

// -- the ops ----------------------------------------------------------------------------------------------------------------------

export interface AttachArgs {
  scene: string;
  pass: string;
  adapter: string;
  controlPack: string | ArtifactRecord;
}

/** A new pass on a scene, over a control pack that is one of its artifacts (given by id, or given whole and added). */
export function neuralAttach(spec: FilmSpec, a: AttachArgs): OpResult {
  const scene = sceneOf(spec, a.scene);
  if (isRefusal(scene)) return scene;
  if (scene.neural?.some((p) => p.id === a.pass)) return refuse('ID_TAKEN', `Scene ${scene.id} already has a neural pass "${a.pass}".`, { sceneId: scene.id, id: a.pass });
  const pack = a.controlPack;
  const known = scene.artifacts?.find((x) => x.id === (typeof pack === 'string' ? pack : pack.id));
  if (typeof pack === 'string' && !known) {
    return refuse('BAD_ARGS', `Scene ${scene.id} has no artifact "${pack}": give the control pack whole to add it. Artifacts: ${ids(scene.artifacts).join(', ') || '(none)'}.`, { sceneId: scene.id, controlPack: pack });
  }
  if (typeof pack !== 'string' && known && !same(known, pack)) {
    return refuse('ID_TAKEN', `Scene ${scene.id} already has a different artifact "${pack.id}": give its id alone to use it, or another id.`, { sceneId: scene.id, id: pack.id });
  }
  const { next, scene: s } = editable(spec, scene.id);
  const changes: Change[] = [];
  if (typeof pack !== 'string' && !known) {
    s.artifacts = [...(s.artifacts ?? []), pack];
    changes.push({ kind: 'scene.set', sceneId: s.id, field: 'artifacts', from: ids(scene.artifacts), to: ids(s.artifacts) });
  }
  const controlPack = typeof pack === 'string' ? pack : pack.id;
  s.neural = [...(s.neural ?? []), { id: a.pass, adapter: a.adapter, controlPack, runs: [] }];
  changes.push({ kind: 'scene.set', sceneId: s.id, field: 'neural', from: ids(scene.neural), to: ids(s.neural) });
  return commit(spec, next, changes);
}

export interface RunAddArgs {
  scene: string;
  pass: string;
  run: NeuralRunRecord;
}

/** One run's record (what `pnpm --filter @masia-media-lab/neural pass -- --json` prints) added to a pass. */
export function neuralRunAdd(spec: FilmSpec, a: RunAddArgs): OpResult {
  const scene = sceneOf(spec, a.scene);
  if (isRefusal(scene)) return scene;
  const pass = passOf(scene, a.pass);
  if (isRefusal(pass)) return pass;
  if (pass.runs.some((r) => r.id === a.run.id)) return refuse('ID_TAKEN', `Pass ${pass.id} of scene ${scene.id} already has a run "${a.run.id}".`, { sceneId: scene.id, pass: pass.id, id: a.run.id });
  const { next, scene: s } = editable(spec, scene.id);
  const p = s.neural!.find((x) => x.id === pass.id)!;
  p.runs = [...p.runs, a.run];
  return commit(spec, next, [{ kind: 'scene.set', sceneId: s.id, field: `neural.${pass.id}.runs`, from: ids(pass.runs), to: ids(p.runs) }]);
}

export interface PickArgs {
  scene: string;
  pass: string;
  run: string;
  layerId?: string | undefined;
  startMs?: number | undefined;
  endMs?: number | undefined;
  z?: number | undefined;
  opacity?: number | undefined;
  fit?: 'cover' | 'contain' | undefined;
  acceptFailed?: boolean | undefined;
}

export const pickLayerId = (pass: string): string => `neural-${pass}`;

/**
 * The run a scene shows: the pass's `pick`, and a video layer (`neural-<pass>` unless named) whose src is the run's video, added over
 * the whole scene or, when the layer is there, pointed at the new video. A run that failed the shape gate is refused unless accepted.
 */
export function neuralPick(spec: FilmSpec, a: PickArgs): OpResult {
  const scene = sceneOf(spec, a.scene);
  if (isRefusal(scene)) return scene;
  const pass = passOf(scene, a.pass);
  if (isRefusal(pass)) return pass;
  const run = pass.runs.find((r) => r.id === a.run);
  if (!run) return refuse('BAD_ARGS', `Pass ${pass.id} of scene ${scene.id} has no run "${a.run}". Runs: ${ids(pass.runs).join(', ') || '(none)'}.`, { sceneId: scene.id, pass: pass.id, run: a.run });
  const shape = run.gates.shape;
  if (shape.status === 'FAIL' && a.acceptFailed !== true) {
    const under = shape.failedFramesRelative ?? shape.failedFrames;
    return refuse('BAD_ARGS', `Run ${run.id} failed the shape gate (${under} of ${shape.frames} frames under their bar): the scene shows it only with acceptFailed: true.`, { sceneId: scene.id, run: run.id, failedFrames: under });
  }
  const layerId = a.layerId ?? pickLayerId(pass.id);
  const layer = scene.layers.find((l) => l.id === layerId);
  const opts = { expectedDraftVersion: spec.draft.version };
  const window = { ...(a.startMs !== undefined ? { startMs: a.startMs } : {}), ...(a.endMs !== undefined ? { endMs: a.endMs } : {}) };
  const look = { ...(a.z !== undefined ? { z: a.z } : {}), ...(a.opacity !== undefined ? { opacity: a.opacity } : {}), ...(a.fit !== undefined ? { fit: a.fit } : {}) };
  let placed: OpResult;
  if (layer) {
    if (layer.kind !== 'video') return refuse('NOT_VIDEO', `Layer ${layerId} of scene ${scene.id} is a ${layer.kind} layer: name another layer for the run.`, { sceneId: scene.id, layerId });
    placed = layerSet(spec, { sceneId: scene.id, layerId, patch: { src: run.video, ...window, ...look } }, opts);
  } else {
    placed = layerAdd(spec, { sceneId: scene.id, layer: { id: layerId, kind: 'video', src: run.video, startMs: 0, endMs: scene.durMs, ...window, ...look } }, opts);
  }
  if (!placed.ok) return placed;
  const { next, scene: s } = editable(placed.spec, scene.id);
  const changes: Change[] = [...placed.changes];
  if (pass.pick !== run.id) {
    s.neural!.find((x) => x.id === pass.id)!.pick = run.id;
    changes.push({ kind: 'scene.set', sceneId: s.id, field: `neural.${pass.id}.pick`, from: pass.pick, to: run.id });
  }
  return commit(spec, next, changes);
}

// -- the tools ---------------------------------------------------------------------------------------------------------------------

const previewArgs = {
  apply: z.boolean().optional().describe('Write the change. Without it the call is a preview'),
  planHash: z.string().optional().describe('The planHash the preview returned; needed with apply: true'),
  expectedDraftVersion: expectedDraftVersionArg,
};

const passesOf = (spec: FilmSpec, sceneId: string): NeuralPassRecord[] => (spec.scenes.find((s) => s.id === sceneId) as SceneWithNeural | undefined)?.neural ?? [];

export const studioNeuralAttach = defineTool({
  name: 'studio_neural_attach',
  description:
    'Start a neural pass on a scene: its id, the adapter that runs the model (comfy-wan, fake) and the control pack it reads, as the id of one of the scene\'s artifacts or as a whole artifact (id, kind data, title, src, sha256 = the pack\'s contentHash), which is then added. Runs are added with studio_neural_run_add. Previews until you repeat it with apply: true and the preview\'s planHash.',
  write: true,
  schema: z.object({
    scene: z.string().describe('Scene id'),
    pass: shortId.describe('The pass\'s id, new on the scene'),
    adapter: z.string().min(1).describe('The adapter id: comfy-wan or fake'),
    controlPack: z.union([shortId, ArtifactSchema]).describe('An artifact id of the scene, or a whole artifact to add'),
    ...previewArgs,
  }),
  run: (args, run) => {
    const opArgs: AttachArgs = { scene: args.scene, pass: args.pass, adapter: args.adapter, controlPack: args.controlPack };
    return runPreviewed(
      run,
      'studio_neural_attach',
      args,
      opArgs,
      (spec) => neuralAttach(spec, opArgs),
      () => `Scene ${args.scene} has the neural pass ${args.pass} (${args.adapter}) over the control pack ${typeof args.controlPack === 'string' ? args.controlPack : args.controlPack.id}, with no runs yet.`,
      'Nothing to change.',
    );
  },
});

export const studioNeuralRunAdd = defineTool({
  name: 'studio_neural_run_add',
  description:
    'Add one run\'s record to a neural pass: id, model, seed, video (a path relative to the film file or an https URL) and the checks\' numbers (gates.shape, gates.sky, gates.flicker), as the neural pass command prints it with --json. The record is checked: its shape status must agree with the frames under their bar. Previews until you repeat it with apply: true and the preview\'s planHash.',
  write: true,
  schema: z.object({
    scene: z.string().describe('Scene id'),
    pass: z.string().describe('The pass\'s id'),
    run: NeuralRunSchema,
    ...previewArgs,
  }),
  run: (args, run) => {
    const opArgs: RunAddArgs = { scene: args.scene, pass: args.pass, run: args.run };
    const s = args.run.gates.shape;
    return runPreviewed(
      run,
      'studio_neural_run_add',
      args,
      opArgs,
      (spec) => neuralRunAdd(spec, opArgs),
      (_c, after) => `Pass ${args.pass} of scene ${args.scene} has the run ${args.run.id} (${args.run.model}, seed ${args.run.seed}, shape ${s.status}: ${s.failedFramesRelative ?? s.failedFrames} of ${s.frames} frames under their bar), ${passesOf(after, args.scene).find((p) => p.id === args.pass)?.runs.length ?? 0} runs in all.`,
      'Nothing to change.',
    );
  },
});

export const studioNeuralPick = defineTool({
  name: 'studio_neural_pick',
  description:
    'Pick the run a scene shows: it becomes the pass\'s pick and a video layer of the scene (neural-<pass> unless layerId names another), over the whole scene unless startMs/endMs say otherwise; picking again points that layer at the new run. A run that failed the shape gate is refused unless acceptFailed: true. Previews until you repeat it with apply: true and the preview\'s planHash.',
  write: true,
  schema: z.object({
    scene: z.string().describe('Scene id'),
    pass: z.string().describe('The pass\'s id'),
    run: z.string().describe('The run\'s id'),
    layerId: z.string().optional().describe('The video layer to use (default neural-<pass>)'),
    startMs: z.number().int().min(0).optional(),
    endMs: z.number().int().min(0).optional(),
    z: z.number().optional(),
    opacity: z.number().min(0).max(1).optional(),
    fit: z.enum(['cover', 'contain']).optional(),
    acceptFailed: z.boolean().optional().describe('Show a run that failed the shape gate'),
    ...previewArgs,
  }),
  run: (args, run) => {
    const { apply: _a, planHash: _p, expectedDraftVersion: _v, ...opArgs } = args;
    return runPreviewed(
      run,
      'studio_neural_pick',
      args,
      opArgs,
      (spec) => neuralPick(spec, opArgs),
      (_c, after) => {
        const layerId = args.layerId ?? pickLayerId(args.pass);
        const layer = after.scenes.find((s) => s.id === args.scene)?.layers.find((l) => l.id === layerId);
        return `Scene ${args.scene} shows the run ${args.run} of pass ${args.pass}: layer ${layerId} plays ${layer?.src ?? '?'} from ${seconds(layer?.startMs ?? 0)} to ${seconds(layer?.endMs ?? 0)}.`;
      },
      `Scene ${args.scene} already shows that run.`,
    );
  },
});

export const studioNeuralGet = defineTool({
  name: 'studio_neural_get',
  description:
    'Read the neural passes: for each scene that has any (or the one named), its artifacts, every pass with its adapter, control pack, runs (model, seed, video, the shape, sky and flicker numbers) and pick, and the layer that shows the pick.',
  write: false,
  schema: z.object({ scene: z.string().optional().describe('Only this scene id') }),
  async run(args, run) {
    const spec = await run.open();
    if (args.scene !== undefined) {
      const one = sceneOf(spec, args.scene);
      if (isRefusal(one)) refuseWith(one);
    }
    const scenes = (spec.scenes as SceneWithNeural[])
      .filter((s) => (args.scene === undefined ? (s.neural?.length ?? 0) > 0 || (s.artifacts?.length ?? 0) > 0 : s.id === args.scene))
      .map((s) => ({
        id: s.id,
        artifacts: s.artifacts ?? [],
        neural: (s.neural ?? []).map((p) => {
          const layer = p.pick === undefined ? undefined : s.layers.find((l) => l.kind === 'video' && l.src === p.runs.find((r) => r.id === p.pick)?.video);
          return { ...p, ...(layer ? { shownBy: layer.id } : {}) };
        }),
      }));
    const passes = scenes.reduce((n, s) => n + s.neural.length, 0);
    const runs = scenes.reduce((n, s) => n + s.neural.reduce((m, p) => m + p.runs.length, 0), 0);
    return {
      success: true,
      message: `${passes} neural pass${passes === 1 ? '' : 'es'} with ${runs} run${runs === 1 ? '' : 's'} on ${scenes.length} scene${scenes.length === 1 ? '' : 's'}, draft version ${spec.draft.version}.`,
      draftVersion: spec.draft.version,
      scenes,
    };
  },
});

/** The four tools, for the registry. */
export const NEURAL_TOOLS = [studioNeuralAttach, studioNeuralRunAdd, studioNeuralPick, studioNeuralGet] as const;
