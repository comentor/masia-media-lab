/**
 * Layer, engine-param, camera-key and narration tools: the edits the inspector makes by hand and a model makes from a prompt.
 * Every one previews first and writes with the preview's planHash, like `studio_city_flight_set`.
 */
import { z } from 'zod';
import {
  BlendSchema, CameraKeySchema, FitSchema, LayerSchema, SentenceSchema, cameraKeysSet, engineParamsSet, engineParamsSource, layerAdd, layerRemove, layerSet, sentenceSet,
  type FilmSpec, type Layer, type OpResult, type Scene,
} from '@masia-media-lab/spec';
import { runPreviewed } from './common.ts';
import { defineTool, expectedDraftVersionArg } from './define.ts';

const sceneArg = z.string().describe('Scene id');
const layerArg = z.string().describe('Layer id');
const applyArg = z.boolean().optional().describe('Write the change. Without it the call is a preview');
const planHashArg = z.string().optional().describe('The planHash the preview returned; needed with apply: true');
const textArg = SentenceSchema.shape.text;
const paramValue = z.union([z.number(), z.string(), z.boolean()]);
const refusal = (code: 'NOT_VIDEO' | 'BAD_ARGS', message: string): OpResult => ({ ok: false, code, message });

const sceneOf = (spec: FilmSpec, id: string): Scene | undefined => spec.scenes.find((s) => s.id === id);
const layerOf = (spec: FilmSpec, sceneId: string, layerId: string): Layer | undefined => sceneOf(spec, sceneId)?.layers.find((l) => l.id === layerId);

export const studioLayerSet = defineTool({
  name: 'studio_layer_set',
  summary: 'Changes one layer of a scene: when it shows, its depth, opacity and fit, or its text.',
  description:
    'Change one layer of a scene: startMs, endMs (scene-local), z (depth, 0 = focal plane), opacity 0..1, blend, fit, parked (true: kept with its settings but not drawn and not heard; false: back in the picture); for a video layer rate and inMs (source offset); for a text layer text {lang: string} (the languages given are replaced) and style. Fields you leave out keep their value. Engine params: studio_engine_params_set. Previews until you repeat it with apply: true and the preview\'s planHash.',
  write: true,
  schema: z.object({
    scene: sceneArg,
    layer: layerArg,
    startMs: z.number().int().optional(),
    endMs: z.number().int().optional(),
    z: z.number().optional().describe('Depth: 0 focal plane, larger is farther, negative closer'),
    opacity: z.number().optional().describe('0..1'),
    blend: BlendSchema.optional(),
    fit: FitSchema.optional(),
    parked: z.boolean().optional().describe('true: keep the layer but do not draw it (a reference, an engine or a neural pass beside the film); false: draw it again'),
    rate: z.number().optional().describe('Video layers: constant playback rate'),
    inMs: z.number().int().optional().describe('Video layers: source offset where the layer starts playing'),
    text: textArg.optional().describe('Text layers: text per language'),
    style: z.enum(['title', 'caption']).optional().describe('Text layers'),
    apply: applyArg,
    planHash: planHashArg,
    expectedDraftVersion: expectedDraftVersionArg,
  }),
  run: (args, run) => {
    const { scene, layer, apply: _a, planHash: _p, expectedDraftVersion: _v, ...fields } = args;
    const opArgs = { sceneId: scene, layerId: layer, ...fields };
    return runPreviewed(
      run,
      'studio_layer_set',
      args,
      opArgs,
      (spec) => {
        const now = layerOf(spec, scene, layer);
        const patch: Record<string, unknown> = {};
        for (const key of ['startMs', 'endMs', 'z', 'opacity', 'blend', 'fit', 'parked'] as const) if (fields[key] !== undefined) patch[key] = fields[key];
        if (now && (fields.rate !== undefined || fields.inMs !== undefined)) {
          if (now.kind !== 'video') return refusal('NOT_VIDEO', `Layer ${layer} is a ${now.kind} layer; rate and inMs are for video layers.`);
          patch['video'] = { ...(now.video ?? { rate: 1 }), ...(fields.rate !== undefined ? { rate: fields.rate } : {}), ...(fields.inMs !== undefined ? { inMs: fields.inMs } : {}) };
        }
        if (now && (fields.text !== undefined || fields.style !== undefined)) {
          if (now.kind !== 'text' || !now.text) return refusal('BAD_ARGS', `Layer ${layer} is a ${now.kind} layer; text and style are for text layers.`);
          patch['text'] = { value: { ...now.text.value, ...(fields.text ?? {}) }, style: fields.style ?? now.text.style };
        }
        return layerSet(spec, { sceneId: scene, layerId: layer, patch }, { expectedDraftVersion: spec.draft.version });
      },
      (changes) => `Layer ${scene}/${layer} changed: ${changes.map((c) => c.field).join(', ')}.`,
      `Layer ${scene}/${layer} already looks like that.`,
    );
  },
});

