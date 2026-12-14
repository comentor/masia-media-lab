/**
 * Sound ops: the voice takes of a sentence or of a whole scene (add, pick, remove; without a sentence the take is the scene's), the
 * sound effects of a scene (add, set, remove), the sound of a video layer (layerAudioSet), and `audioRead`, which hands back the
 * film's `audioTimeline` with the state of every take.
 *
 * A take and an effect name an `audio` artifact of their scene. Given a `src` instead, the op attaches the artifact itself (and a
 * remove detaches it again when nothing else uses it); the file stays where it is. Every write is gated like the layer ops: it may
 * not add a validation error to its scene.
 */
import { z } from 'zod';
import { ArtifactSchema, LIMITS, SceneTakeMarkSchema, SceneTakeSchema, SfxSchema, VoiceTakeMadeSchema, VoiceTakeSchema, type Artifact, type FilmSpec, type Scene, type SceneTake, type SceneVoice, type Sentence, type SentenceVoice, type Sfx, type VoiceTake } from '../schema.ts';
import { audioTimeline, pickedSceneTake, pickedTake, sceneTakeAt, sceneTakeStale, sceneText, takeStale, textHashOf, type AudioTimeline } from '../sound.ts';
import { sceneSpans } from '../timeline.ts';
import { artifactUsers } from './artifacts.ts';
import { checkDraft, clone, commit, parseArgs, refuse, roundTo, type Change, type OpResult, type Refusal, type WriteOpts } from './result.ts';
import { findLayer, findScene, isRefusal, sceneErrorsAdded } from './util.ts';

const sceneId = z.string().min(1);
const idArg = ArtifactSchema.shape.id;
const langArg = z.string().min(1);

/** Apply `fn` to the scene in a clone of the film; refuse when it adds a validation error to that scene. */
function editScene(spec: FilmSpec, id: string, fn: (scene: Scene) => Change[] | Refusal): OpResult {
  const next = clone(spec);
  const scene = next.scenes.find((s) => s.id === id)!;
  const out = fn(scene);
  if (!Array.isArray(out)) return out;
  if (out.length === 0) return commit(spec, spec, []);
  const added = sceneErrorsAdded(spec, next, id);
  if (added.length > 0) {
    return refuse('SOUND_ILLEGAL', `That edit would leave scene ${id} invalid: ${added.map((p) => p.message).join('; ')}.`, { problems: added.map((p) => ({ kind: p.kind, path: p.path, message: p.message })) });
  }
  return commit(spec, next, out);
}

function findSentence(scene: Scene, id: string): Sentence | Refusal {
  return scene.sentences.find((s) => s.id === id) ?? refuse('SENTENCE_UNKNOWN', `Scene ${scene.id} has no sentence "${id}". Sentences: ${scene.sentences.map((s) => s.id).join(', ') || '(none)'}.`, { sceneId: scene.id, sentenceId: id });
}

function knownLang(spec: FilmSpec, lang: string): Refusal | null {
  return spec.languages.includes(lang) ? null : refuse('LANGUAGE_UNKNOWN', `The film is in ${spec.languages.join(', ')}, not "${lang}".`, { lang, languages: spec.languages });
}

const gainProblem = (what: string, gainDb: number): Refusal | null => {
  const { min, max } = LIMITS.gainDb;
  return gainDb < min || gainDb > max ? refuse('BAD_ARGS', `${what}: a gain of ${gainDb} dB is outside ${min}..${max}.`, { gainDb, min, max }) : null;
};

/** The audio artifact a take or an effect names: an existing one (it must be audio), or a new one made from `src`. */
function audioArtifact(scene: Scene, given: { artifact?: string | undefined; src?: string | undefined; title?: string | undefined; bytes?: number | undefined; sha256?: string | undefined }, newId: string, title: string): { artifact: Artifact; attach: boolean } | Refusal {
  if ((given.artifact === undefined) === (given.src === undefined)) return refuse('BAD_ARGS', 'Give the file either as artifact (the id of an audio artifact of the scene) or as src (a path or URL), one of the two.');
  if (given.artifact !== undefined) {
    const a = (scene.artifacts ?? []).find((x) => x.id === given.artifact);
    if (!a) return refuse('ARTIFACT_UNKNOWN', `Scene ${scene.id} has no artifact "${given.artifact}". Artifacts: ${(scene.artifacts ?? []).map((x) => x.id).join(', ') || '(none)'}.`, { sceneId: scene.id, artifactId: given.artifact });
    if (a.kind !== 'audio') return refuse('ARTIFACT_ILLEGAL', `Artifact ${a.id} is a ${a.kind}, not audio.`, { artifactId: a.id, kind: a.kind });
    return { artifact: a, attach: false };
  }
  let id = newId;
  for (let n = 2; (scene.artifacts ?? []).some((x) => x.id === id); n += 1) id = `${newId}-${n}`;
  const artifact: Artifact = {
    id, kind: 'audio', title: given.title ?? title, src: given.src!,
    ...(given.sha256 !== undefined ? { sha256: given.sha256 } : {}),
    ...(given.bytes !== undefined ? { bytes: given.bytes } : {}),
  };
  return { artifact, attach: true };
}

