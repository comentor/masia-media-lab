/**
 * Picture and camera tools: put a picture on a scene's timeline, shelve and restore it, change how a video plays,
 * read and replace a scene's camera moves. Retime and camera set preview first; the rest write at once.
 */
import { z } from 'zod';
import { BlendSchema, CameraKeySchema, FitSchema, VideoSegmentSchema, artifactsRead, cameraRead, cameraSet, framePlace, frameRestore, frameRetime, frameShelve, totalDurationMs } from '@masia-media-lab/spec';
import { refuseWith, runPreviewed, runWrite, seconds } from './common.ts';
import { defineTool, expectedDraftVersionArg } from './define.ts';

const sceneArg = z.string().describe('Scene id');
const planHashArg = z.string().optional().describe('The planHash the preview returned; needed with apply: true');
const applyArg = z.boolean().optional().describe('Write the change. Without it the call is a preview');

export const studioFramePlace = defineTool({
  name: 'studio_frame_place',
  summary: 'Puts a picture or a video clip on a scene\'s timeline.',
  description:
    'Put an image or video on a scene\'s timeline. src is a media path or URL, kind is "image" or "video". Defaults: the whole scene, focal depth (z 0), opaque, cover fit, on top of the others (at: "bottom" puts it under). The layer id is img1, vid1, ... unless you give one. The window must lie inside the scene.',
  write: true,
  schema: z.object({
    scene: sceneArg,
    src: z.string().describe('Media path (relative to the film file) or URL'),
    kind: z.enum(['image', 'video']),
    layer: z.string().optional().describe('Layer id (default: next free img<N> / vid<N>)'),
    startMs: z.number().int().optional().describe('Scene-local start, default 0'),
    endMs: z.number().int().optional().describe('Scene-local end, default the scene end'),
    z: z.number().optional().describe('Depth; 0 is the focal plane'),
    opacity: z.number().optional().describe('0..1'),
    fit: FitSchema.optional(),
    blend: BlendSchema.optional(),
    at: z.enum(['top', 'bottom']).optional().describe('Stacking position among the scene\'s layers, default top'),
    expectedDraftVersion: expectedDraftVersionArg,
  }),
  run: (args, run) =>
    runWrite(
      run,
      args.expectedDraftVersion,
      (spec) =>
        framePlace(
          spec,
          { sceneId: args.scene, src: args.src, kind: args.kind, layerId: args.layer, startMs: args.startMs, endMs: args.endMs, z: args.z, opacity: args.opacity, fit: args.fit, blend: args.blend, at: args.at },
          { expectedDraftVersion: spec.draft.version },
        ),
      (changes) => {
        const c = changes[0];
        const to = c?.to as { startMs?: number; endMs?: number } | undefined;
        return `Placed ${args.kind} ${c?.layerId ?? '?'} on ${args.scene} (${to?.startMs ?? 0}..${to?.endMs ?? '?'} ms, ${args.at ?? 'top'}).`;
      },
    ),
});

export const studioFrameShelve = defineTool({
  name: 'studio_frame_shelve',
  summary: 'Takes a picture off a scene\'s timeline and keeps it on the scene\'s shelf for later.',
  description:
    'Take a picture (image or video layer) off a scene\'s timeline and keep it on the scene\'s shelf, so it can come back with studio_frame_restore. Its window, depth and opacity are not kept. Text and generated layers cannot be shelved.',
  write: true,
  schema: z.object({
    scene: sceneArg,
    layer: z.string().describe('Layer id'),
    expectedDraftVersion: expectedDraftVersionArg,
  }),
  run: (args, run) =>
    runWrite(
      run,
      args.expectedDraftVersion,
      (spec) => frameShelve(spec, { sceneId: args.scene, layerId: args.layer }, { expectedDraftVersion: spec.draft.version }),
      () => `Shelved ${args.layer} from ${args.scene}; it is off the timeline and kept on the shelf.`,
    ),
});

export const studioFrameRestore = defineTool({
  name: 'studio_frame_restore',
  summary: 'Puts a picture from a scene\'s shelf back on its timeline.',
  description:
    'Put a shelved picture back on the timeline of its scene. Defaults: the whole scene, depth 0, opaque, on top. The window must lie inside the scene. Refused when the layer id is already on the timeline.',
  write: true,
  schema: z.object({
    scene: sceneArg,
    layer: z.string().describe('Id of the shelved picture'),
    startMs: z.number().int().optional(),
    endMs: z.number().int().optional(),
    z: z.number().optional(),
    opacity: z.number().optional(),
    at: z.enum(['top', 'bottom']).optional(),
    expectedDraftVersion: expectedDraftVersionArg,
  }),
  run: (args, run) =>
    runWrite(
      run,
      args.expectedDraftVersion,
      (spec) =>
        frameRestore(
          spec,
          { sceneId: args.scene, id: args.layer, startMs: args.startMs, endMs: args.endMs, z: args.z, opacity: args.opacity, at: args.at },
          { expectedDraftVersion: spec.draft.version },
        ),
      () => `Restored ${args.layer} to the timeline of ${args.scene}.`,
    ),
});

