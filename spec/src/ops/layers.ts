/**
 * Picture and layer ops: framePlace, frameShelve, frameRestore, frameRetime (the production "frame" tools),
 * plus layerAdd / layerSet / layerRemove for text and procedural layers, and sentencesSet for the narration.
 *
 * Window rule shared by all of them: a layer lives inside its scene (0 <= startMs < endMs <= durMs).
 * Ops refuse a window outside the scene; they never silently clamp what a person typed.
 */
import { z } from 'zod';
import { BlendSchema, FitSchema, LIMITS, LayerSchema, SentenceSchema, VideoSegmentSchema, type FilmSpec, type Layer, type Scene } from '../schema.ts';
import { isGeneratorId } from '../generators.ts';
import { engineCrossProblems, engineParamProblem } from '../engines.ts';
import { videoMaxRate } from '../video.ts';
import { checkDraft, clone, commit, parseArgs, refuse, roundTo, type Change, type OpResult, type Refusal, type WriteOpts } from './result.ts';
import { findLayer, findScene, isRefusal, narrationWindow, nextLayerId, sceneErrorsAdded } from './util.ts';

const sceneId = z.string().min(1);
const layerId = LayerSchema.shape.id;
const ms = z.number().int().min(0);
const z3 = z.number().min(LIMITS.layerZ.min).max(LIMITS.layerZ.max);

const PlaceSchema = z.enum(['top', 'bottom']);

function windowProblem(scene: Scene, startMs: number, endMs: number): Refusal | null {
  if (!(startMs < endMs) || endMs > scene.durMs) {
    return refuse('WINDOW_OUT_OF_SCENE', `Window ${startMs}..${endMs} ms does not fit scene ${scene.id} (0..${scene.durMs} ms, start before end).`, { sceneId: scene.id, startMs, endMs, durMs: scene.durMs });
  }
  return null;
}

const idTaken = (scene: Scene, id: string): boolean => scene.layers.some((l) => l.id === id) || scene.shelf.some((r) => r.id === id);

/** Edit one scene of a clone, then gate the result: the edit may not add validation errors to that scene. */
function editScene(
  spec: FilmSpec,
  id: string,
  gateCode: 'LAYER_ILLEGAL' | 'CUES_ILLEGAL',
  fn: (scene: Scene) => Change[] | Refusal,
): OpResult {
  const next = clone(spec);
  const scene = next.scenes.find((s) => s.id === id)!;
  const out = fn(scene);
  if (!Array.isArray(out)) return out;
  if (out.length === 0) return commit(spec, spec, []);
  const added = sceneErrorsAdded(spec, next, id);
  if (added.length > 0) {
    return refuse(gateCode, `That edit would leave scene ${id} invalid: ${added.map((p) => p.message).join('; ')}.`, { problems: added.map((p) => ({ kind: p.kind, path: p.path, message: p.message })) });
  }
  return commit(spec, next, out);
}

// -- framePlace -----------------------------------------------------------------------------------
export const FramePlaceArgs = z.object({
  sceneId,
  src: z.string().min(1),
  kind: z.enum(['image', 'video']),
  /** Default: img1, img2... / vid1, vid2... */
  layerId: layerId.optional(),
  startMs: ms.optional(),
  endMs: ms.optional(),
  z: z3.optional(),
  opacity: z.number().min(0).max(1).optional(),
  fit: FitSchema.optional(),
  blend: BlendSchema.optional(),
  at: PlaceSchema.optional(),
});