/** Drop an artifact made for a take or an effect when nothing in the scene uses it any more. */
function dropIfUnused(scene: Scene, artifactId: string, changes: Change[]): void {
  if (artifactUsers(scene, artifactId).length > 0) return;
  const a = (scene.artifacts ?? []).find((x) => x.id === artifactId);
  if (!a) return;
  scene.artifacts = (scene.artifacts ?? []).filter((x) => x.id !== artifactId);
  if (scene.artifacts.length === 0) delete scene.artifacts;
  changes.push({ kind: 'artifact.detach', sceneId: scene.id, field: `artifacts.${a.id}`, from: a, note: `detached ${a.kind} "${a.title}": nothing uses it now` });
}

const nextId = (taken: Iterable<string>, prefix: string): string => {
  const set = new Set(taken);
  let n = 1;
  while (set.has(`${prefix}${n}`)) n += 1;
  return `${prefix}${n}`;
};

// -- voiceTakeAdd -------------------------------------------------------------------------------------
export const VoiceTakeAddArgs = z.object({
  sceneId,
  /** The sentence the take reads; left out: a take of the whole scene (one file that reads every sentence). */
  sentenceId: z.string().min(1).optional(),
  lang: langArg,
  take: z.object({
    /** Default: the next free t1, t2, ... of the sentence in that language. */
    id: idArg.optional(),
    /** An audio artifact of the scene ... */
    artifact: idArg.optional(),
    /** ... or the file, attached as a new audio artifact. */
    src: z.string().min(1).optional(),
    title: z.string().optional(),
    bytes: z.number().int().min(0).optional(),
    durMs: VoiceTakeSchema.shape.durMs,
    sha256: VoiceTakeSchema.shape.sha256,
    gainDb: z.number().optional(),
    /** Who made it; `textHash` defaults to the hash of the text now (the take reads the words it has). */
    made: VoiceTakeMadeSchema.extend({ textHash: VoiceTakeMadeSchema.shape.textHash.optional() }),
    /** A scene take only: where the speech starts in the file (default 0), the scene time it plays at, the sentences in the file. */
    speechStartMs: SceneTakeSchema.shape.speechStartMs.optional(),
    atMs: SceneTakeSchema.shape.atMs,
    marks: z.array(SceneTakeMarkSchema).optional(),
  }),
  /** Make it the take the film plays (default true). */
  pick: z.boolean().optional(),
});

