/**
 * The neural pass of a scene (neural/README.md): the control pack a model was given, the runs it made with the numbers of the checks,
 * and the run the scene shows. Four tools: attach a pass, add a run's record, pick a run (it becomes a video layer of the scene), read.
 *
 * The record's shape is the film's schema (`Scene.artifacts`, `Scene.neural` in `@masia-media-lab/spec`); a run's record is also held
 * to `neuralRunProblems` (its shape status must agree with its frames under the bar), the rule `validate` applies to a film.
 */
import { z } from 'zod';
import {
  ArtifactSchema,
  NeuralPassSchema,
  NeuralRunSchema as RunRecordSchema,
  PackRenderedSchema,
  clone,
  commit,
  layerAdd,
  layerSet,
  neuralPackStale,
  neuralRunProblems,
  refuse,
  sceneParamsHash,
  type Artifact,
  type Change,
  type FilmSpec,
  type NeuralPass,
  type NeuralRun,
  type OpResult,
  type PackRendered,
  type Refusal,
  type Scene,
} from '@masia-media-lab/spec';
import { refuseWith, runPreviewed, seconds } from './common.ts';
import { defineTool, expectedDraftVersionArg } from './define.ts';

/** A run's record as a tool takes it: the schema's, with the numbers held to agree with each other. */
export const NeuralRunSchema = RunRecordSchema.superRefine((run, ctx) => {
  for (const message of neuralRunProblems(run)) ctx.addIssue({ code: 'custom', path: ['gates', 'shape'], message });
});

/** The id rule of a pass, a run and an artifact: the schema's. */
const shortId = NeuralPassSchema.shape.id;

const sceneOf = (spec: FilmSpec, id: string): Scene | Refusal =>
  spec.scenes.find((s) => s.id === id) ??
  refuse('SCENE_UNKNOWN', `There is no scene "${id}". Scenes: ${spec.scenes.map((s) => s.id).join(', ') || '(none)'}.`, { id });

const isRefusal = (v: unknown): v is Refusal => typeof v === 'object' && v !== null && (v as { ok?: unknown }).ok === false;

const passOf = (scene: Scene, id: string): NeuralPass | Refusal =>
  scene.neural?.find((p) => p.id === id) ??
  refuse('BAD_ARGS', `Scene ${scene.id} has no neural pass "${id}". Passes: ${(scene.neural ?? []).map((p) => p.id).join(', ') || '(none)'}.`, { sceneId: scene.id, pass: id });

const ids = (xs: readonly { id: string }[] | undefined): string[] => (xs ?? []).map((x) => x.id);
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/** The scene of a clone of `spec`, to edit in place. */
function editable(spec: FilmSpec, sceneId: string): { next: FilmSpec; scene: Scene } {
  const next = clone(spec);
  return { next, scene: next.scenes.find((s) => s.id === sceneId)! };
}

// -- the ops ----------------------------------------------------------------------------------------------------------------------

export interface AttachArgs {
  scene: string;
  pass: string;
  adapter: string;
  controlPack: string | Artifact;
  /** Which params of the scene the pack was rendered from (`PackRenderedSchema`). */
  packRendered?: PackRendered | undefined;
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
  s.neural = [...(s.neural ?? []), { id: a.pass, adapter: a.adapter, controlPack, ...(a.packRendered ? { packRendered: a.packRendered } : {}), runs: [] }];
  changes.push({ kind: 'scene.set', sceneId: s.id, field: 'neural', from: ids(scene.neural), to: ids(s.neural) });
  return commit(spec, next, changes);
}

