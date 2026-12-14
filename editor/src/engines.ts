/**
 * The params of the scene engines, registered with the spec (`registerEngineParams`) in the processes that check edits: the
 * editor's server and its MCP server. Once registered, an edit of an engine layer's params is checked against the engine's own
 * zod schema, `studio_frame_scene_read` shows the schema, and a param that names an artifact must name one of the scene's.
 * The player does not need this: each engine reads its own params when it draws.
 */
import { artifactParam, registerEngineParams, registerEngineReads, type Artifact, type EngineParamsSchema, type GeneratorId } from '@masia-media-lab/spec';
import { ComicFlipParamsSchema } from '@masia-media-lab/comic-flip/params';
import { IslandParamsSchema } from '@masia-media-lab/island/params';
import { PapyrusParamsSchema } from '@masia-media-lab/papyrus/params';
import { PickupParamsSchema } from '@masia-media-lab/pickup/params';
import { SKIN_IDS, sphereParamsSchema } from '@masia-media-lab/sphere/params';
import comicFlipArtifacts from '@masia-media-lab/comic-flip/artifacts.json' with { type: 'json' };
import papyrusArtifacts from '@masia-media-lab/papyrus/artifacts.json' with { type: 'json' };
import pickupArtifacts from '@masia-media-lab/pickup/artifacts.json' with { type: 'json' };
import type { z } from 'zod';

/**
 * Mark every param whose film value is the id of one of the engine's artifacts as an artifact param (the comic-flip and papyrus
 * schemas name their artifacts with plain strings).
 */
function markArtifacts(schema: EngineParamsSchema, artifacts: readonly Pick<Artifact, 'id'>[]): EngineParamsSchema {
  const ids = new Set(artifacts.map((a) => a.id));
  const defaults = schema.parse({}) as Record<string, unknown>;
  const marked: Record<string, z.ZodType> = {};
  for (const [name, value] of Object.entries(defaults)) {
    if (typeof value === 'string' && ids.has(value)) marked[name] = (schema.shape[name] as z.ZodType).meta({ artifact: true });
  }
  return schema.safeExtend(marked);
}

/** The schema each engine registers: its package's, without the reserved `timeOffsetMs`. */
export function sceneEngineSchemas(): Record<Extract<GeneratorId, 'sphere' | 'island' | 'pickup' | 'comic-flip' | 'papyrus'>, EngineParamsSchema> {
  return {
    sphere: sphereParamsSchema.omit({ timeOffsetMs: true }).safeExtend({
      // the package's own skin knob with the artifact marker added: its doc, title and group come along
      skin: artifactParam('texture').min(1).max(200).default(SKIN_IDS.film).meta({ ...sphereParamsSchema.shape.skin.meta() }),
    }),
    // the package's own camera-path knob with the artifact marker added: it names a data artifact of the scene (flight keys)
    island: IslandParamsSchema.safeExtend({ path: artifactParam('data').default('').meta({ ...IslandParamsSchema.shape.path.meta() }) }),
    pickup: PickupParamsSchema,
    'comic-flip': markArtifacts(ComicFlipParamsSchema, comicFlipArtifacts),
    papyrus: markArtifacts(PapyrusParamsSchema, papyrusArtifacts),
  };
}

/** The ids of the data files in a package's artifacts.json. */
const dataIds = (artifacts: readonly Pick<Artifact, 'id' | 'kind'>[]): string[] => artifacts.filter((a) => a.kind === 'data').map((a) => a.id);

/**
 * What each engine reads by itself (`registerEngineReads`), so the files count as used in a scene of that engine: the data files of
 * its package (`kind: 'data'` in its artifacts.json; the player hands a pixel engine every data file of its scene, and the pickup
 * bundles its four), and the glyph atlas the papyrus glyph map (`glyphs.json`, its `image`) names. The sphere, island and city read
 * nothing else by themselves: their engine files and what their params name. A file a param names is the param's and needs no
 * declaration.
 */
export function sceneEngineReads(): Record<Extract<GeneratorId, 'pickup' | 'comic-flip' | 'papyrus'>, string[]> {
  return {
    pickup: dataIds(pickupArtifacts as Pick<Artifact, 'id' | 'kind'>[]),
    'comic-flip': dataIds(comicFlipArtifacts as Pick<Artifact, 'id' | 'kind'>[]),
    papyrus: [...dataIds(papyrusArtifacts as Pick<Artifact, 'id' | 'kind'>[]), 'glyph-atlas'],
  };
}

let done = false;

/** Register the five scene engines' params and what three of them read by themselves (once per process; later calls do nothing). */
export function registerSceneEngines(): void {
  if (done) return;
  for (const [id, schema] of Object.entries(sceneEngineSchemas())) registerEngineParams(id as GeneratorId, schema);
  for (const [id, reads] of Object.entries(sceneEngineReads())) registerEngineReads(id as GeneratorId, reads);
  done = true;
}
