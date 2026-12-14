/**
 * Artifact tools: the files a scene is made of (a model, a texture, a sprite pack, an image, a video, audio, data, an engine bundle).
 * A layer uses one by naming its id in a param, an engine layer the engine files of its scene and the files its engine declares
 * it reads (`registerEngineReads`). Attach and detach preview first; the read lists who uses what.
 */
import { z } from 'zod';
import { ArtifactKindSchema, artifactAttach, artifactDetach, artifactsRead, describeUser } from '@masia-media-lab/spec';
import { refuseWith, runPreviewed } from './common.ts';
import { defineTool, expectedDraftVersionArg } from './define.ts';

const sceneArg = z.string().describe('Scene id');
const applyArg = z.boolean().optional().describe('Write the change. Without it the call is a preview');
const planHashArg = z.string().optional().describe('The planHash the preview returned; needed with apply: true');

const kb = (bytes: number | undefined): string => (bytes === undefined ? '' : bytes >= 1 << 20 ? ` ${(bytes / (1 << 20)).toFixed(1)} MiB` : ` ${Math.round(bytes / 1024)} KiB`);

export const studioArtifactsGet = defineTool({
  name: 'studio_artifacts_get',
  summary: 'Lists the files attached to a scene and what uses each of them.',
  description:
    'Read the artifacts of a scene (id, kind, title, src, sha256, bytes) with who uses each (a layer by a param, as its engine or as a file its engine reads, a neural pass or the keyframes by their control pack, a voice take, an effect, the bed), every layer with the artifact ids its params name (missing: the id is not attached), and the params schema of each engine the scene uses. Read it before studio_engine_params_set or studio_artifact_detach.',
  write: false,
  schema: z.object({ scene: sceneArg }),
  async run(args, run) {
    const spec = await run.open();
    const out = artifactsRead(spec, { sceneId: args.scene });
    if (!out.ok) refuseWith(out);
    const n = out.artifacts.length;
    const list = out.artifacts.map((a) => `${a.id} (${a.kind}${kb(a.bytes)}, ${a.usedBy.length === 0 ? 'unused' : `used by ${a.usedBy.map(describeUser).join(', ')}`})`).join('; ');
    const missing = out.layers.flatMap((l) => l.uses.filter((u) => u.missing).map((u) => `${l.layerId}.${u.param} -> ${u.artifactId}`));
    return {
      success: true,
      message: `${out.sceneId} has ${n} artifact${n === 1 ? '' : 's'}${n > 0 ? `: ${list}` : ''}.${missing.length > 0 ? ` Missing: ${missing.join(', ')}.` : ''}`,
      draftVersion: out.draftVersion,
      scene: out.sceneId,
      artifacts: out.artifacts,
      layers: out.layers,
      engines: out.engines,
    };
  },
});

export const studioArtifactAttach = defineTool({
  name: 'studio_artifact_attach',
  summary: 'Attaches a file (a 3D model, texture, picture, video, sound or data) to a scene so that its layers can use it.',
  description:
    'Attach a file to a scene as an artifact: kind (model, texture, sprite-pack, image, video, audio, data, engine), title, src (path or URL), optional id (default the next free <kind><n>), sha256, bytes, note. A taken id is refused unless replace: true, which swaps the file and keeps the layers that name it. Layers use it by naming its id in a param (studio_engine_params_set). Previews until you repeat it with apply: true and the planHash.',
  write: true,
  schema: z.object({
    scene: sceneArg,
    kind: ArtifactKindSchema,
    title: z.string(),
    src: z.string().describe('Path relative to the film file, or a URL'),
    id: z.string().optional().describe('Artifact id (default: next free <kind><n>)'),
    sha256: z.string().optional(),
    bytes: z.number().int().optional(),
    note: z.string().optional(),
    replace: z.boolean().optional().describe('Replace the artifact with this id'),
    apply: applyArg,
    planHash: planHashArg,
    expectedDraftVersion: expectedDraftVersionArg,
  }),
  run: (args, run) => {
    const { scene, replace, apply: _a, planHash: _p, expectedDraftVersion: _v, ...artifact } = args;
    const opArgs = { sceneId: scene, artifact, ...(replace !== undefined ? { replace } : {}) };
    return runPreviewed(
      run,
      'studio_artifact_attach',
      args,
      opArgs,
      (spec) => artifactAttach(spec, opArgs, { expectedDraftVersion: spec.draft.version }),
      (changes) => `${changes[0]?.note ?? 'attached'} to ${scene} as ${changes[0]?.field?.replace('artifacts.', '') ?? '?'}.`,
      `${scene} already has that artifact.`,
    );
  },
});

export const studioArtifactDetach = defineTool({
  name: 'studio_artifact_detach',
  summary: 'Takes a file off a scene, refused while anything still uses it.',
  description:
    'Detach an artifact from a scene. Refused while anything still uses it (a layer by a param, as its engine or as a file its engine reads, a neural pass or the keyframes, a voice take, an effect, the bed); the answer lists them. The file itself stays where it is. Previews until you repeat it with apply: true and the preview\'s planHash.',
  write: true,
  schema: z.object({ scene: sceneArg, artifact: z.string().describe('Artifact id'), apply: applyArg, planHash: planHashArg, expectedDraftVersion: expectedDraftVersionArg }),
  run: (args, run) => {
    const opArgs = { sceneId: args.scene, artifactId: args.artifact };
    return runPreviewed(
      run,
      'studio_artifact_detach',
      args,
      opArgs,
      (spec) => artifactDetach(spec, opArgs, { expectedDraftVersion: spec.draft.version }),
      (changes) => `${changes[0]?.note ?? 'detached'} from ${args.scene}.`,
      'Nothing to detach.',
    );
  },
});
