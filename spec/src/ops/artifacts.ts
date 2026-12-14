/**
 * The files a scene is made of: attach one, detach one, and read them together with who uses them and the params schema of the
 * scene's engines (what an editor and a model need before they change a scene).
 *
 * A layer uses an artifact by naming its id in a param, and an engine layer uses the engine files of its scene (artifacts of kind
 * `engine`: the engine and the code it runs) and the files its engine declares it reads by itself (`registerEngineReads`: the data
 * files of its package, a picture one of them names). Detaching an artifact something still uses is refused, with the users listed;
 * attaching over an existing id is refused unless `replace` is set (the layers that name it keep naming it).
 */
import { z } from 'zod';
import { ArtifactSchema, type Artifact, type FilmSpec, type Scene } from '../schema.ts';
import { engineParamsJsonSchema, engineParamsSource, engineReads, layerArtifactRefs } from '../engines.ts';
import { checkDraft, clone, commit, parseArgs, refuse, type Change, type OpResult, type Refusal, type WriteOpts } from './result.ts';
import { findScene, isRefusal, sceneErrorsAdded } from './util.ts';

const sceneId = z.string().min(1);

/**
 * Who uses an artifact: layers by a param, an engine layer by its engine files and by what its engine reads by itself, neural passes
 * and the keyframe track by their control pack, voice takes and sound effects by their file, the film's bed by the same file.
 */
export interface ArtifactUser {
  layerId?: string;
  param?: string;
  /** false when the layer does not set the param and the engine's default names the artifact. */
  explicit?: boolean;
  /** The layer draws the artifact's file: a picture or clip whose `src` is the artifact's. */
  draws?: true;
  /** The layer runs the engine the artifact is (or is part of). */
  engine?: true;
  /** The layer's engine reads the artifact by itself, without a param naming it (`registerEngineReads`). */
  reads?: true;
  /** The scene's keyframe track, by its control pack. */
  keyframes?: true;
  /** The layer's Blender viewer flies the artifact as its camera path (`viewer.path`). */
  viewer?: true;
  /** The film's music bed plays the artifact's file. */
  bed?: true;
  neuralId?: string;
  /** A voice take: its sentence (none: a take of the whole scene), language and id. */
  sentenceId?: string;
  lang?: string;
  takeId?: string;
  sfxId?: string;
}

/** The user in a few words, for a refusal. */
export function describeUser(u: ArtifactUser): string {
  if (u.draws) return `layer ${u.layerId} (it draws the file)`;
  if (u.engine) return `layer ${u.layerId} (its engine)`;
  if (u.reads) return `layer ${u.layerId} (its engine reads it)`;
  if (u.keyframes) return 'the keyframe track (control pack)';
  if (u.viewer) return `layer ${u.layerId} (its Blender viewer's path)`;
  if (u.bed) return "the film's music bed";
  if (u.neuralId) return `neural pass ${u.neuralId}`;
  if (u.takeId) return u.sentenceId ? `take ${u.takeId} of sentence ${u.sentenceId} (${u.lang})` : `scene take ${u.takeId} (${u.lang})`;
  if (u.sfxId) return `sound effect ${u.sfxId}`;
  return `layer ${u.layerId} (params.${u.param}${u.explicit === false ? ', by default' : ''})`;
}