/** Put a picture on the scene's timeline. Defaults: the whole scene, focal plane, opaque, cover, on top. */
export function framePlace(spec: FilmSpec, args: z.input<typeof FramePlaceArgs>, opts: WriteOpts): OpResult {
  const stale = checkDraft(spec, opts);
  if (stale) return stale;
  const a = parseArgs(FramePlaceArgs, args);
  if (!a.ok) return a;
  const v = a.value;
  const found = findScene(spec, v.sceneId);
  if (isRefusal(found)) return found;
  const startMs = v.startMs ?? 0;
  const endMs = v.endMs ?? found.durMs;
  const bad = windowProblem(found, startMs, endMs);
  if (bad) return bad;
  const id = v.layerId ?? nextLayerId(found, v.kind === 'video' ? 'vid' : 'img');
  if (idTaken(found, id)) return refuse('ID_TAKEN', `Scene ${found.id} already has a layer or shelved picture "${id}".`, { sceneId: found.id, id });
  return editScene(spec, v.sceneId, 'LAYER_ILLEGAL', (scene) => {
    const layer: Layer = {
      id, kind: v.kind, src: v.src, startMs, endMs, z: v.z ?? 0, opacity: v.opacity ?? 1, fit: v.fit ?? 'cover',
      ...(v.blend ? { blend: v.blend } : {}),
      ...(v.kind === 'video' ? { video: { rate: 1 } } : {}),
    };
    if ((v.at ?? 'top') === 'top') scene.layers.push(layer);
    else scene.layers.unshift(layer);
    return [{ kind: 'layer.add', sceneId: scene.id, layerId: id, to: { kind: v.kind, src: v.src, startMs, endMs }, note: `placed on ${v.at ?? 'top'}` }];
  });
}

// -- frameShelve / frameRestore --------------------------------------------------------------------
export const FrameShelveArgs = z.object({ sceneId, layerId });

/** Take a picture off the timeline and keep it on the scene's shelf. Its window, depth and opacity are not kept. */
export function frameShelve(spec: FilmSpec, args: z.input<typeof FrameShelveArgs>, opts: WriteOpts): OpResult {
  const stale = checkDraft(spec, opts);
  if (stale) return stale;
  const a = parseArgs(FrameShelveArgs, args);
  if (!a.ok) return a;
  const scene = findScene(spec, a.value.sceneId);
  if (isRefusal(scene)) return scene;
  const layer = findLayer(scene, a.value.layerId);
  if (isRefusal(layer)) return layer;
  if ((layer.kind !== 'image' && layer.kind !== 'video') || !layer.src) {
    return refuse('NOT_PICTURE', `Layer ${layer.id} is a ${layer.kind} layer. Only images and videos can be shelved; remove it with layerRemove instead.`, { layerId: layer.id, kind: layer.kind });
  }
  return editScene(spec, scene.id, 'LAYER_ILLEGAL', (s) => {
    const at = s.layers.findIndex((l) => l.id === layer.id);
    const [taken] = s.layers.splice(at, 1);
    s.shelf.push({
      id: taken!.id, kind: taken!.kind as 'image' | 'video', src: taken!.src!,
      ...(taken!.fit ? { fit: taken!.fit } : {}),
      ...(taken!.video ? { video: taken!.video } : {}),
    });
    return [{ kind: 'layer.shelve', sceneId: s.id, layerId: layer.id, from: { startMs: layer.startMs, endMs: layer.endMs, z: layer.z } }];
  });
}

export const FrameRestoreArgs = z.object({
  sceneId,
  /** Id of the shelved picture. */
  id: layerId,
  startMs: ms.optional(),
  endMs: ms.optional(),
  z: z3.optional(),
  opacity: z.number().min(0).max(1).optional(),
  at: PlaceSchema.optional(),
});