export function voiceTakeAdd(spec: FilmSpec, args: z.input<typeof VoiceTakeAddArgs>, opts: WriteOpts): OpResult {
  const stale = checkDraft(spec, opts);
  if (stale) return stale;
  const a = parseArgs(VoiceTakeAddArgs, args);
  if (!a.ok) return a;
  const v = a.value;
  const scene = findScene(spec, v.sceneId);
  if (isRefusal(scene)) return scene;
  if (v.sentenceId === undefined) return sceneTakeAdd(spec, scene, v);
  if (v.take.speechStartMs !== undefined || v.take.atMs !== undefined || v.take.marks !== undefined) {
    return refuse('BAD_ARGS', 'speechStartMs, atMs and marks belong to a take of the whole scene: leave the sentence out for one, or drop them for a sentence take.');
  }
  const sentence = findSentence(scene, v.sentenceId);
  if (isRefusal(sentence)) return sentence;
  const badLang = knownLang(spec, v.lang);
  if (badLang) return badLang;
  const text = sentence.text[v.lang];
  if (text === undefined || text.trim() === '') return refuse('TEXT_MISSING', `Sentence ${sentence.id} has no "${v.lang}" text: write it first (studio_sentence_set), a take reads it.`, { sentenceId: sentence.id, lang: v.lang });
  const had = sentence.voice?.[v.lang]?.takes ?? [];
  const id = v.take.id ?? nextId(had.map((t) => t.id), 't');
  if (had.some((t) => t.id === id)) return refuse('ID_TAKEN', `Sentence ${sentence.id} already has a "${v.lang}" take "${id}".`, { sentenceId: sentence.id, lang: v.lang, id });
  if (v.take.gainDb !== undefined) {
    const g = gainProblem(`Take ${id}`, v.take.gainDb);
    if (g) return g;
  }
  const art = audioArtifact(scene, v.take, `vo.${sentence.id}.${v.lang}.${id}`, `Voice ${sentence.id} (${v.lang}) take ${id}`);
  if (isRefusal(art)) return art;
  const take: VoiceTake = {
    id,
    artifact: art.artifact.id,
    durMs: v.take.durMs,
    ...(v.take.sha256 !== undefined ? { sha256: v.take.sha256 } : art.artifact.sha256 ? { sha256: art.artifact.sha256 } : {}),
    ...(v.take.gainDb !== undefined ? { gainDb: roundTo(v.take.gainDb, 0.1) } : {}),
    made: { ...v.take.made, textHash: v.take.made.textHash ?? textHashOf(text) },
  };
  const pick = v.pick ?? true;
  return editScene(spec, scene.id, (s) => {
    const changes: Change[] = [];
    if (art.attach) {
      s.artifacts = [...(s.artifacts ?? []), art.artifact];
      changes.push({ kind: 'artifact.attach', sceneId: s.id, field: `artifacts.${art.artifact.id}`, to: art.artifact, note: `attached audio "${art.artifact.title}"` });
    }
    const target = s.sentences.find((x) => x.id === sentence.id)!;
    const voice = (target.voice ??= {});
    const entry = (voice[v.lang] ??= { takes: [] });
    entry.takes.push(take);
    if (pick) entry.pick = take.id;
    const old = takeStale(target, v.lang, take);
    changes.push({
      kind: 'take.add', sceneId: s.id, field: `${sentence.id}.voice.${v.lang}.${take.id}`, to: { durMs: take.durMs, artifact: take.artifact, adapter: take.made.adapter },
      note: `${take.durMs} ms take by ${take.made.adapter}${take.made.voice ? ` (${take.made.voice})` : ''}${pick ? ', picked' : ''}${old ? '; it reads other words than the sentence has now: stale' : ''}`,
    });
    return changes;
  });
}

/** A take of the whole scene: it reads every sentence's text in `lang`; the scene's sentence takes in `lang` go quiet while it is there. */
function sceneTakeAdd(spec: FilmSpec, scene: Scene, v: z.output<typeof VoiceTakeAddArgs>): OpResult {
  const badLang = knownLang(spec, v.lang);
  if (badLang) return badLang;
  const text = sceneText(scene, v.lang);
  if (scene.sentences.length === 0 || scene.sentences.some((x) => (x.text[v.lang] ?? '').trim() === '')) {
    const without = scene.sentences.filter((x) => (x.text[v.lang] ?? '').trim() === '').map((x) => x.id);
    return refuse('TEXT_MISSING', scene.sentences.length === 0 ? `Scene ${scene.id} has no sentence for a take to read.` : `Scene ${scene.id} has no "${v.lang}" text in ${without.join(', ')}: write it first (studio_sentence_set), a scene take reads every sentence.`, { sceneId: scene.id, lang: v.lang, sentences: without });
  }
  const had = scene.voice?.[v.lang]?.takes ?? [];
  const id = v.take.id ?? nextId(had.map((t) => t.id), 'w');
  if (had.some((t) => t.id === id)) return refuse('ID_TAKEN', `Scene ${scene.id} already has a "${v.lang}" scene take "${id}".`, { sceneId: scene.id, lang: v.lang, id });
  if (v.take.gainDb !== undefined) {
    const g = gainProblem(`Scene take ${id}`, v.take.gainDb);
    if (g) return g;
  }
  const art = audioArtifact(scene, v.take, `vo.${scene.id}.${v.lang}.${id}`, `Voice of ${scene.id} (${v.lang}) take ${id}`);
  if (isRefusal(art)) return art;
  const take: SceneTake = {
    id,
    artifact: art.artifact.id,
    speechStartMs: v.take.speechStartMs ?? 0,
    durMs: v.take.durMs,
    ...(v.take.atMs !== undefined ? { atMs: v.take.atMs } : {}),
    ...(v.take.marks !== undefined ? { marks: v.take.marks } : {}),
    ...(v.take.sha256 !== undefined ? { sha256: v.take.sha256 } : art.artifact.sha256 ? { sha256: art.artifact.sha256 } : {}),
    ...(v.take.gainDb !== undefined ? { gainDb: roundTo(v.take.gainDb, 0.1) } : {}),
    made: { ...v.take.made, textHash: v.take.made.textHash ?? textHashOf(text) },
  };
  const pick = v.pick ?? true;
  return editScene(spec, scene.id, (s) => {
    const changes: Change[] = [];
    if (art.attach) {
      s.artifacts = [...(s.artifacts ?? []), art.artifact];
      changes.push({ kind: 'artifact.attach', sceneId: s.id, field: `artifacts.${art.artifact.id}`, to: art.artifact, note: `attached audio "${art.artifact.title}"` });
    }
    const voice = (s.voice ??= {});
    const entry = (voice[v.lang] ??= { takes: [] });
    entry.takes.push(take);
    if (pick) entry.pick = take.id;
    const old = sceneTakeStale(s, v.lang, take);
    changes.push({
      kind: 'take.add', sceneId: s.id, field: `voice.${v.lang}.${take.id}`, to: { durMs: take.durMs, artifact: take.artifact, adapter: take.made.adapter, scope: 'scene' },
      note: `${take.durMs} ms take of the whole scene by ${take.made.adapter}${take.made.voice ? ` (${take.made.voice})` : ''}${pick ? ', picked: it plays instead of the sentence takes' : ''}${old ? '; it reads other words than the scene has now: stale' : ''}`,
    });
    return changes;
  });
}