export const studioLayerAdd = defineTool({
  name: 'studio_layer_add',
  summary: 'Adds a picture, video, text or generated layer to a scene.',
  description:
    'Add a layer to a scene. kind: image or video (src: path, URL or the id of an image/video artifact of the scene), text (text {lang: string}, style), procedural (generator, params). Defaults: the whole scene, z 0, opaque, on top (at: "bottom" puts it under). The id is the next free img/vid/txt/gen<N> unless you give one. Previews until you repeat it with apply: true and the preview\'s planHash.',
  write: true,
  schema: z.object({
    scene: sceneArg,
    kind: LayerSchema.shape.kind,
    layer: z.string().optional().describe('Layer id (default: next free)'),
    startMs: z.number().int().optional().describe('Scene-local start, default 0'),
    endMs: z.number().int().optional().describe('Scene-local end, default the scene end'),
    z: z.number().optional(),
    opacity: z.number().optional(),
    blend: BlendSchema.optional(),
    fit: FitSchema.optional(),
    src: z.string().optional().describe('image/video: media path, URL or artifact id'),
    generator: z.string().optional().describe('procedural: generator id'),
    params: z.record(z.string(), paramValue).optional().describe('procedural: params; left out = the defaults'),
    text: textArg.optional().describe('text: text per language'),
    style: z.enum(['title', 'caption']).optional(),
    at: z.enum(['top', 'bottom']).optional(),
    apply: applyArg,
    planHash: planHashArg,
    expectedDraftVersion: expectedDraftVersionArg,
  }),
  run: (args, run) => {
    const { scene, kind, layer, at, src, text, style, apply: _a, planHash: _p, expectedDraftVersion: _v, ...rest } = args;
    const opArgs = { sceneId: scene, kind, layerId: layer, at, src, text, style, ...rest };
    return runPreviewed(
      run,
      'studio_layer_add',
      args,
      opArgs,
      (spec) => {
        const s = sceneOf(spec, scene);
        const artifact = src !== undefined ? s?.artifacts?.find((a) => a.id === src) : undefined;
        if (artifact && artifact.kind !== kind && !(kind === 'image' && artifact.kind === 'texture')) {
          return refusal('BAD_ARGS', `Artifact ${artifact.id} is a ${artifact.kind}; an ${kind} layer needs a ${kind} file.`);
        }
        const draft: Record<string, unknown> = {
          kind,
          ...(layer !== undefined ? { id: layer } : {}),
          startMs: rest.startMs ?? 0,
          endMs: rest.endMs ?? s?.durMs ?? 0,
          ...(rest.z !== undefined ? { z: rest.z } : {}),
          ...(rest.opacity !== undefined ? { opacity: rest.opacity } : {}),
          ...(rest.blend ? { blend: rest.blend } : {}),
          ...(rest.fit ? { fit: rest.fit } : kind === 'image' || kind === 'video' ? { fit: 'cover' } : {}),
          ...(src !== undefined ? { src: artifact?.src ?? src } : {}),
          ...(kind === 'video' ? { video: { rate: 1 } } : {}),
          ...(rest.generator !== undefined ? { generator: rest.generator } : {}),
          ...(rest.params !== undefined ? { params: rest.params } : kind === 'procedural' ? { params: {} } : {}),
          ...(kind === 'text' ? { text: { value: text ?? {}, style: style ?? 'caption' } } : {}),
        };
        return layerAdd(spec, { sceneId: scene, layer: draft as never, at }, { expectedDraftVersion: spec.draft.version });
      },
      (changes) => `Added ${kind} layer ${changes[0]?.layerId ?? '?'} to ${scene} (${at ?? 'top'}).`,
      'Nothing to add.',
    );
  },
});

export const studioLayerRemove = defineTool({
  name: 'studio_layer_remove',
  summary: 'Deletes one layer from a scene.',
  description:
    'Delete one layer from a scene, any kind. A picture can instead go to the scene\'s shelf with studio_frame_shelve and come back later; a removed layer does not. Previews until you repeat it with apply: true and the preview\'s planHash.',
  write: true,
  schema: z.object({ scene: sceneArg, layer: layerArg, apply: applyArg, planHash: planHashArg, expectedDraftVersion: expectedDraftVersionArg }),
  run: (args, run) => {
    const opArgs = { sceneId: args.scene, layerId: args.layer };
    return runPreviewed(
      run,
      'studio_layer_remove',
      args,
      opArgs,
      (spec) => layerRemove(spec, opArgs, { expectedDraftVersion: spec.draft.version }),
      () => `Removed layer ${args.layer} from ${args.scene}.`,
      'Nothing to remove.',
    );
  },
});

