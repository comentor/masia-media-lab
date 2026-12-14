/** Scene-level tools: read the film, add, set, park, reorder. Each is a thin wrapper over one spec op. */
import { z } from 'zod';
import { SceneSchema, TransitionSchema, type FilmSpec, type OpResult, layerSet, sceneAdd, sceneSet, scenePark, scenesGet, scenesOrder, totalDurationMs, validate } from '@masia-media-lab/spec';
import { runWrite, refuseWith, seconds } from './common.ts';
import { defineTool, expectedDraftVersionArg } from './define.ts';

/** What a scene row leaves out: the ids a model needs to address a sentence, a layer or a shelved picture. */
function detailOf(spec: FilmSpec, id: string): Record<string, unknown> {
  const scene = spec.scenes.find((s) => s.id === id);
  if (!scene) return {};
  const lang = spec.languages[0] ?? 'en';
  return {
    sentenceList: scene.sentences.map((x) => ({ id: x.id, startMs: x.startMs, endMs: x.endMs, text: x.text[lang] ?? Object.values(x.text)[0] ?? '' })),
    layerList: scene.layers.map((l) => ({ id: l.id, kind: l.kind, startMs: l.startMs, endMs: l.endMs, z: l.z, ...(l.src ? { src: l.src } : {}), ...(l.generator ? { generator: l.generator } : {}) })),
    shelfList: scene.shelf.map((r) => ({ id: r.id, kind: r.kind, src: r.src })),
    ...(scene.masia ? { masia: { startMs: scene.masia.startMs, endMs: scene.masia.endMs, porthole: scene.masia.porthole === true } } : {}),
    cameraKeys: scene.camera.keys.length,
  };
}

export const studioScenesGet = defineTool({
  name: 'studio_scenes_get',
  summary: 'Lists the film\'s scenes in order with their timing and, when asked, each scene\'s sentences, layers and character.',
  description:
    'Read the film: draftVersion, total length and every scene with its place, film start/end (ms), duration, pause, transition, counts of sentences/layers/shelf, whether Masia is on it, and the end of what is recorded in it (a scene cannot be shorter). With detail: true (narrow with scenes first) each scene also lists its sentences (id, ms, text), layers, shelf and Masia span. Read before every edit; scenes are addressed by id.',
  write: false,
  schema: z.object({
    scenes: z.array(z.string()).optional().describe('Only these scene ids; omit for all'),
    includeParked: z.boolean().optional().describe('Include parked scenes (default true)'),
    detail: z.boolean().optional().describe('Also list sentences (id, startMs, endMs, text), layers, shelf and the Masia span of each shown scene'),
  }),
  async run(args, run) {
    const spec = await run.open();
    const out = scenesGet(spec, { ids: args.scenes, includeParked: args.includeParked });
    if (!out.ok) refuseWith(out);
    const problems = validate(spec);
    const played = out.scenes.filter((s) => !s.parked).length;
    return {
      success: true,
      message: `${spec.title}: ${out.scenes.length} scene${out.scenes.length === 1 ? '' : 's'} shown (${played} played), ${seconds(out.totalMs)} long, draft version ${out.draftVersion}.`,
      draftVersion: out.draftVersion,
      totalMs: out.totalMs,
      languages: spec.languages,
      ...(problems.length > 0 ? { problems: problems.slice(0, 10).map((p) => p.message), problemCount: problems.length } : {}),
      scenes: args.detail ? out.scenes.map((row) => ({ ...row, ...detailOf(spec, row.id) })) : out.scenes,
    };
  },
});

export const studioSceneAdd = defineTool({
  name: 'studio_scene_add',
  summary: 'Adds an empty scene of a given length at the start, at the end or after a named scene.',
  description:
    'Add an empty scene of durMs milliseconds. after: the scene id to insert behind, null for the very start, omitted for the end. The new id is the next free sNN unless you give one. Fill it afterwards with frames, narration and camera.',
  write: true,
  schema: z.object({
    durMs: z.number().int().describe('Scene length in ms'),
    after: z.string().nullable().optional().describe('Scene id to insert after; null = first; omit = last'),
    title: z.string().optional(),
    id: SceneSchema.shape.id.optional().describe('Explicit scene id: letters, digits and . _ : - (default: next free sNN)'),
    expectedDraftVersion: expectedDraftVersionArg,
  }),
  run: (args, run) =>
    runWrite(
      run,
      args.expectedDraftVersion,
      (spec) => sceneAdd(spec, { after: args.after, durMs: args.durMs, title: args.title, id: args.id }, { expectedDraftVersion: spec.draft.version }),
      (changes, after) => {
        const added = changes[0]?.sceneId ?? '?';
        return `Added scene ${added} (${args.durMs} ms) at place ${after.scenes.findIndex((s) => s.id === added) + 1} of ${after.scenes.length}. The film is now ${seconds(totalDurationMs(after))} long.`;
      },
    ),
});

/**
 * `sceneSet`, plus: a layer that ran to the scene's end still runs to it. Lengthening a scene would otherwise leave its
 * picture ending early over a black tail; shortening it would be refused because the picture still ran past the new end.
 * For footage the layer is the clip, so a longer scene plays on into the cut's next moments and a shorter one stops sooner.
 * A layer that cannot end at the new length (it starts after it) is left alone and the op refuses as before.
 */