// -- voiceTakePick ------------------------------------------------------------------------------------
export const VoiceTakePickArgs = z.object({
  sceneId,
  /** Left out: a take of the whole scene. */
  sentenceId: z.string().min(1).optional(),
  lang: langArg,
  takeId: idArg,
});

export function voiceTakePick(spec: FilmSpec, args: z.input<typeof VoiceTakePickArgs>, opts: WriteOpts): OpResult {
  const stale = checkDraft(spec, opts);
  if (stale) return stale;
  const a = parseArgs(VoiceTakePickArgs, args);
  if (!a.ok) return a;
  const v = a.value;
  const found = takeOf(spec, v.sceneId, v.sentenceId, v.lang, v.takeId);
  if (isRefusal(found)) return found;
  const { scene, owner, prefix } = found;
  const before = owner.voice![v.lang]!.pick;
  if (before === v.takeId) return commit(spec, spec, []);
  return editScene(spec, scene.id, (s) => {
    voiceOwner(s, v.sentenceId).voice![v.lang]!.pick = v.takeId;
    return [{ kind: 'take.pick', sceneId: s.id, field: `${prefix}voice.${v.lang}.pick`, from: before ?? null, to: v.takeId }];
  });
}

/** What holds the takes: a sentence, or (no sentence) the scene itself. */
type VoiceOwner = { voice?: Record<string, SentenceVoice | SceneVoice> | undefined };
const voiceOwner = (scene: Scene, sentenceId: string | undefined): VoiceOwner => (sentenceId === undefined ? scene : scene.sentences.find((x) => x.id === sentenceId)!) as VoiceOwner;

function takeOf(spec: FilmSpec, sId: string, sentenceId: string | undefined, lang: string, takeId: string): { scene: Scene; owner: VoiceOwner; take: VoiceTake | SceneTake; prefix: string; what: string } | Refusal {
  const scene = findScene(spec, sId);
  if (isRefusal(scene)) return scene;
  if (sentenceId !== undefined) {
    const sentence = findSentence(scene, sentenceId);
    if (isRefusal(sentence)) return sentence;
  }
  const badLang = knownLang(spec, lang);
  if (badLang) return badLang;
  const owner = voiceOwner(scene, sentenceId);
  const what = sentenceId === undefined ? `Scene ${scene.id}` : `Sentence ${sentenceId}`;
  const takes: Array<VoiceTake | SceneTake> = owner.voice?.[lang]?.takes ?? [];
  const take = takes.find((t) => t.id === takeId);
  if (!take) return refuse('TAKE_UNKNOWN', `${what} has no "${lang}" ${sentenceId === undefined ? 'scene ' : ''}take "${takeId}". Takes: ${takes.map((t) => t.id).join(', ') || '(none)'}.`, { sceneId: scene.id, ...(sentenceId !== undefined ? { sentenceId } : {}), lang, takeId });
  return { scene, owner, take, prefix: sentenceId === undefined ? '' : `${sentenceId}.`, what };
}