export const studioEngineParamsSet = defineTool({
  name: 'studio_engine_params_set',
  summary: 'Changes the settings of a generated layer, such as the 3D island or city, checked against what that engine accepts.',
  description:
    'Patch the params of a procedural layer (its engine: sphere, island, pickup, comic-flip, papyrus, city or a simple generator): params {name: value}, null puts a param back to its default; names left out keep their value. The engine\'s own schema checks names, types, ranges and the artifact ids they name (studio_artifacts_get lists the schema); an engine without a schema takes numbers, strings and booleans unchecked, and the answer says so. Previews until you repeat it with apply: true and the planHash.',
  write: true,
  schema: z.object({
    scene: sceneArg,
    layer: z.string().describe('Id of a procedural layer'),
    params: z.record(z.string(), z.union([z.number(), z.string(), z.boolean(), z.null()])).describe('Param name -> value; null = default'),
    apply: applyArg,
    planHash: planHashArg,
    expectedDraftVersion: expectedDraftVersionArg,
  }),
  run: (args, run) => {
    const opArgs = { sceneId: args.scene, layerId: args.layer, patch: args.params };
    const checked = (spec: FilmSpec): Record<string, unknown> => {
      const generator = layerOf(spec, args.scene, args.layer)?.generator;
      if (!generator) return {};
      const source = engineParamsSource(generator);
      return { generator, checkedBy: source === 'none' ? 'nothing' : source === 'registered' ? 'engine schema' : 'spec table' };
    };
    return runPreviewed(
      run,
      'studio_engine_params_set',
      args,
      opArgs,
      (spec) => engineParamsSet(spec, opArgs, { expectedDraftVersion: spec.draft.version }),
      (changes, after) => {
        const generator = layerOf(after, args.scene, args.layer)?.generator ?? '?';
        const unchecked = engineParamsSource(generator) === 'none' ? ` The "${generator}" engine has no params schema registered, so the values were taken as they are (numbers, strings, booleans), unchecked.` : '';
        return `Params of ${args.scene}/${args.layer} (${generator}) changed: ${changes.map((c) => `${c.field?.replace('params.', '')} ${JSON.stringify(c.from)} -> ${JSON.stringify(c.to)}`).join(', ')}.${unchecked}`;
      },
      `The params of ${args.scene}/${args.layer} already have those values.`,
      (before) => checked(before),
    );
  },
});

const keyPatch = CameraKeySchema.partial();

export const studioCameraKeysSet = defineTool({
  name: 'studio_camera_keys_set',
  summary: 'Changes, adds or removes single camera positions of a scene.',
  description:
    'Change a scene\'s camera key by key: set [{tMs: time of an existing key, to: {tMs?, x?, y?, zoom?, rotDeg?, ease?}}], add [full keys], remove [times of keys]. Keys not named stay. The list is put in time order; keys must stay strictly ascending, inside the scene and within the limits. To replace all keys at once use studio_frame_scene_set. Previews until you repeat it with apply: true and the preview\'s planHash.',
  write: true,
  schema: z.object({
    scene: sceneArg,
    set: z.array(z.object({ tMs: z.number().int().describe('Time of the key now'), to: keyPatch })).optional(),
    add: z.array(CameraKeySchema).optional(),
    remove: z.array(z.number().int()).optional().describe('Times of the keys to remove'),
    apply: applyArg,
    planHash: planHashArg,
    expectedDraftVersion: expectedDraftVersionArg,
  }),
  run: (args, run) => {
    const opArgs = { sceneId: args.scene, set: args.set, add: args.add, remove: args.remove };
    return runPreviewed(
      run,
      'studio_camera_keys_set',
      args,
      opArgs,
      (spec) => cameraKeysSet(spec, opArgs, { expectedDraftVersion: spec.draft.version }),
      (changes, after) => `Camera of ${args.scene}: ${changes.length} key edit${changes.length === 1 ? '' : 's'}, ${sceneOf(after, args.scene)?.camera.keys.length ?? 0} keys now.`,
      `${args.scene} already has that camera.`,
    );
  },
});

export const studioSentenceSet = defineTool({
  name: 'studio_sentence_set',
  summary: 'Changes the text or the timing of one sentence of the narration.',
  description:
    'Change one narration sentence of a scene: text {lang: string} (the languages given are replaced, the others kept), startMs, endMs (scene-local). Sentences must stay inside the scene, in order and not overlapping. Fields you leave out keep their value. Previews until you repeat it with apply: true and the preview\'s planHash.',
  write: true,
  schema: z.object({
    scene: sceneArg,
    sentence: z.string().describe('Sentence id'),
    text: textArg.optional(),
    startMs: z.number().int().optional(),
    endMs: z.number().int().optional(),
    apply: applyArg,
    planHash: planHashArg,
    expectedDraftVersion: expectedDraftVersionArg,
  }),
  run: (args, run) => {
    const opArgs = { sceneId: args.scene, sentenceId: args.sentence, text: args.text, startMs: args.startMs, endMs: args.endMs };
    return runPreviewed(
      run,
      'studio_sentence_set',
      args,
      opArgs,
      (spec) => sentenceSet(spec, opArgs, { expectedDraftVersion: spec.draft.version }),
      (changes) => `Sentence ${args.sentence} of ${args.scene} changed: ${changes.map((c) => c.field?.slice(args.sentence.length + 1)).join(', ')}.`,
      `Sentence ${args.sentence} already reads like that.`,
    );
  },
});