/** Put a shelved picture back on the timeline (whole scene, focal plane, opaque, on top unless told otherwise). */
export function frameRestore(spec: FilmSpec, args: z.input<typeof FrameRestoreArgs>, opts: WriteOpts): OpResult {
  const stale = checkDraft(spec, opts);
  if (stale) return stale;
  const a = parseArgs(FrameRestoreArgs, args);
  if (!a.ok) return a;
  const v = a.value;
  const scene = findScene(spec, v.sceneId);
  if (isRefusal(scene)) return scene;
  if (scene.shelf.length === 0) return refuse('SHELF_EMPTY', `Scene ${scene.id} has nothing on its shelf.`, { sceneId: scene.id });
  const ref = scene.shelf.find((r) => r.id === v.id);
  if (!ref) return refuse('LAYER_UNKNOWN', `Scene ${scene.id} has no shelved picture "${v.id}". On the shelf: ${scene.shelf.map((r) => r.id).join(', ')}.`, { sceneId: scene.id, id: v.id });
  if (scene.layers.some((l) => l.id === v.id)) return refuse('ID_TAKEN', `Scene ${scene.id} already has a layer "${v.id}"; restoring would make two. Rename or remove one first.`, { sceneId: scene.id, id: v.id });
  const startMs = v.startMs ?? 0;
  const endMs = v.endMs ?? scene.durMs;
  const bad = windowProblem(scene, startMs, endMs);
  if (bad) return bad;
  return editScene(spec, scene.id, 'LAYER_ILLEGAL', (s) => {
    const i = s.shelf.findIndex((r) => r.id === v.id);
    const [r] = s.shelf.splice(i, 1);
    const layer: Layer = {
      id: r!.id, kind: r!.kind, src: r!.src, startMs, endMs, z: v.z ?? 0, opacity: v.opacity ?? 1, fit: r!.fit ?? 'cover',
      ...(r!.video ? { video: r!.video } : {}),
    };
    if ((v.at ?? 'top') === 'top') s.layers.push(layer);
    else s.layers.unshift(layer);
    return [{ kind: 'layer.restore', sceneId: s.id, layerId: layer.id, to: { startMs, endMs } }];
  });
}

// -- frameRetime ----------------------------------------------------------------------------------
export const FrameRetimeArgs = z.object({
  sceneId,
  layerId,
  /** Constant playback rate, 0.25..2. */
  rate: z.number().positive().optional(),
  /** Piecewise speed: source ranges, ascending and not overlapping, each at its own rate. */
  segments: z.array(VideoSegmentSchema).min(1).optional(),
  /** Pick the constant rate that makes the clip last until the end of the narration. Needs sourceDurationMs. */
  fitToVoice: z.boolean().optional(),
  /** Length of the source file in ms (the spec stores no media metadata). */
  sourceDurationMs: z.number().int().positive().optional(),
});