// -- voiceTakeRemove ----------------------------------------------------------------------------------
export const VoiceTakeRemoveArgs = VoiceTakePickArgs.extend({
  /** Keep the take's artifact even when nothing uses it any more (default: it is detached; the file stays on disk). */
  keepArtifact: z.boolean().optional(),
});

/** Remove a take. If it was the picked one, the newest remaining take is picked. */
export function voiceTakeRemove(spec: FilmSpec, args: z.input<typeof VoiceTakeRemoveArgs>, opts: WriteOpts): OpResult {
  const stale = checkDraft(spec, opts);
  if (stale) return stale;
  const a = parseArgs(VoiceTakeRemoveArgs, args);
  if (!a.ok) return a;
  const v = a.value;
  const found = takeOf(spec, v.sceneId, v.sentenceId, v.lang, v.takeId);
  if (isRefusal(found)) return found;
  const { scene, take, prefix } = found;
  return editScene(spec, scene.id, (s) => {
    const target = voiceOwner(s, v.sentenceId);
    const entry = target.voice![v.lang]!;
    const picked = (): string | undefined => (v.sentenceId === undefined ? pickedSceneTake(s, v.lang) : pickedTake(target as Sentence, v.lang))?.id;
    const wasPicked = picked() === take.id;
    entry.takes = (entry.takes as Array<{ id: string }>).filter((t) => t.id !== take.id) as typeof entry.takes;
    let note = v.sentenceId === undefined ? 'no scene take left in this language: the sentence takes play again' : 'no take left in this language';
    if (entry.takes.length === 0) {
      delete target.voice![v.lang];
      if (Object.keys(target.voice!).length === 0) delete target.voice;
    } else if (wasPicked) {
      entry.pick = entry.takes[entry.takes.length - 1]!.id;
      note = `take ${entry.pick} is picked now`;
    } else note = `take ${picked()} stays picked`;
    const changes: Change[] = [{ kind: 'take.remove', sceneId: s.id, field: `${prefix}voice.${v.lang}.${take.id}`, from: { durMs: take.durMs, artifact: take.artifact }, note }];
    if (!v.keepArtifact) dropIfUnused(s, take.artifact, changes);
    return changes;
  });
}

// -- sfxAdd / sfxSet / sfxRemove ----------------------------------------------------------------------
const AnchorArgs = SfxSchema.shape.anchor.unwrap();

export const SfxAddArgs = z.object({
  sceneId,
  sfx: z.object({
    /** Default: fx1, fx2, ... */
    id: idArg.optional(),
    artifact: idArg.optional(),
    src: z.string().min(1).optional(),
    title: z.string().optional(),
    bytes: z.number().int().min(0).optional(),
    sha256: ArtifactSchema.shape.sha256,
    /** Scene time, ms. */
    startMs: z.number().int().min(0),
    /** Default 0 dB. */
    gainDb: z.number().optional(),
    durMs: SfxSchema.shape.durMs,
    anchor: AnchorArgs.optional(),
  }),
});

export function sfxAdd(spec: FilmSpec, args: z.input<typeof SfxAddArgs>, opts: WriteOpts): OpResult {
  const stale = checkDraft(spec, opts);
  if (stale) return stale;
  const a = parseArgs(SfxAddArgs, args);
  if (!a.ok) return a;
  const v = a.value.sfx;
  const scene = findScene(spec, a.value.sceneId);
  if (isRefusal(scene)) return scene;
  const id = v.id ?? nextId((scene.sfx ?? []).map((x) => x.id), 'fx');
  if ((scene.sfx ?? []).some((x) => x.id === id)) return refuse('ID_TAKEN', `Scene ${scene.id} already has a sound effect "${id}".`, { sceneId: scene.id, id });
  const placed = sfxPlaceProblem(scene, v.startMs, v.anchor);
  if (placed) return placed;
  const gainDb = roundTo(v.gainDb ?? 0, 0.1);
  const g = gainProblem(`Sound effect ${id}`, gainDb);
  if (g) return g;
  const art = audioArtifact(scene, v, `sfx.${id}`, `Sound effect ${id}`);
  if (isRefusal(art)) return art;
  const fx: Sfx = { id, artifact: art.artifact.id, startMs: v.startMs, gainDb, ...(v.durMs !== undefined ? { durMs: v.durMs } : {}), ...(v.anchor ? { anchor: v.anchor } : {}) };
  return editScene(spec, scene.id, (s) => {
    const changes: Change[] = [];
    if (art.attach) {
      s.artifacts = [...(s.artifacts ?? []), art.artifact];
      changes.push({ kind: 'artifact.attach', sceneId: s.id, field: `artifacts.${art.artifact.id}`, to: art.artifact, note: `attached audio "${art.artifact.title}"` });
    }
    s.sfx = [...(s.sfx ?? []), fx];
    changes.push({ kind: 'sfx.add', sceneId: s.id, field: `sfx.${id}`, to: fx, note: `${art.artifact.title} at ${fx.startMs} ms${fx.anchor ? ` (on ${fx.anchor.layerId}.${fx.anchor.event})` : ''}, ${fx.gainDb} dB` });
    return changes;
  });
}