/** Whether `text` names `generator` as a word of its own (`city-flight`, `../../city/src/flight.ts`, `generator "city"`). */
function namesGenerator(text: string | undefined, generator: string): boolean {
  if (!text) return false;
  const g = generator.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(^|[^a-z0-9])${g}([^a-z0-9]|$)`).test(text.toLowerCase());
}

/**
 * The engine layers an `engine` artifact belongs to: the layers whose generator its id or file names (`city-flight`,
 * `../../city/src/flight.ts`), else whose generator its title names; an engine file that names none (the pickup's `wheel`, flat
 * in media/) belongs to the scene's engine layer when there is one. Any other kind of artifact belongs to no engine this way.
 */
function engineLayersOf(scene: Scene, artifact: Artifact | undefined): Scene['layers'] {
  if (!artifact || artifact.kind !== 'engine') return [];
  const engines = scene.layers.filter((l) => l.kind === 'procedural' && l.generator);
  for (const fields of [[artifact.id, artifact.src], [artifact.title]]) {
    const named = engines.filter((l) => fields.some((f) => namesGenerator(f, l.generator!)));
    if (named.length > 0) return named;
  }
  return engines.length === 1 ? engines : [];
}

/** Who uses artifact `artifactId` of `scene`; with the film, its bed too (the bed plays a file, not an artifact id). */
export function artifactUsers(scene: Scene, artifactId: string, film?: Pick<FilmSpec, 'bed'>): ArtifactUser[] {
  const ids = new Set((scene.artifacts ?? []).map((a) => a.id));
  ids.add(artifactId);
  const artifact = (scene.artifacts ?? []).find((a) => a.id === artifactId);
  const out: ArtifactUser[] = [];
  for (const layer of scene.layers) {
    for (const ref of layerArtifactRefs(layer, ids)) if (ref.artifactId === artifactId) out.push({ layerId: layer.id, param: ref.param, explicit: ref.explicit });
  }
  if (artifact) for (const layer of scene.layers) if ((layer.kind === 'image' || layer.kind === 'video') && layer.src === artifact.src) out.push({ layerId: layer.id, draws: true });
  for (const layer of engineLayersOf(scene, artifact)) out.push({ layerId: layer.id, engine: true });
  for (const layer of scene.layers) {
    if (!artifact || layer.kind !== 'procedural' || !layer.generator || !engineReads(layer.generator).includes(artifactId)) continue;
    if (!out.some((u) => u.layerId === layer.id)) out.push({ layerId: layer.id, reads: true });
  }
  for (const layer of scene.layers) if (layer.viewer?.kind === 'blender' && layer.viewer.path === artifactId) out.push({ layerId: layer.id, viewer: true });
  for (const n of scene.neural ?? []) if (n.controlPack === artifactId) out.push({ neuralId: n.id });
  if (scene.keyframes?.controlPack === artifactId) out.push({ keyframes: true });
  for (const s of scene.sentences) {
    for (const [lang, v] of Object.entries(s.voice ?? {})) for (const t of v.takes) if (t.artifact === artifactId) out.push({ sentenceId: s.id, lang, takeId: t.id });
  }
  for (const [lang, v] of Object.entries(scene.voice ?? {})) for (const t of v.takes) if (t.artifact === artifactId) out.push({ lang, takeId: t.id });
  for (const fx of scene.sfx ?? []) if (fx.artifact === artifactId) out.push({ sfxId: fx.id });
  if (artifact?.kind === 'audio' && film?.bed && film.bed.src === artifact.src) out.push({ bed: true });
  return out;
}

/** Next free artifact id of a kind in the scene: model1, model2, texture1, ... */
export function nextArtifactId(scene: Pick<Scene, 'artifacts'>, kind: Artifact['kind']): string {
  const taken = new Set((scene.artifacts ?? []).map((a) => a.id));
  let n = 1;
  while (taken.has(`${kind}${n}`)) n += 1;
  return `${kind}${n}`;
}

/** Edit one scene of a clone and refuse the edit if it adds validation errors to that scene. */
function gate(spec: FilmSpec, next: FilmSpec, id: string, changes: Change[]): OpResult {
  const added = sceneErrorsAdded(spec, next, id);
  if (added.length > 0) {
    return refuse('ARTIFACT_ILLEGAL', `That edit would leave scene ${id} invalid: ${added.map((p) => p.message).join('; ')}.`, { problems: added.map((p) => ({ kind: p.kind, path: p.path, message: p.message })) });
  }
  return commit(spec, next, changes);
}

// -- artifactAttach ---------------------------------------------------------------------------------
export const ArtifactAttachArgs = z.object({
  sceneId,
  /** The artifact; without an id it gets the next free `<kind><n>`. */
  artifact: ArtifactSchema.extend({ id: ArtifactSchema.shape.id.optional() }),
  /** Replace the artifact that has this id (the layers that name it keep naming it). Without it a taken id is refused. */
  replace: z.boolean().optional(),
});

export function artifactAttach(spec: FilmSpec, args: z.input<typeof ArtifactAttachArgs>, opts: WriteOpts): OpResult {
  const stale = checkDraft(spec, opts);
  if (stale) return stale;
  const a = parseArgs(ArtifactAttachArgs, args);
  if (!a.ok) return a;
  const scene = findScene(spec, a.value.sceneId);
  if (isRefusal(scene)) return scene;
  const raw = a.value.artifact;
  const artifact: Artifact = { ...raw, id: raw.id ?? nextArtifactId(scene, raw.kind) };
  const at = (scene.artifacts ?? []).findIndex((x) => x.id === artifact.id);
  if (at >= 0 && !a.value.replace) {
    return refuse('ID_TAKEN', `Scene ${scene.id} already has an artifact "${artifact.id}". Pass replace: true to put this one in its place, or pick another id.`, { sceneId: scene.id, id: artifact.id });
  }
  const before = at >= 0 ? scene.artifacts![at]! : undefined;
  if (before && JSON.stringify(before) === JSON.stringify(artifact)) return commit(spec, spec, []);
  const next = clone(spec);
  const s = next.scenes.find((x) => x.id === scene.id)!;
  const list = s.artifacts ?? [];
  if (at >= 0) list[at] = artifact;
  else list.push(artifact);
  s.artifacts = list;
  return gate(spec, next, scene.id, [
    { kind: 'artifact.attach', sceneId: scene.id, field: `artifacts.${artifact.id}`, ...(before ? { from: before } : {}), to: artifact, note: `${before ? 'replaced' : 'attached'} ${artifact.kind} "${artifact.title}"` },
  ]);
}

// -- artifactDetach ---------------------------------------------------------------------------------
export const ArtifactDetachArgs = z.object({ sceneId, artifactId: ArtifactSchema.shape.id });

export function artifactDetach(spec: FilmSpec, args: z.input<typeof ArtifactDetachArgs>, opts: WriteOpts): OpResult {
  const stale = checkDraft(spec, opts);
  if (stale) return stale;
  const a = parseArgs(ArtifactDetachArgs, args);
  if (!a.ok) return a;
  const scene = findScene(spec, a.value.sceneId);
  if (isRefusal(scene)) return scene;
  const artifact = (scene.artifacts ?? []).find((x) => x.id === a.value.artifactId);
  if (!artifact) {
    return refuse('ARTIFACT_UNKNOWN', `Scene ${scene.id} has no artifact "${a.value.artifactId}". Artifacts: ${(scene.artifacts ?? []).map((x) => x.id).join(', ') || '(none)'}.`, { sceneId: scene.id, artifactId: a.value.artifactId });
  }
  const users = artifactUsers(scene, artifact.id, spec);
  if (users.length > 0) {
    const named = users.map(describeUser);
    return refuse('ARTIFACT_IN_USE', `Artifact ${artifact.id} is still used by ${named.join(', ')}. Point them at another artifact or remove them first.`, { sceneId: scene.id, artifactId: artifact.id, users });
  }
  const next = clone(spec);
  const s = next.scenes.find((x) => x.id === scene.id)!;
  s.artifacts = (s.artifacts ?? []).filter((x) => x.id !== artifact.id);
  if (s.artifacts.length === 0) delete s.artifacts;
  return gate(spec, next, scene.id, [{ kind: 'artifact.detach', sceneId: scene.id, field: `artifacts.${artifact.id}`, from: artifact, note: `detached ${artifact.kind} "${artifact.title}"` }]);
}

// -- artifactsRead ----------------------------------------------------------------------------------
export const ArtifactsReadArgs = z.object({ sceneId });

export interface ArtifactsReadResult {
  ok: true;
  draftVersion: number;
  sceneId: string;
  artifacts: Array<Artifact & { usedBy: ArtifactUser[] }>;
  /** Every layer with the artifacts it names (`missing`: the id is not an artifact of the scene). */
  layers: Array<{ layerId: string; kind: Scene['layers'][number]['kind']; generator?: string; uses: { param: string; artifactId: string; explicit: boolean; missing: boolean }[] }>;
  /** The params schema (JSON Schema) of each generator the scene's layers use; `source: 'none'` = no schema, any value is taken. */
  engines: Record<string, { source: 'registered' | 'table' | 'none'; params: Record<string, unknown> | null }>;
}

/** Read op: needs no draft version. */
export function artifactsRead(spec: FilmSpec, args: z.input<typeof ArtifactsReadArgs>): ArtifactsReadResult | Refusal {
  const a = parseArgs(ArtifactsReadArgs, args);
  if (!a.ok) return a;
  const scene = findScene(spec, a.value.sceneId);
  if (isRefusal(scene)) return scene;
  const ids = new Set((scene.artifacts ?? []).map((x) => x.id));
  const engines: ArtifactsReadResult['engines'] = {};
  for (const l of scene.layers) {
    if (l.kind === 'procedural' && l.generator && !engines[l.generator]) engines[l.generator] = { source: engineParamsSource(l.generator), params: engineParamsJsonSchema(l.generator) };
  }
  return {
    ok: true,
    draftVersion: spec.draft.version,
    sceneId: scene.id,
    artifacts: (scene.artifacts ?? []).map((x) => ({ ...clone(x), usedBy: artifactUsers(scene, x.id, spec) })),
    layers: scene.layers.map((l) => ({
      layerId: l.id,
      kind: l.kind,
      ...(l.generator ? { generator: l.generator } : {}),
      uses: layerArtifactRefs(l, ids).map((r) => ({ ...r, missing: !ids.has(r.artifactId) })),
    })),
    engines,
  };
}