/** Change how a video layer plays: one of `rate`, `segments`, or `fitToVoice`. */
export function frameRetime(spec: FilmSpec, args: z.input<typeof FrameRetimeArgs>, opts: WriteOpts): OpResult {
  const stale = checkDraft(spec, opts);
  if (stale) return stale;
  const a = parseArgs(FrameRetimeArgs, args);
  if (!a.ok) return a;
  const v = a.value;
  const modes = [v.rate !== undefined, v.segments !== undefined, v.fitToVoice === true].filter(Boolean).length;
  if (modes !== 1) return refuse('BAD_ARGS', 'Give exactly one of rate, segments or fitToVoice.', { given: modes });
  const scene = findScene(spec, v.sceneId);
  if (isRefusal(scene)) return scene;
  const layer = findLayer(scene, v.layerId);
  if (isRefusal(layer)) return layer;
  if (layer.kind !== 'video') return refuse('NOT_VIDEO', `Layer ${layer.id} is a ${layer.kind} layer; only video layers can be retimed.`, { layerId: layer.id, kind: layer.kind });
  const { min, max } = LIMITS.rate;
  const outOfRange = (rate: number): Refusal =>
    refuse('RETIME_OUT_OF_RANGE', `A rate of ${rate} is outside ${min}..${max}: slower looks frozen, faster visibly rushes. Trim the clip or change the layer window instead.`, { rate, min, max });

  let video: NonNullable<Layer['video']>;
  let endMs = layer.endMs;
  if (v.rate !== undefined) {
    if (v.rate < min || v.rate > max) return outOfRange(v.rate);
    video = { rate: roundTo(v.rate, 0.001), ...(layer.video?.inMs !== undefined ? { inMs: layer.video.inMs } : {}) };
  } else if (v.segments) {
    for (let i = 0; i < v.segments.length; i += 1) {
      const s = v.segments[i]!;
      if (s.toMs <= s.fromMs) return refuse('BAD_ARGS', `Segment ${i} ends (${s.toMs}) at or before it starts (${s.fromMs}).`, { segment: i });
      if (i > 0 && s.fromMs < v.segments[i - 1]!.toMs) return refuse('BAD_ARGS', `Segment ${i} starts before segment ${i - 1} ends: source ranges may not overlap.`, { segment: i });
      if (s.rate < min || s.rate > max) return outOfRange(s.rate);
    }
    video = { rate: layer.video?.rate ?? 1, segments: v.segments.map((s) => ({ ...s, rate: roundTo(s.rate, 0.001) })) };
  } else {
    if (v.sourceDurationMs === undefined) return refuse('SOURCE_DURATION_REQUIRED', 'fitToVoice needs sourceDurationMs: the spec does not store how long the media file is.');
    const voice = narrationWindow(scene);
    if (!voice) return refuse('NO_NARRATION', `Scene ${scene.id} has no narration to fit the video to.`, { sceneId: scene.id });
    const playMs = voice.endMs - layer.startMs;
    if (playMs <= 0) return refuse('RETIME_OUT_OF_RANGE', `The narration ends at ${voice.endMs} ms, before the layer starts (${layer.startMs} ms).`, { narrationEndMs: voice.endMs, layerStartMs: layer.startMs });
    const sourceMs = v.sourceDurationMs - (layer.video?.inMs ?? 0);
    if (sourceMs <= 0) return refuse('RETIME_OUT_OF_RANGE', `The layer starts ${layer.video?.inMs} ms into a ${v.sourceDurationMs} ms file: nothing left to play.`, { sourceDurationMs: v.sourceDurationMs });
    const rate = roundTo(sourceMs / playMs, 0.001);
    if (rate < min || rate > max) return outOfRange(rate);
    video = { rate, ...(layer.video?.inMs !== undefined ? { inMs: layer.video.inMs } : {}) };
    endMs = voice.endMs;
  }
  if (JSON.stringify(video) === JSON.stringify(layer.video) && endMs === layer.endMs) return commit(spec, spec, []);
  return editScene(spec, scene.id, 'LAYER_ILLEGAL', (s) => {
    const l = s.layers.find((x) => x.id === layer.id)!;
    l.video = video;
    l.endMs = endMs;
    const fast = videoMaxRate(video);
    return [{
      kind: 'layer.retime', sceneId: s.id, layerId: l.id, from: layer.video, to: video,
      note: `${v.fitToVoice ? 'fitted to the voice, ' : ''}${video.segments ? `${video.segments.length} segment(s)` : `rate ${video.rate}`}, fastest ${fast}x, window ends at ${endMs} ms`,
    }];
  });
}

// -- layerAdd / layerSet / layerRemove ---------------------------------------------------------------
export const LayerAddArgs = z.object({
  sceneId,
  layer: LayerSchema.extend({ id: layerId.optional(), z: z.number().optional(), opacity: z.number().optional() }),
  at: PlaceSchema.optional(),
});

/** Add any kind of layer (text, procedural, image, video). A generator id and its params are checked. */
export function layerAdd(spec: FilmSpec, args: z.input<typeof LayerAddArgs>, opts: WriteOpts): OpResult {
  const stale = checkDraft(spec, opts);
  if (stale) return stale;
  const a = parseArgs(LayerAddArgs, args);
  if (!a.ok) return a;
  const scene = findScene(spec, a.value.sceneId);
  if (isRefusal(scene)) return scene;
  const raw = a.value.layer;
  const bad = windowProblem(scene, raw.startMs, raw.endMs);
  if (bad) return bad;
  const id = raw.id ?? nextLayerId(scene, raw.kind === 'procedural' ? 'gen' : raw.kind === 'text' ? 'txt' : raw.kind === 'video' ? 'vid' : 'img');
  if (idTaken(scene, id)) return refuse('ID_TAKEN', `Scene ${scene.id} already has a layer or shelved picture "${id}".`, { sceneId: scene.id, id });
  const layer: Layer = { ...raw, id, z: raw.z ?? 0, opacity: raw.opacity ?? 1 };
  const problem = layerProblem(layer);
  if (problem) return problem;
  return editScene(spec, scene.id, 'LAYER_ILLEGAL', (s) => {
    if ((a.value.at ?? 'top') === 'top') s.layers.push(layer);
    else s.layers.unshift(layer);
    return [{ kind: 'layer.add', sceneId: s.id, layerId: id, to: { kind: layer.kind, startMs: layer.startMs, endMs: layer.endMs } }];
  });
}