function sfxPlaceProblem(scene: Scene, startMs: number, anchor: Sfx['anchor'] | null | undefined): Refusal | null {
  if (startMs >= scene.durMs) return refuse('WINDOW_OUT_OF_SCENE', `A sound effect at ${startMs} ms does not start inside scene ${scene.id} (0..${scene.durMs - 1} ms).`, { sceneId: scene.id, startMs, durMs: scene.durMs });
  if (anchor) {
    const layer = findLayer(scene, anchor.layerId);
    if (isRefusal(layer)) return layer;
  }
  return null;
}

export const SfxSetArgs = z.object({
  sceneId,
  sfxId: idArg,
  patch: z
    .object({
      startMs: z.number().int().min(0).optional(),
      gainDb: z.number().optional(),
      durMs: SfxSchema.shape.durMs,
      /** Another audio artifact of the scene. */
      artifact: idArg.optional(),
      /** null takes the anchor off: the effect plays at startMs. */
      anchor: AnchorArgs.nullable().optional(),
    })
    .refine((p) => Object.keys(p).length > 0, { message: 'name at least one field' }),
});

export function sfxSet(spec: FilmSpec, args: z.input<typeof SfxSetArgs>, opts: WriteOpts): OpResult {
  const stale = checkDraft(spec, opts);
  if (stale) return stale;
  const a = parseArgs(SfxSetArgs, args);
  if (!a.ok) return a;
  const scene = findScene(spec, a.value.sceneId);
  if (isRefusal(scene)) return scene;
  const fx = (scene.sfx ?? []).find((x) => x.id === a.value.sfxId);
  if (!fx) return refuse('SFX_UNKNOWN', `Scene ${scene.id} has no sound effect "${a.value.sfxId}". Effects: ${(scene.sfx ?? []).map((x) => x.id).join(', ') || '(none)'}.`, { sceneId: scene.id, sfxId: a.value.sfxId });
  const p = a.value.patch;
  const merged: Sfx = { ...fx };
  if (p.startMs !== undefined) merged.startMs = p.startMs;
  if (p.gainDb !== undefined) merged.gainDb = roundTo(p.gainDb, 0.1);
  if (p.durMs !== undefined) merged.durMs = p.durMs;
  if (p.artifact !== undefined) merged.artifact = p.artifact;
  if (p.anchor === null) delete merged.anchor;
  else if (p.anchor !== undefined) merged.anchor = p.anchor;
  const placed = sfxPlaceProblem(scene, merged.startMs, merged.anchor);
  if (placed) return placed;
  const g = gainProblem(`Sound effect ${fx.id}`, merged.gainDb);
  if (g) return g;
  if (p.artifact !== undefined) {
    const art = audioArtifact(scene, { artifact: p.artifact }, '', '');
    if (isRefusal(art)) return art;
  }
  const changes: Change[] = [];
  for (const key of ['startMs', 'gainDb', 'durMs', 'artifact', 'anchor'] as const) {
    if (JSON.stringify(fx[key]) !== JSON.stringify(merged[key])) changes.push({ kind: 'sfx.set', sceneId: scene.id, field: `sfx.${fx.id}.${key}`, from: fx[key] ?? null, to: merged[key] ?? null });
  }
  if (changes.length === 0) return commit(spec, spec, []);
  return editScene(spec, scene.id, (s) => {
    s.sfx = s.sfx!.map((x) => (x.id === fx.id ? merged : x));
    if (p.artifact !== undefined && p.artifact !== fx.artifact) dropIfUnused(s, fx.artifact, changes);
    return changes;
  });
}

