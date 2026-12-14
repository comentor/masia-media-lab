/**
 * Sound ops: the voice takes of a sentence (add, pick, remove), the sound effects of a scene (add, set, remove), the sound of a
 * video layer (layerAudioSet), and `audioRead`, which hands back the film's `audioTimeline` with the state of every take.
 *
 * A take and an effect name an `audio` artifact of their scene. Given a `src` instead, the op attaches the artifact itself (and a
 * remove detaches it again when nothing else uses it); the file stays where it is. Every write is gated like the layer ops: it may
 * not add a validation error to its scene.
 */
import { z } from 'zod';
import { ArtifactSchema, LIMITS, SfxSchema, VoiceTakeMadeSchema, VoiceTakeSchema, type Artifact, type FilmSpec, type Scene, type Sentence, type Sfx, type VoiceTake } from '../schema.ts';
import { audioTimeline, pickedTake, takeStale, textHashOf, type AudioTimeline } from '../sound.ts';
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
  sentenceId: z.string().min(1),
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
    /** Who made it; `textHash` defaults to the hash of the sentence's text now (the take reads the words it has). */
    made: VoiceTakeMadeSchema.extend({ textHash: VoiceTakeMadeSchema.shape.textHash.optional() }),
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

// -- voiceTakePick ------------------------------------------------------------------------------------
export const VoiceTakePickArgs = z.object({ sceneId, sentenceId: z.string().min(1), lang: langArg, takeId: idArg });

export function voiceTakePick(spec: FilmSpec, args: z.input<typeof VoiceTakePickArgs>, opts: WriteOpts): OpResult {
  const stale = checkDraft(spec, opts);
  if (stale) return stale;
  const a = parseArgs(VoiceTakePickArgs, args);
  if (!a.ok) return a;
  const v = a.value;
  const found = takeOf(spec, v.sceneId, v.sentenceId, v.lang, v.takeId);
  if (isRefusal(found)) return found;
  const { scene, sentence } = found;
  const before = sentence.voice![v.lang]!.pick;
  if (before === v.takeId) return commit(spec, spec, []);
  return editScene(spec, scene.id, (s) => {
    s.sentences.find((x) => x.id === sentence.id)!.voice![v.lang]!.pick = v.takeId;
    return [{ kind: 'take.pick', sceneId: s.id, field: `${sentence.id}.voice.${v.lang}.pick`, from: before ?? null, to: v.takeId }];
  });
}

function takeOf(spec: FilmSpec, sId: string, sentenceId: string, lang: string, takeId: string): { scene: Scene; sentence: Sentence; take: VoiceTake } | Refusal {
  const scene = findScene(spec, sId);
  if (isRefusal(scene)) return scene;
  const sentence = findSentence(scene, sentenceId);
  if (isRefusal(sentence)) return sentence;
  const badLang = knownLang(spec, lang);
  if (badLang) return badLang;
  const takes = sentence.voice?.[lang]?.takes ?? [];
  const take = takes.find((t) => t.id === takeId);
  if (!take) return refuse('TAKE_UNKNOWN', `Sentence ${sentence.id} has no "${lang}" take "${takeId}". Takes: ${takes.map((t) => t.id).join(', ') || '(none)'}.`, { sceneId: scene.id, sentenceId, lang, takeId });
  return { scene, sentence, take };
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
  const { scene, sentence, take } = found;
  return editScene(spec, scene.id, (s) => {
    const target = s.sentences.find((x) => x.id === sentence.id)!;
    const entry = target.voice![v.lang]!;
    const wasPicked = pickedTake(target, v.lang)?.id === take.id;
    entry.takes = entry.takes.filter((t) => t.id !== take.id);
    let note = 'no take left in this language';
    if (entry.takes.length === 0) {
      delete target.voice![v.lang];
      if (Object.keys(target.voice!).length === 0) delete target.voice;
    } else if (wasPicked) {
      entry.pick = entry.takes[entry.takes.length - 1]!.id;
      note = `take ${entry.pick} is picked now`;
    } else note = `take ${pickedTake(target, v.lang)!.id} stays picked`;
    const changes: Change[] = [{ kind: 'take.remove', sceneId: s.id, field: `${sentence.id}.voice.${v.lang}.${take.id}`, from: { durMs: take.durMs, artifact: take.artifact }, note }];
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
  /** ok · missing (no take in this language) · stale (the picked take reads other words) · too-long (it outlasts the window). */
  state: TakeState;
  pick: string | null;
  takes: Array<{ id: string; durMs: number; picked: boolean; stale: boolean; adapter: string; voice?: string; artifact: string }>;
}

export interface AudioReadResult {
  ok: true;
  draftVersion: number;
  lang: string;
  timeline: AudioTimeline;
  sentences: SentenceSound[];
}

/** Read op: the film's sound in `lang` and the state of every sentence's takes. Parked scenes are left out, like the timeline does. */
export function audioRead(spec: FilmSpec, args: z.input<typeof AudioReadArgs>): AudioReadResult | Refusal {
  const a = parseArgs(AudioReadArgs, args ?? {});
  if (!a.ok) return a;
  const lang = a.value.lang ?? spec.languages[0]!;
  const bad = knownLang(spec, lang);
  if (bad) return bad;
  return { ok: true, draftVersion: spec.draft.version, lang, timeline: audioTimeline(spec, lang), sentences: sentenceSounds(spec, lang) };
}

/** The take state of every sentence of the played scenes in `lang`: what the voice gates judge and the studio lists. */
export function sentenceSounds(spec: FilmSpec, lang: string): SentenceSound[] {
  const out: SentenceSound[] = [];
  for (const scene of spec.scenes) {
    if (scene.parked) continue;
    for (const s of scene.sentences) {
      const picked = pickedTake(s, lang);
      const takes = (s.voice?.[lang]?.takes ?? []).map((t) => ({
        id: t.id, durMs: t.durMs, picked: t.id === picked?.id, stale: takeStale(s, lang, t), adapter: t.made.adapter,
        ...(t.made.voice ? { voice: t.made.voice } : {}), artifact: t.artifact,
      }));
      const windowMs = s.endMs - s.startMs;
      const state: TakeState = !picked ? 'missing' : takeStale(s, lang, picked) ? 'stale' : picked.durMs > windowMs ? 'too-long' : 'ok';
      out.push({ sceneId: scene.id, sentenceId: s.id, lang, text: s.text[lang] ?? '', windowMs, state, pick: picked?.id ?? null, takes });
    }
  }
  return out;
}