export const studioFrameRetime = defineTool({
  name: 'studio_frame_retime',
  summary: 'Changes how fast a video clip in a scene plays, or makes it end with the narration.',
  description:
    'Change how a video layer plays. Give exactly one of: rate (constant, 0.25..2), segments (source ranges {fromMs,toMs,rate}, ascending), or fitToVoice (pick the rate that ends the clip with the narration; needs sourceDurationMs). Previews until you repeat it with apply: true and the preview\'s planHash.',
  write: true,
  schema: z.object({
    scene: sceneArg,
    layer: z.string().describe('Video layer id'),
    rate: z.number().optional().describe('Constant playback rate'),
    segments: z.array(VideoSegmentSchema).optional().describe('Piecewise speed over source ranges'),
    fitToVoice: z.boolean().optional(),
    sourceDurationMs: z.number().int().optional().describe('Length of the source file in ms (the film file does not store it)'),
    apply: applyArg,
    planHash: planHashArg,
    expectedDraftVersion: expectedDraftVersionArg,
  }),
  run: (args, run) => {
    const opArgs = { sceneId: args.scene, layerId: args.layer, rate: args.rate, segments: args.segments, fitToVoice: args.fitToVoice, sourceDurationMs: args.sourceDurationMs };
    return runPreviewed(
      run,
      'studio_frame_retime',
      args,
      opArgs,
      (spec) => frameRetime(spec, opArgs, { expectedDraftVersion: spec.draft.version }),
      (changes) => `Retimed ${args.layer} on ${args.scene}: ${changes[0]?.note ?? 'new speed'}.`,
      `${args.layer} on ${args.scene} already plays like that.`,
    );
  },
});

export const studioFrameSceneRead = defineTool({
  name: 'studio_frame_scene_read',
  summary: 'Reads everything about one scene: camera moves, layers, narration, attached files and the settings its engines take.',
  description:
    'Read one scene as an editor needs it: camera keys (tMs scene-local, x, y, zoom, rotDeg, ease; none = static) and, with atMs, the camera at that time; its layers in full, narration sentences, artifacts with the layers that use each, neural passes, keyframes, and the params schema of each engine its layers use. Read before studio_frame_scene_set (replaces all keys) and the layer and param tools.',
  write: false,
  schema: z.object({
    scene: sceneArg,
    atMs: z.number().int().optional().describe('Also sample the camera at this scene time'),
  }),
  async run(args, run) {
    const spec = await run.open();
    const out = cameraRead(spec, { sceneId: args.scene, atMs: args.atMs });
    if (!out.ok) refuseWith(out);
    const parts = artifactsRead(spec, { sceneId: args.scene });
    if (!parts.ok) refuseWith(parts);
    const scene = spec.scenes.find((s) => s.id === out.sceneId)!;
    const n = parts.artifacts.length;
    return {
      success: true,
      message: `${out.sceneId} (${out.durMs} ms) has ${out.keys.length} camera key${out.keys.length === 1 ? '' : 's'}${out.sample ? `; at ${args.atMs} ms: x ${out.sample.x}, y ${out.sample.y}, zoom ${out.sample.zoom}` : ''}, ${scene.layers.length} layer${scene.layers.length === 1 ? '' : 's'}, ${n} artifact${n === 1 ? '' : 's'}.`,
      draftVersion: out.draftVersion,
      scene: out.sceneId,
      durMs: out.durMs,
      keys: out.keys,
      sample: out.sample,
      layers: scene.layers,
      sentences: scene.sentences,
      artifacts: parts.artifacts,
      artifactUses: parts.layers.filter((l) => l.uses.length > 0),
      ...(scene.neural ? { neural: scene.neural } : {}),
      ...(scene.keyframes ? { keyframes: scene.keyframes } : {}),
      engines: parts.engines,
    };
  },
});

export const studioFrameSceneSet = defineTool({
  name: 'studio_frame_scene_set',
  summary: 'Replaces all of a scene\'s camera moves with a new list.',
  description:
    'Replace a scene\'s camera keys with the list you give ([] = static camera). Keys: tMs strictly ascending and inside the scene, x/y offsets, zoom, optional rotDeg and ease; values outside the camera limits are refused. Previews until you repeat it with apply: true and the preview\'s planHash.',
  write: true,
  schema: z.object({
    scene: sceneArg,
    keys: z.array(CameraKeySchema).describe('The whole new key list'),
    apply: applyArg,
    planHash: planHashArg,
    expectedDraftVersion: expectedDraftVersionArg,
  }),
  run: (args, run) => {
    const opArgs = { sceneId: args.scene, keys: args.keys };
    return runPreviewed(
      run,
      'studio_frame_scene_set',
      args,
      opArgs,
      (spec) => cameraSet(spec, opArgs, { expectedDraftVersion: spec.draft.version }),
      (_changes, after) => `Camera of ${args.scene} now has ${args.keys.length} key${args.keys.length === 1 ? '' : 's'}. The film is ${seconds(totalDurationMs(after))} long.`,
      `${args.scene} already has that camera.`,
    );
  },
});