export const SfxRemoveArgs = z.object({ sceneId, sfxId: idArg, keepArtifact: z.boolean().optional() });

export function sfxRemove(spec: FilmSpec, args: z.input<typeof SfxRemoveArgs>, opts: WriteOpts): OpResult {
  const stale = checkDraft(spec, opts);
  if (stale) return stale;
  const a = parseArgs(SfxRemoveArgs, args);
  if (!a.ok) return a;
  const scene = findScene(spec, a.value.sceneId);
  if (isRefusal(scene)) return scene;
  const fx = (scene.sfx ?? []).find((x) => x.id === a.value.sfxId);
  if (!fx) return refuse('SFX_UNKNOWN', `Scene ${scene.id} has no sound effect "${a.value.sfxId}". Effects: ${(scene.sfx ?? []).map((x) => x.id).join(', ') || '(none)'}.`, { sceneId: scene.id, sfxId: a.value.sfxId });
  return editScene(spec, scene.id, (s) => {
    s.sfx = s.sfx!.filter((x) => x.id !== fx.id);
    if (s.sfx.length === 0) delete s.sfx;
    const changes: Change[] = [{ kind: 'sfx.remove', sceneId: s.id, field: `sfx.${fx.id}`, from: fx }];
    if (!a.value.keepArtifact) dropIfUnused(s, fx.artifact, changes);
    return changes;
  });
}

// -- layerAudioSet ------------------------------------------------------------------------------------
export const LayerAudioSetArgs = z
  .object({ sceneId, layerId: idArg, gainDb: z.number().optional(), muted: z.boolean().optional() })
  .refine((a) => a.gainDb !== undefined || a.muted !== undefined, { message: 'give gainDb or muted' });

/** How loud a video layer's own sound plays in the mix, or whether it is muted. */
export function layerAudioSet(spec: FilmSpec, args: z.input<typeof LayerAudioSetArgs>, opts: WriteOpts): OpResult {
  const stale = checkDraft(spec, opts);
  if (stale) return stale;
  const a = parseArgs(LayerAudioSetArgs, args);
  if (!a.ok) return a;
  const scene = findScene(spec, a.value.sceneId);
  if (isRefusal(scene)) return scene;
  const layer = findLayer(scene, a.value.layerId);
  if (isRefusal(layer)) return layer;
  if (layer.kind !== 'video') return refuse('NOT_VIDEO', `Layer ${layer.id} is a ${layer.kind} layer; only a video layer has a sound of its own.`, { layerId: layer.id, kind: layer.kind });
  const gainDb = roundTo(a.value.gainDb ?? layer.audio?.gainDb ?? 0, 0.1);
  const g = gainProblem(`Layer ${layer.id}`, gainDb);
  if (g) return g;
  const muted = a.value.muted ?? layer.audio?.muted ?? false;
  const audio = { gainDb, ...(muted ? { muted: true } : {}) };
  const now = layer.audio ?? { gainDb: 0 };
  if (JSON.stringify(now) === JSON.stringify(audio)) return commit(spec, spec, []);
  return editScene(spec, scene.id, (s) => {
    const l = s.layers.find((x) => x.id === layer.id)!;
    if (gainDb === 0 && !muted) delete l.audio;
    else l.audio = audio;
    return [{ kind: 'layer.set', sceneId: s.id, layerId: l.id, field: 'audio', from: layer.audio ?? null, to: l.audio ?? null, note: muted ? 'its sound is muted' : `its sound plays at ${gainDb} dB` }];
  });
}

// -- audioRead ----------------------------------------------------------------------------------------
export const AudioReadArgs = z.object({
  /** Language of the voice; default the film's first. */
  lang: langArg.optional(),
});

export type TakeState = 'ok' | 'missing' | 'stale' | 'too-long';

export interface SentenceSound {
  sceneId: string;
  sentenceId: string;
  lang: string;
  text: string;
  windowMs: number;
  /**
   * ok · missing (no take in this language) · stale (the picked take reads other words) · too-long (it outlasts the window). Under
   * a scene take (`scope: 'scene'`) the state is the scene take's, and too-long means it runs past the scene and its pause.
   */
  state: TakeState;
  pick: string | null;
  /** 'scene': the scene's own take plays here; `takes` are the sentence's takes, silent while it is there. */
  scope?: 'scene';
  takes: Array<{ id: string; durMs: number; picked: boolean; stale: boolean; adapter: string; voice?: string; artifact: string; at?: string }>;
}