export function sceneSetFollowing(spec: FilmSpec, args: { id: string; title?: string | undefined; durMs?: number | undefined; pauseMs?: number | undefined; transitionIn?: z.input<typeof TransitionSchema> | undefined }): OpResult {
  const scene = spec.scenes.find((s) => s.id === args.id);
  const want = args.durMs;
  if (!scene || want === undefined || want === scene.durMs) return sceneSet(spec, args, { expectedDraftVersion: spec.draft.version });
  const follow = scene.layers.filter((l) => l.endMs === scene.durMs && l.startMs < want).map((l) => l.id);
  let base = spec;
  const followed: Extract<OpResult, { ok: true }>['changes'] = [];
  // a layer's window must fit the scene as it is when the layer is set: shorten the layers before a shorter scene,
  // lengthen them after a longer one
  const moveLayers = (): OpResult | null => {
    for (const layerId of follow) {
      const moved = layerSet(base, { sceneId: scene.id, layerId, patch: { endMs: want } }, { expectedDraftVersion: base.draft.version });
      if (!moved.ok) return moved;
      base = moved.spec;
      followed.push(...moved.changes);
    }
    return null;
  };
  const shrinking = want < scene.durMs;
  if (shrinking) {
    const refused = moveLayers();
    if (refused) return refused;
  }
  const out = sceneSet(base, args, { expectedDraftVersion: base.draft.version });
  if (!out.ok) return out;
  base = out.spec;
  if (!shrinking) {
    const refused = moveLayers();
    if (refused) return refused;
  }
  if (followed.length === 0) return out;
  // one write is one step of the draft version, however many ops it took to build
  return { ok: true, spec: { ...base, draft: { version: spec.draft.version + 1 } }, changes: shrinking ? [...followed, ...out.changes] : [...out.changes, ...followed] };
}

export const studioSceneSet = defineTool({
  name: 'studio_scene_set',
  summary: 'Changes one scene\'s title, length, pause after it or transition into it.',
  description:
    'Change one scene: title, durMs (not below what is recorded in it), pauseMs (silence after it, the last frame is held), transitionIn {kind: cut|crossfade|dip, ms}. Only the fields you pass change. Later scenes shift by the difference. A picture or clip that ran to the end of the scene runs to its new end: a longer scene plays on into more of the footage, a shorter one stops sooner.',
  write: true,
  schema: z.object({
    scene: z.string().describe('Scene id'),
    title: z.string().optional(),
    durMs: z.number().int().optional(),
    pauseMs: z.number().int().optional(),
    transitionIn: TransitionSchema.optional(),
    expectedDraftVersion: expectedDraftVersionArg,
  }),
  run: (args, run) =>
    runWrite(
      run,
      args.expectedDraftVersion,
      (spec) => sceneSetFollowing(spec, { id: args.scene, title: args.title, durMs: args.durMs, pauseMs: args.pauseMs, transitionIn: args.transitionIn }),
      (changes) =>
        `Scene ${args.scene} updated: ${changes
          .map((c) => `${c.kind === 'layer.set' ? `layer ${c.layerId} ` : ''}${c.field} ${JSON.stringify(c.from)} -> ${JSON.stringify(c.to)}`)
          .join(', ')}.`,
      `Scene ${args.scene} already has those values.`,
    ),
});

export const studioScenePark = defineTool({
  name: 'studio_scene_park',
  summary: 'Hides a scene from playback without deleting it, or brings a hidden scene back.',
  description:
    'Park (parked: true) or unpark a scene. A parked scene keeps its id, layers and shelf but is skipped on playback; film time closes the gap. Reversible, unlike deleting.',
  write: true,
  schema: z.object({
    scene: z.string().describe('Scene id'),
    parked: z.boolean(),
    expectedDraftVersion: expectedDraftVersionArg,
  }),
  run: (args, run) =>
    runWrite(
      run,
      args.expectedDraftVersion,
      (spec) => scenePark(spec, { id: args.scene, parked: args.parked }, { expectedDraftVersion: spec.draft.version }),
      () => `Scene ${args.scene} is ${args.parked ? 'parked: playback skips it' : 'back in the film'}.`,
      `Scene ${args.scene} is already ${args.parked ? 'parked' : 'played'}.`,
    ),
});

export const studioScenesOrder = defineTool({
  name: 'studio_scenes_order',
  summary: 'Puts all the scenes in a new order, given as the full list of their ids.',
  description:
    'Put ALL scenes (parked ones too) in a new order: order is the complete list of scene ids, each exactly once. Partial lists are refused. Each scene keeps its own transition and pause; film times follow the new order.',
  write: true,
  schema: z.object({
    order: z.array(z.string()).describe('Every scene id, in the new order'),
    expectedDraftVersion: expectedDraftVersionArg,
  }),
  run: (args, run) =>
    runWrite(
      run,
      args.expectedDraftVersion,
      (spec) => scenesOrder(spec, { ids: args.order }, { expectedDraftVersion: spec.draft.version }),
      () => `Scenes reordered: ${args.order.join(', ')}.`,
      'That is already the order.',
    ),
});