function layerProblem(layer: Layer): Refusal | null {
  if (layer.z < LIMITS.layerZ.min || layer.z > LIMITS.layerZ.max) return refuse('LAYER_ILLEGAL', `z ${layer.z} is outside ${LIMITS.layerZ.min}..${LIMITS.layerZ.max}.`, { z: layer.z });
  if (layer.opacity < 0 || layer.opacity > 1) return refuse('LAYER_ILLEGAL', `opacity ${layer.opacity} is outside 0..1.`, { opacity: layer.opacity });
  if (layer.kind === 'procedural') {
    if (!layer.generator || !isGeneratorId(layer.generator)) return refuse('LAYER_ILLEGAL', `Unknown generator "${layer.generator ?? ''}".`, { generator: layer.generator });
    for (const [name, value] of Object.entries(layer.params ?? {})) {
      const p = engineParamProblem(layer.generator, name, value);
      if (p?.severity === 'error') return refuse('LAYER_ILLEGAL', p.message, { param: name });
    }
    const together = engineCrossProblems(layer.generator, layer.params).find((p) => p.severity === 'error');
    if (together) return refuse('LAYER_ILLEGAL', together.message, { generator: layer.generator });
  }
  return null;
}

export const LayerSetArgs = z.object({
  sceneId,
  layerId,
  patch: LayerSchema.omit({ id: true, kind: true }).partial(),
});

/** Change fields of one layer. Only the fields in `patch` are touched; params and text are replaced whole. */
export function layerSet(spec: FilmSpec, args: z.input<typeof LayerSetArgs>, opts: WriteOpts): OpResult {
  const stale = checkDraft(spec, opts);
  if (stale) return stale;
  const a = parseArgs(LayerSetArgs, args);
  if (!a.ok) return a;
  const scene = findScene(spec, a.value.sceneId);
  if (isRefusal(scene)) return scene;
  const layer = findLayer(scene, a.value.layerId);
  if (isRefusal(layer)) return layer;
  const patch = a.value.patch;
  const merged: Layer = { ...layer, ...patch };
  // a layer that is not parked has no `parked` at all: unparking takes the field away
  if (patch.parked === false) delete merged.parked;
  const bad = windowProblem(scene, merged.startMs, merged.endMs);
  if (bad) return bad;
  const problem = layerProblem(merged);
  if (problem) return problem;
  const changes: Change[] = [];
  for (const key of Object.keys(patch) as Array<keyof typeof patch>) {
    if (key === 'parked' ? (layer.parked ?? false) === patch.parked : JSON.stringify(layer[key]) === JSON.stringify(patch[key])) continue;
    changes.push({ kind: 'layer.set', sceneId: scene.id, layerId: layer.id, field: key, from: layer[key], to: patch[key] });
  }
  if (changes.length === 0) return commit(spec, spec, []);
  return editScene(spec, scene.id, 'LAYER_ILLEGAL', (s) => {
    const i = s.layers.findIndex((l) => l.id === layer.id);
    s.layers[i] = merged;
    return changes;
  });
}

export const LayerRemoveArgs = z.object({ sceneId, layerId });

export function layerRemove(spec: FilmSpec, args: z.input<typeof LayerRemoveArgs>, opts: WriteOpts): OpResult {
  const stale = checkDraft(spec, opts);
  if (stale) return stale;
  const a = parseArgs(LayerRemoveArgs, args);
  if (!a.ok) return a;
  const scene = findScene(spec, a.value.sceneId);
  if (isRefusal(scene)) return scene;
  const layer = findLayer(scene, a.value.layerId);
  if (isRefusal(layer)) return layer;
  return editScene(spec, scene.id, 'LAYER_ILLEGAL', (s) => {
    s.layers.splice(s.layers.findIndex((l) => l.id === layer.id), 1);
    return [{ kind: 'layer.remove', sceneId: s.id, layerId: layer.id, from: { kind: layer.kind, startMs: layer.startMs, endMs: layer.endMs } }];
  });
}