/** The takes of a whole scene in one language. */
export interface SceneSound {
  sceneId: string;
  lang: string;
  state: Exclude<TakeState, 'missing'>;
  pick: string;
  /** How far the picked take runs past the end of the scene and its pause, ms (0: it fits). */
  overMs: number;
  takes: Array<{ id: string; durMs: number; speechStartMs: number; atMs: number; marks: number; picked: boolean; stale: boolean; adapter: string; voice?: string; artifact: string; at?: string }>;
}

export interface AudioReadResult {
  ok: true;
  draftVersion: number;
  lang: string;
  timeline: AudioTimeline;
  sentences: SentenceSound[];
  /** Scenes with a take of their own in `lang`. */
  scenes: SceneSound[];
}

/** Read op: the film's sound in `lang` and the state of every sentence's takes. Parked scenes are left out, like the timeline does. */
export function audioRead(spec: FilmSpec, args: z.input<typeof AudioReadArgs>): AudioReadResult | Refusal {
  const a = parseArgs(AudioReadArgs, args ?? {});
  if (!a.ok) return a;
  const lang = a.value.lang ?? spec.languages[0]!;
  const bad = knownLang(spec, lang);
  if (bad) return bad;
  return { ok: true, draftVersion: spec.draft.version, lang, timeline: audioTimeline(spec, lang), sentences: sentenceSounds(spec, lang), scenes: sceneSounds(spec, lang) };
}

/** The scene takes of the played scenes in `lang`. */
export function sceneSounds(spec: FilmSpec, lang: string): SceneSound[] {
  const out: SceneSound[] = [];
  for (const span of sceneSpans(spec)) {
    const scene = spec.scenes[span.index]!;
    const picked = pickedSceneTake(scene, lang);
    if (!picked) continue;
    const overMs = Math.max(0, sceneTakeAt(scene, picked) + picked.durMs - (span.pauseEndMs - span.startMs));
    const takes = scene.voice![lang]!.takes.map((t) => ({
      id: t.id, durMs: t.durMs, speechStartMs: t.speechStartMs, atMs: sceneTakeAt(scene, t), marks: t.marks?.length ?? 0, picked: t.id === picked.id,
      stale: sceneTakeStale(scene, lang, t), adapter: t.made.adapter, ...(t.made.voice ? { voice: t.made.voice } : {}), artifact: t.artifact, ...(t.made.at ? { at: t.made.at } : {}),
    }));
    out.push({ sceneId: scene.id, lang, state: sceneTakeStale(scene, lang, picked) ? 'stale' : overMs > 0 ? 'too-long' : 'ok', pick: picked.id, overMs, takes });
  }
  return out;
}

/** The take state of every sentence of the played scenes in `lang`: what the voice gates judge and the studio lists. */
export function sentenceSounds(spec: FilmSpec, lang: string): SentenceSound[] {
  const out: SentenceSound[] = [];
  const whole = new Map(sceneSounds(spec, lang).map((x) => [x.sceneId, x]));
  for (const scene of spec.scenes) {
    if (scene.parked) continue;
    const over = whole.get(scene.id);
    for (const s of scene.sentences) {
      const picked = over ? undefined : pickedTake(s, lang);
      const takes = (s.voice?.[lang]?.takes ?? []).map((t) => ({
        id: t.id, durMs: t.durMs, picked: t.id === picked?.id, stale: takeStale(s, lang, t), adapter: t.made.adapter,
        ...(t.made.voice ? { voice: t.made.voice } : {}), artifact: t.artifact, ...(t.made.at ? { at: t.made.at } : {}),
      }));
      const windowMs = s.endMs - s.startMs;
      if (over) {
        out.push({ sceneId: scene.id, sentenceId: s.id, lang, text: s.text[lang] ?? '', windowMs, state: over.state, pick: over.pick, scope: 'scene', takes });
        continue;
      }
      const state: TakeState = !picked ? 'missing' : takeStale(s, lang, picked) ? 'stale' : picked.durMs > windowMs ? 'too-long' : 'ok';
      out.push({ sceneId: scene.id, sentenceId: s.id, lang, text: s.text[lang] ?? '', windowMs, state, pick: picked?.id ?? null, takes });
    }
  }
  return out;
}