export interface RunAddArgs {
  scene: string;
  pass: string;
  run: NeuralRun;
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

const passesOf = (spec: FilmSpec, sceneId: string): NeuralPass[] => spec.scenes.find((s) => s.id === sceneId)?.neural ?? [];

export const studioNeuralAttach = defineTool({
  name: 'studio_neural_attach',
  summary: 'Starts a video model pass on a scene, guided by depth or edge frames rendered from the scene.',
  description:
    'Start a neural pass on a scene: its id, the adapter that runs the model (comfy-wan, fake) and the control pack it reads, as the id of one of the scene\'s artifacts or as a whole artifact (id, kind data, title, src, sha256 = the pack\'s contentHash), which is then added; packRendered { paramsHash, draftVersion? } says which scene params the pack was rendered from. Runs are added with studio_neural_run_add. Previews until you repeat it with apply: true and the preview\'s planHash.',
  write: true,
  schema: z.object({
    scene: z.string().describe('Scene id'),
    pass: shortId.describe('The pass\'s id, new on the scene'),
    adapter: z.string().min(1).describe('The adapter id: comfy-wan or fake'),
    controlPack: z.union([shortId, ArtifactSchema]).describe('An artifact id of the scene, or a whole artifact to add'),
    packRendered: PackRenderedSchema.optional().describe('The hash of the scene params the pack was rendered from, and the draft version then'),
    ...previewArgs,
  }),
  run: (args, run) => {
    const opArgs: AttachArgs = { scene: args.scene, pass: args.pass, adapter: args.adapter, controlPack: args.controlPack, ...(args.packRendered ? { packRendered: args.packRendered } : {}) };
    return runPreviewed(
      run,
      'studio_neural_attach',
      args,
      opArgs,
      (spec) => neuralAttach(spec, opArgs),
      () =>
        `Scene ${args.scene} has the neural pass ${args.pass} (${args.adapter}) over the control pack ${typeof args.controlPack === 'string' ? args.controlPack : args.controlPack.id}${args.packRendered ? ` rendered from params ${args.packRendered.paramsHash}` : ''}, with no runs yet.`,
      'Nothing to change.',
    );
  },
});

export const studioNeuralRunAdd = defineTool({
  name: 'studio_neural_run_add',
  summary: 'Records one run of the video model on a scene, with the scores of the checks it went through.',
  description:
    'Add one run\'s record to a neural pass: id, model, seed, video (a path relative to the film file or an https URL), control (what steered it: depth, edges, masks, none for the uncontrolled half of a pair, or another name) and the checks\' numbers (gates.shape, gates.sky, gates.flicker), as the neural pass command prints it with --json. The record is checked: its shape status must agree with the frames under their bar. Previews until you repeat it with apply: true and the preview\'s planHash.',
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
      (_c, after) => `Pass ${args.pass} of scene ${args.scene} has the run ${args.run.id} (${args.run.model}, seed ${args.run.seed}${args.run.control !== undefined ? `, control ${args.run.control}` : ''}, shape ${s.status}: ${s.failedFramesRelative ?? s.failedFrames} of ${s.frames} frames under their bar), ${passesOf(after, args.scene).find((p) => p.id === args.pass)?.runs.length ?? 0} runs in all.`,
      'Nothing to change.',
    );
  },
});

export const studioNeuralPick = defineTool({
  name: 'studio_neural_pick',
  summary: 'Chooses which run of the video model a scene shows, as a video layer.',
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
  summary: 'Reads the video model passes, their runs and scores, and whether the guide frames are out of date.',
  description:
    'Read the neural passes: for each scene that has any (or the one named), its artifacts, the hash of its engine params now (paramsHash, what packRendered.paramsHash is compared with), every pass with its adapter, control pack, packRendered (the params the pack was rendered from) and stale when they are not the params now, runs (model, seed, video, control, the shape, sky and flicker numbers) and pick, and the layer that shows the pick.',
  write: false,
  schema: z.object({ scene: z.string().optional().describe('Only this scene id') }),
  async run(args, run) {
    const spec = await run.open();
    if (args.scene !== undefined) {
      const one = sceneOf(spec, args.scene);
      if (isRefusal(one)) refuseWith(one);
    }
    const scenes = spec.scenes
      .filter((s) => (args.scene === undefined ? (s.neural?.length ?? 0) > 0 || (s.artifacts?.length ?? 0) > 0 : s.id === args.scene))
      .map((s) => ({
        id: s.id,
        artifacts: s.artifacts ?? [],
        paramsHash: sceneParamsHash(s),
        neural: (s.neural ?? []).map((p) => {
          const layer = p.pick === undefined ? undefined : s.layers.find((l) => l.kind === 'video' && l.src === p.runs.find((r) => r.id === p.pick)?.video);
          return { ...p, ...(p.packRendered ? { stale: neuralPackStale(s, p) } : {}), ...(layer ? { shownBy: layer.id } : {}) };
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

/** The four tools; `REGISTRY` holds them. */
export const NEURAL_TOOLS = [studioNeuralAttach, studioNeuralRunAdd, studioNeuralPick, studioNeuralGet] as const;