// -- sentencesSet ---------------------------------------------------------------------------------
export const SentencesSetArgs = z.object({ sceneId, sentences: z.array(SentenceSchema) });

/**
 * Replace a scene's narration cues. They must be inside the scene, in order, not overlapping, and in the
 * film's languages (the same rules validate() applies); otherwise CUES_ILLEGAL and nothing changes.
 */
export function sentencesSet(spec: FilmSpec, args: z.input<typeof SentencesSetArgs>, opts: WriteOpts): OpResult {
  const stale = checkDraft(spec, opts);
  if (stale) return stale;
  const a = parseArgs(SentencesSetArgs, args);
  if (!a.ok) return a;
  const scene = findScene(spec, a.value.sceneId);
  if (isRefusal(scene)) return scene;
  if (JSON.stringify(scene.sentences) === JSON.stringify(a.value.sentences)) return commit(spec, spec, []);
  return editScene(spec, scene.id, 'CUES_ILLEGAL', (s) => {
    s.sentences = a.value.sentences;
    return [{ kind: 'sentences.set', sceneId: s.id, field: 'sentences', from: scene.sentences.length, to: a.value.sentences.length, note: `${a.value.sentences.length} sentence(s)` }];
  });
}

// -- sentenceSet ----------------------------------------------------------------------------------
export const SentenceSetArgs = z
  .object({
    sceneId,
    sentenceId: SentenceSchema.shape.id,
    /** Text per language; the languages given are replaced, the others kept. */
    text: SentenceSchema.shape.text.optional(),
    startMs: ms.optional(),
    endMs: ms.optional(),
  })
  .refine((a) => a.text !== undefined || a.startMs !== undefined || a.endMs !== undefined, { message: 'give text, startMs or endMs' });

/** Change one narration sentence: its text in some languages, its start, its end. The rest of the narration stays. Same rules as sentencesSet. */
export function sentenceSet(spec: FilmSpec, args: z.input<typeof SentenceSetArgs>, opts: WriteOpts): OpResult {
  const stale = checkDraft(spec, opts);
  if (stale) return stale;
  const a = parseArgs(SentenceSetArgs, args);
  if (!a.ok) return a;
  const scene = findScene(spec, a.value.sceneId);
  if (isRefusal(scene)) return scene;
  const at = scene.sentences.findIndex((s) => s.id === a.value.sentenceId);
  if (at < 0) {
    return refuse('SENTENCE_UNKNOWN', `Scene ${scene.id} has no sentence "${a.value.sentenceId}". Sentences: ${scene.sentences.map((s) => s.id).join(', ') || '(none)'}.`, { sceneId: scene.id, sentenceId: a.value.sentenceId });
  }
  const before = scene.sentences[at]!;
  const after = {
    ...before,
    text: { ...before.text, ...(a.value.text ?? {}) },
    ...(a.value.startMs !== undefined ? { startMs: a.value.startMs } : {}),
    ...(a.value.endMs !== undefined ? { endMs: a.value.endMs } : {}),
  };
  const changes: Change[] = [];
  for (const [lang, text] of Object.entries(a.value.text ?? {})) {
    if (before.text[lang] !== text) changes.push({ kind: 'sentence.set', sceneId: scene.id, field: `${before.id}.text.${lang}`, from: before.text[lang], to: text });
  }
  for (const key of ['startMs', 'endMs'] as const) {
    if (a.value[key] !== undefined && a.value[key] !== before[key]) changes.push({ kind: 'sentence.set', sceneId: scene.id, field: `${before.id}.${key}`, from: before[key], to: a.value[key] });
  }
  if (changes.length === 0) return commit(spec, spec, []);
  return editScene(spec, scene.id, 'CUES_ILLEGAL', (s) => {
    s.sentences[at] = after;
    return changes;
  });
}
