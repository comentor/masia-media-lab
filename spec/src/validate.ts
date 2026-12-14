/**
 * validate(spec) -> Problem[]: every way a structurally valid film can still play wrong.
 *
 * Two severities, both ported from the production film guards:
 *  - error:   the film is broken (a sentence past its scene, an unsorted camera, a duplicate id, ...).
 *  - warning: well-formed but it will not play the way the author meant (no picture, a video that ends
 *             early with nothing under it, a retime faster than the studio allows, ...).
 * Ops refuse inputs that would add errors; they never silently clamp what a person typed.
 */
import { GENERATORS, LIMITS, FilmSpecSchema, type FilmSpec, type NeuralRun, type Scene } from './schema.ts';
import { isGeneratorId } from './generators.ts';
import { artifactParamNames, engineCrossProblems, engineParamProblem } from './engines.ts';
import { videoMaxRate, videoSegmentsPlayMs } from './video.ts';

export type ProblemKind =
  | 'schema'
  | 'duplicate-id'
  | 'sentence-inverted'
  | 'sentence-outside-scene'
  | 'cue-unsorted'
  | 'cue-overlap'
  | 'camera-unsorted'
  | 'camera-key-beyond-scene'
  | 'camera-limits'
  | 'layer-inverted'
  | 'layer-beyond-scene'
  | 'layer-missing-field'
  | 'unknown-generator'
  | 'generator-param'
  | 'language-unknown'
  | 'language-missing'
  | 'transition-too-long'
  | 'masia-outside-scene'
  | 'masia-seat-range'
  | 'retime-out-of-range'
  | 'retime-segments'
  | 'video-ends-early'
  | 'no-picture'
  | 'value-range'
  | 'empty-film'
  | 'artifact-duplicate-id'
  | 'artifact-unknown'
  | 'artifact-kind'
  | 'neural-control-pack-unknown'
  | 'neural-pick-unknown'
  | 'neural-run-numbers'
  | 'keyframes-control-pack-unknown'
  | 'keyframe-approval'
  | 'voice-take-artifact'
  | 'voice-pick-unknown'
  | 'sfx-outside-scene'
  | 'sfx-artifact'
  | 'sfx-anchor-unknown'
  | 'layer-audio'
  | 'layer-place'
  | 'layer-mask'
  | 'scene-take-marks';

export interface Problem {
  kind: ProblemKind;
  severity: 'error' | 'warning';
  /** JSON-pointer-like location, e.g. `scenes[2].layers[0].endMs`. */
  path: string;
  sceneId?: string;
  layerId?: string;
  message: string;
}

export const hasErrors = (problems: readonly Problem[]): boolean => problems.some((p) => p.severity === 'error');

export function validate(input: unknown): Problem[] {
  const parsed = FilmSpecSchema.safeParse(input);
  if (!parsed.success) {
    return parsed.error.issues.map((i) => ({
      kind: 'schema' as const,
      severity: 'error' as const,
      path: pathOf(i.path),
      message: i.message,
    }));
  }
  const spec = parsed.data;
  const out: Problem[] = [];
  const add = (p: Problem): void => void out.push(p);

  if (new Set(spec.languages).size !== spec.languages.length) {
    add({ kind: 'duplicate-id', severity: 'error', path: 'languages', message: 'languages lists the same tag twice' });
  }
  if (spec.scenes.every((s) => s.parked)) {
    add({ kind: 'empty-film', severity: 'warning', path: 'scenes', message: 'no scene plays: every scene is parked or there are none' });
  }
  const sceneIds = new Set<string>();
  spec.scenes.forEach((scene, si) => {
    if (sceneIds.has(scene.id)) {
      add({ kind: 'duplicate-id', severity: 'error', path: `scenes[${si}].id`, sceneId: scene.id, message: `scene id "${scene.id}" is used twice` });
    }
    sceneIds.add(scene.id);
    validateScene(spec, scene, si, add);
  });
  if (spec.bed) {
    const { gainDb } = LIMITS;
    if (spec.bed.gainDb < gainDb.min || spec.bed.gainDb > gainDb.max) {
      add({ kind: 'value-range', severity: 'error', path: 'bed.gainDb', message: `bed gain ${spec.bed.gainDb} dB is outside ${gainDb.min}..${gainDb.max}` });
    }
    const d = spec.bed.duck;
    if (d) {
      const { duckDb, duckAttackMs, duckReleaseMs } = LIMITS;
      if (d.depthDb < duckDb.min || d.depthDb > duckDb.max) add({ kind: 'value-range', severity: 'error', path: 'bed.duck.depthDb', message: `the bed ducks ${d.depthDb} dB under the voice; the range is ${duckDb.min}..${duckDb.max}` });
      if (d.attackMs > duckAttackMs.max) add({ kind: 'value-range', severity: 'error', path: 'bed.duck.attackMs', message: `a duck attack of ${d.attackMs} ms is over ${duckAttackMs.max}` });
      if (d.releaseMs > duckReleaseMs.max) add({ kind: 'value-range', severity: 'error', path: 'bed.duck.releaseMs', message: `a duck release of ${d.releaseMs} ms is over ${duckReleaseMs.max}` });
    }
  }
  return out;
}

function validateScene(spec: FilmSpec, scene: Scene, si: number, add: (p: Problem) => void): void {
  const at = `scenes[${si}]`;
  const base = { sceneId: scene.id } as const;
  const known = new Set(spec.languages);

  if (scene.durMs < LIMITS.durMs.min || scene.durMs > LIMITS.durMs.max) {
    add({ kind: 'value-range', severity: 'error', path: `${at}.durMs`, ...base, message: `durMs ${scene.durMs} is outside ${LIMITS.durMs.min}..${LIMITS.durMs.max}` });
  }
  if (scene.pauseMs > LIMITS.pauseMs.max) {
    add({ kind: 'value-range', severity: 'error', path: `${at}.pauseMs`, ...base, message: `pauseMs ${scene.pauseMs} is above ${LIMITS.pauseMs.max}: a pause that long is a scene without narration` });
  }

  // sentences: ids, inversion, bounds, order, overlap, languages
  const sentenceIds = new Set<string>();
  scene.sentences.forEach((s, i) => {
    const p = `${at}.sentences[${i}]`;
    if (sentenceIds.has(s.id)) add({ kind: 'duplicate-id', severity: 'error', path: `${p}.id`, ...base, message: `sentence id "${s.id}" is used twice in scene ${scene.id}` });
    sentenceIds.add(s.id);
    if (s.endMs <= s.startMs) add({ kind: 'sentence-inverted', severity: 'error', path: p, ...base, message: `sentence ${s.id} ends (${s.endMs}) at or before it starts (${s.startMs})` });
    if (s.endMs > scene.durMs) {
      add({ kind: 'sentence-outside-scene', severity: 'error', path: `${p}.endMs`, ...base, message: `sentence ${s.id} ends at ${s.endMs} ms but scene ${scene.id} is ${scene.durMs} ms long` });
    }
    for (const l of Object.keys(s.text)) {
      if (!known.has(l)) add({ kind: 'language-unknown', severity: 'error', path: `${p}.text.${l}`, ...base, message: `sentence ${s.id} has text in "${l}", which is not in spec.languages` });
    }
    for (const l of spec.languages) {
      if (!s.text[l] || s.text[l]!.trim() === '') add({ kind: 'language-missing', severity: 'warning', path: `${p}.text.${l}`, ...base, message: `sentence ${s.id} has no "${l}" text` });
    }
  });
  for (let i = 1; i < scene.sentences.length; i += 1) {
    const a = scene.sentences[i - 1]!;
    const b = scene.sentences[i]!;
    if (b.startMs < a.startMs) {
      add({ kind: 'cue-unsorted', severity: 'error', path: `${at}.sentences[${i}]`, ...base, message: `sentence ${b.id} starts before the sentence listed before it (${a.id}); narration order is array order` });
    } else if (b.startMs < a.endMs) {
      add({ kind: 'cue-overlap', severity: 'error', path: `${at}.sentences[${i}]`, ...base, message: `sentences ${a.id} and ${b.id} overlap (${b.startMs} < ${a.endMs}): two voices at once` });
    }
  }

  // layers
  const layerIds = new Set<string>();
  scene.layers.forEach((l, i) => {
    const p = `${at}.layers[${i}]`;
    const lb = { ...base, layerId: l.id } as const;
    if (layerIds.has(l.id)) add({ kind: 'duplicate-id', severity: 'error', path: `${p}.id`, ...lb, message: `layer id "${l.id}" is used twice in scene ${scene.id}` });
    layerIds.add(l.id);
    if (l.endMs <= l.startMs) add({ kind: 'layer-inverted', severity: 'error', path: p, ...lb, message: `layer ${l.id} ends (${l.endMs}) at or before it starts (${l.startMs})` });
    if (l.endMs > scene.durMs) add({ kind: 'layer-beyond-scene', severity: 'error', path: `${p}.endMs`, ...lb, message: `layer ${l.id} runs to ${l.endMs} ms but scene ${scene.id} is ${scene.durMs} ms long` });
    if ((l.kind === 'image' || l.kind === 'video') && !l.src) add({ kind: 'layer-missing-field', severity: 'error', path: `${p}.src`, ...lb, message: `${l.kind} layer ${l.id} has no src` });
    if (l.kind === 'text' && !l.text) add({ kind: 'layer-missing-field', severity: 'error', path: `${p}.text`, ...lb, message: `text layer ${l.id} has no text` });
    if (l.kind === 'procedural') {
      if (!l.generator) {
        add({ kind: 'layer-missing-field', severity: 'error', path: `${p}.generator`, ...lb, message: `procedural layer ${l.id} has no generator` });
      } else if (!isGeneratorId(l.generator)) {
        add({ kind: 'unknown-generator', severity: 'error', path: `${p}.generator`, ...lb, message: `unknown generator "${l.generator}" (known: ${GENERATORS.join(', ')})` });
      } else {
        for (const [name, value] of Object.entries(l.params ?? {})) {
          const pp = engineParamProblem(l.generator, name, value);
          if (pp) add({ kind: 'generator-param', severity: pp.severity, path: `${p}.params.${name}`, ...lb, message: pp.message });
        }
        for (const pp of engineCrossProblems(l.generator, l.params, l.endMs - l.startMs)) {
          add({ kind: 'generator-param', severity: pp.severity, path: `${p}.params`, ...lb, message: pp.message });
        }
      }
    }
    if (l.text) {
      for (const lang of Object.keys(l.text.value)) {
        if (!known.has(lang)) add({ kind: 'language-unknown', severity: 'error', path: `${p}.text.value.${lang}`, ...lb, message: `text layer ${l.id} has text in "${lang}", which is not in spec.languages` });
      }
    }
    if (l.opacity < LIMITS.opacity.min || l.opacity > LIMITS.opacity.max) add({ kind: 'value-range', severity: 'error', path: `${p}.opacity`, ...lb, message: `opacity ${l.opacity} is outside 0..1` });
    if (l.z < LIMITS.layerZ.min || l.z > LIMITS.layerZ.max) add({ kind: 'value-range', severity: 'error', path: `${p}.z`, ...lb, message: `z ${l.z} is outside ${LIMITS.layerZ.min}..${LIMITS.layerZ.max}` });
    if (l.video) validateVideo(l.video, l.endMs - l.startMs, scene, i, p, lb, add);
    if ((l.place || l.placeKeys) && l.kind !== 'image' && l.kind !== 'video') {
      add({ kind: 'layer-place', severity: 'error', path: `${p}.place`, ...lb, message: `${l.kind} layer ${l.id} cannot be placed: only a picture (image or video) has a size to place` });
    }
    (l.placeKeys ?? []).forEach((k, ki) => {
      const prev = l.placeKeys![ki - 1];
      if (prev && k.tMs < prev.tMs) add({ kind: 'layer-place', severity: 'error', path: `${p}.placeKeys[${ki}]`, ...lb, message: `place key ${ki} of layer ${l.id} (${k.tMs} ms) is before the key listed before it (${prev.tMs} ms)` });
      if (k.tMs > l.endMs - l.startMs) add({ kind: 'layer-place', severity: 'warning', path: `${p}.placeKeys[${ki}]`, ...lb, message: `place key ${ki} of layer ${l.id} is at ${k.tMs} ms, after the layer ends (${l.endMs - l.startMs} ms in)` });
    });
    if ((l.key || l.mask) && l.kind !== 'image' && l.kind !== 'video') {
      add({ kind: 'layer-mask', severity: 'error', path: `${p}.${l.key ? 'key' : 'mask'}`, ...lb, message: `${l.kind} layer ${l.id} cannot be cut out: only a picture (image or video) has pixels to key or mask` });
    }
    if (l.mask && (l.mask.src === undefined) === (l.mask.circle === undefined)) {
      add({ kind: 'layer-mask', severity: 'error', path: `${p}.mask`, ...lb, message: `the mask of layer ${l.id} needs one of src (a picture) or circle (a disc), not ${l.mask.src === undefined ? 'neither' : 'both'}` });
    }
    if ((l.fadeInMs ?? 0) + (l.fadeOutMs ?? 0) > l.endMs - l.startMs) {
      add({ kind: 'layer-place', severity: 'warning', path: `${p}.fadeInMs`, ...lb, message: `layer ${l.id} fades in and out over ${(l.fadeInMs ?? 0) + (l.fadeOutMs ?? 0)} ms but lasts ${l.endMs - l.startMs} ms: it never reaches its opacity` });
    }
  });
  scene.shelf.forEach((r, i) => {
    if (layerIds.has(r.id) || scene.shelf.findIndex((x) => x.id === r.id) !== i) {
      add({ kind: 'duplicate-id', severity: 'error', path: `${at}.shelf[${i}].id`, ...base, message: `shelved picture id "${r.id}" collides with another layer or shelf entry of scene ${scene.id}; restoring it would fail` });
    }
  });
  validateArtifacts(scene, at, add);
  validateSound(spec, scene, at, add);

  const picture = scene.layers.some((l) => !l.parked && (l.kind === 'image' || l.kind === 'video' || l.kind === 'procedural'));
  if (!scene.parked && !picture) add({ kind: 'no-picture', severity: 'warning', path: `${at}.layers`, ...base, message: `scene ${scene.id} has no picture: it will play as a blank frame` });

  // camera
  const keys = scene.camera.keys;
  for (let i = 0; i < keys.length; i += 1) {
    const k = keys[i]!;
    const p = `${at}.camera.keys[${i}]`;
    if (i > 0 && k.tMs <= keys[i - 1]!.tMs) add({ kind: 'camera-unsorted', severity: 'error', path: p, ...base, message: `camera key ${i} (t=${k.tMs}) is not after key ${i - 1} (t=${keys[i - 1]!.tMs}); keys must be strictly ascending` });
    if (k.tMs > scene.durMs) add({ kind: 'camera-key-beyond-scene', severity: 'warning', path: `${p}.tMs`, ...base, message: `camera key ${i} sits at ${k.tMs} ms, after the scene ends (${scene.durMs} ms); it is never reached` });
    if (k.zoom < LIMITS.zoom.min || k.zoom > LIMITS.zoom.max || Math.abs(k.x) > LIMITS.cameraOffset.max || Math.abs(k.y) > LIMITS.cameraOffset.max || Math.abs(k.rotDeg ?? 0) > LIMITS.rotDeg.max) {
      add({ kind: 'camera-limits', severity: 'error', path: p, ...base, message: `camera key ${i} is outside the limits (zoom ${LIMITS.zoom.min}..${LIMITS.zoom.max}, |x|,|y| <= ${LIMITS.cameraOffset.max}, |rotDeg| <= ${LIMITS.rotDeg.max})` });
    }
  }

  // transition
  const tr = scene.transitionIn;
  if (tr.ms > LIMITS.transitionMs.max || tr.ms > scene.durMs) {
    add({ kind: 'transition-too-long', severity: 'error', path: `${at}.transitionIn.ms`, ...base, message: `transition of ${tr.ms} ms does not fit scene ${scene.id} (${scene.durMs} ms, max ${LIMITS.transitionMs.max})` });
  }

  // masia
  const m = scene.masia;
  if (m) {
    if (m.endMs <= m.startMs || m.endMs > scene.durMs) add({ kind: 'masia-outside-scene', severity: 'error', path: `${at}.masia`, ...base, message: `masia span ${m.startMs}..${m.endMs} does not fit scene ${scene.id} (0..${scene.durMs})` });
    const s = LIMITS.masiaSeat;
    if (m.seat.x < s.x[0] || m.seat.x > s.x[1] || m.seat.y < s.y[0] || m.seat.y > s.y[1] || m.seat.scale < s.scale[0] || m.seat.scale > s.scale[1] || m.seat.tiltDeg < s.tiltDeg[0] || m.seat.tiltDeg > s.tiltDeg[1]) {
      add({ kind: 'masia-seat-range', severity: 'warning', path: `${at}.masia.seat`, ...base, message: `masia seat is outside the usual range (x,y 0..1, scale ${s.scale[0]}..${s.scale[1]}, tilt +-${s.tiltDeg[1]} deg)` });
    }
  }
}

/** Artifact ids, the params that name them, the neural passes that point at them and at their own runs, and the keyframes' pack and approvals. */
function validateArtifacts(scene: Scene, at: string, add: (p: Problem) => void): void {
  const base = { sceneId: scene.id } as const;
  const byId = new Map<string, NonNullable<Scene['artifacts']>[number]>();
  (scene.artifacts ?? []).forEach((a, i) => {
    if (byId.has(a.id)) add({ kind: 'artifact-duplicate-id', severity: 'error', path: `${at}.artifacts[${i}].id`, ...base, message: `artifact id "${a.id}" is used twice in scene ${scene.id}` });
    else byId.set(a.id, a);
  });
  scene.layers.forEach((l, i) => {
    if (l.kind !== 'procedural' || !l.generator || !isGeneratorId(l.generator)) return;
    for (const [param, accepts] of artifactParamNames(l.generator)) {
      const value = l.params?.[param];
      if (typeof value !== 'string' || value === '') continue;
      const p = `${at}.layers[${i}].params.${param}`;
      const lb = { ...base, layerId: l.id } as const;
      const art = byId.get(value);
      if (!art) {
        add({ kind: 'artifact-unknown', severity: 'error', path: p, ...lb, message: `layer ${l.id} names artifact "${value}" in params.${param}, but scene ${scene.id} has no such artifact (it has: ${[...byId.keys()].join(', ') || 'none'})` });
      } else if (accepts !== true && !accepts.includes(art.kind)) {
        add({ kind: 'artifact-kind', severity: 'error', path: p, ...lb, message: `params.${param} of layer ${l.id} takes a ${accepts.join(' or ')} artifact, but "${value}" is a ${art.kind}` });
      }
    }
  });
  // a Blender viewer's camera path is a data artifact of the scene, like an engine's `path` param
  scene.layers.forEach((l, i) => {
    if (l.viewer?.kind !== 'blender' || l.viewer.path === undefined) return;
    const p = `${at}.layers[${i}].viewer.path`;
    const lb = { ...base, layerId: l.id } as const;
    const art = byId.get(l.viewer.path);
    if (!art) add({ kind: 'artifact-unknown', severity: 'error', path: p, ...lb, message: `the Blender viewer of layer ${l.id} names path "${l.viewer.path}", but scene ${scene.id} has no such artifact` });
    else if (art.kind !== 'data') add({ kind: 'artifact-kind', severity: 'error', path: p, ...lb, message: `the Blender viewer of layer ${l.id} takes a data artifact as its path, but "${l.viewer.path}" is a ${art.kind}` });
  });
  const passIds = new Set<string>();
  (scene.neural ?? []).forEach((n, i) => {
    const p = `${at}.neural[${i}]`;
    if (passIds.has(n.id)) add({ kind: 'duplicate-id', severity: 'error', path: `${p}.id`, ...base, message: `neural pass id "${n.id}" is used twice in scene ${scene.id}` });
    passIds.add(n.id);
    if (!byId.has(n.controlPack)) add({ kind: 'neural-control-pack-unknown', severity: 'error', path: `${p}.controlPack`, ...base, message: `neural pass ${n.id} was made from control pack "${n.controlPack}", which is not an artifact of scene ${scene.id}` });
    const runIds = new Set<string>();
    n.runs.forEach((r, k) => {
      if (runIds.has(r.id)) add({ kind: 'duplicate-id', severity: 'error', path: `${p}.runs[${k}].id`, ...base, message: `run id "${r.id}" is used twice in neural pass ${n.id}` });
      runIds.add(r.id);
      for (const m of neuralRunProblems(r)) add({ kind: 'neural-run-numbers', severity: 'error', path: `${p}.runs[${k}].gates.shape`, ...base, message: `run ${r.id} of neural pass ${n.id}: ${m}` });
    });
    if (n.pick !== undefined && !runIds.has(n.pick)) add({ kind: 'neural-pick-unknown', severity: 'error', path: `${p}.pick`, ...base, message: `neural pass ${n.id} picks run "${n.pick}", which it does not have (runs: ${[...runIds].join(', ') || 'none'})` });
  });
  const track = scene.keyframes;
  if (!track) return;
  if (!byId.has(track.controlPack)) add({ kind: 'keyframes-control-pack-unknown', severity: 'error', path: `${at}.keyframes.controlPack`, ...base, message: `the keyframes of scene ${scene.id} stand on control pack "${track.controlPack}", which is not an artifact of the scene` });
  track.keyframes.forEach((k, i) => {
    if (k.approved === undefined) return;
    const c = k.candidates.find((x) => x.id === k.approved);
    if (!c || c.sha256 !== k.approvedSha256) add({ kind: 'keyframe-approval', severity: 'error', path: `${at}.keyframes.keyframes[${i}].approved`, ...base, message: `keyframe ${k.id} approves "${k.approved}", ${c ? 'but approvedSha256 is not that picture\'s sha256' : 'which is not one of its candidates'}` });
  });
}

/** Voice takes, sound effects and the sound of video layers: what they name must be there, and be audio. */
function validateSound(spec: FilmSpec, scene: Scene, at: string, add: (p: Problem) => void): void {
  const base = { sceneId: scene.id } as const;
  const known = new Set(spec.languages);
  const audio = (id: string): 'ok' | 'missing' | string => {
    const a = (scene.artifacts ?? []).find((x) => x.id === id);
    return !a ? 'missing' : a.kind === 'audio' ? 'ok' : a.kind;
  };
  const { gainDb } = LIMITS;
  const gainOut = (g: number): boolean => g < gainDb.min || g > gainDb.max;
  scene.sentences.forEach((s, i) => {
    for (const [lang, v] of Object.entries(s.voice ?? {})) {
      const p = `${at}.sentences[${i}].voice.${lang}`;
      if (!known.has(lang)) add({ kind: 'language-unknown', severity: 'error', path: p, ...base, message: `sentence ${s.id} has voice takes in "${lang}", which is not in spec.languages` });
      const ids = new Set<string>();
      v.takes.forEach((t, k) => {
        const tp = `${p}.takes[${k}]`;
        if (ids.has(t.id)) add({ kind: 'duplicate-id', severity: 'error', path: `${tp}.id`, ...base, message: `take id "${t.id}" is used twice for sentence ${s.id} in "${lang}"` });
        ids.add(t.id);
        const a = audio(t.artifact);
        if (a !== 'ok') {
          add({ kind: 'voice-take-artifact', severity: 'error', path: `${tp}.artifact`, ...base, message: a === 'missing' ? `take ${t.id} of sentence ${s.id} ("${lang}") names artifact "${t.artifact}", which scene ${scene.id} does not have` : `take ${t.id} of sentence ${s.id} ("${lang}") names artifact "${t.artifact}", a ${a}, not audio` });
        }
        if (t.gainDb !== undefined && gainOut(t.gainDb)) add({ kind: 'value-range', severity: 'error', path: `${tp}.gainDb`, ...base, message: `take ${t.id} of sentence ${s.id}: gain ${t.gainDb} dB is outside ${gainDb.min}..${gainDb.max}` });
      });
      if (v.pick !== undefined && !ids.has(v.pick)) add({ kind: 'voice-pick-unknown', severity: 'error', path: `${p}.pick`, ...base, message: `sentence ${s.id} picks take "${v.pick}" in "${lang}", which it does not have (takes: ${[...ids].join(', ') || 'none'})` });
    }
  });
  for (const [lang, v] of Object.entries(scene.voice ?? {})) {
    const p = `${at}.voice.${lang}`;
    if (!known.has(lang)) add({ kind: 'language-unknown', severity: 'error', path: p, ...base, message: `scene ${scene.id} has scene takes in "${lang}", which is not in spec.languages` });
    const ids = new Set<string>();
    v.takes.forEach((t, k) => {
      const tp = `${p}.takes[${k}]`;
      if (ids.has(t.id)) add({ kind: 'duplicate-id', severity: 'error', path: `${tp}.id`, ...base, message: `scene take id "${t.id}" is used twice in scene ${scene.id} in "${lang}"` });
      ids.add(t.id);
      const a = audio(t.artifact);
      if (a !== 'ok') add({ kind: 'voice-take-artifact', severity: 'error', path: `${tp}.artifact`, ...base, message: a === 'missing' ? `scene take ${t.id} of ${scene.id} ("${lang}") names artifact "${t.artifact}", which the scene does not have` : `scene take ${t.id} of ${scene.id} ("${lang}") names artifact "${t.artifact}", a ${a}, not audio` });
      if (t.gainDb !== undefined && gainOut(t.gainDb)) add({ kind: 'value-range', severity: 'error', path: `${tp}.gainDb`, ...base, message: `scene take ${t.id} of ${scene.id}: gain ${t.gainDb} dB is outside ${gainDb.min}..${gainDb.max}` });
      if (t.atMs !== undefined && t.atMs >= scene.durMs) add({ kind: 'value-range', severity: 'error', path: `${tp}.atMs`, ...base, message: `scene take ${t.id} starts at ${t.atMs} ms but scene ${scene.id} is ${scene.durMs} ms long` });
      const sentenceIds = new Set(scene.sentences.map((x) => x.id));
      (t.marks ?? []).forEach((m, j) => {
        const mp = `${tp}.marks[${j}]`;
        if (m.endMs <= m.startMs) add({ kind: 'scene-take-marks', severity: 'error', path: mp, ...base, message: `mark ${j} of scene take ${t.id} ends (${m.endMs} ms) before it starts (${m.startMs} ms)` });
        if (m.sentence !== undefined && !sentenceIds.has(m.sentence)) add({ kind: 'scene-take-marks', severity: 'error', path: `${mp}.sentence`, ...base, message: `mark ${j} of scene take ${t.id} names sentence "${m.sentence}", which scene ${scene.id} does not have` });
      });
    });
    if (v.pick !== undefined && !ids.has(v.pick)) add({ kind: 'voice-pick-unknown', severity: 'error', path: `${p}.pick`, ...base, message: `scene ${scene.id} picks scene take "${v.pick}" in "${lang}", which it does not have (takes: ${[...ids].join(', ') || 'none'})` });
  }
  const fxIds = new Set<string>();
  (scene.sfx ?? []).forEach((fx, i) => {
    const p = `${at}.sfx[${i}]`;
    if (fxIds.has(fx.id)) add({ kind: 'duplicate-id', severity: 'error', path: `${p}.id`, ...base, message: `sound effect id "${fx.id}" is used twice in scene ${scene.id}` });
    fxIds.add(fx.id);
    const a = audio(fx.artifact);
    if (a !== 'ok') add({ kind: 'sfx-artifact', severity: 'error', path: `${p}.artifact`, ...base, message: a === 'missing' ? `sound effect ${fx.id} names artifact "${fx.artifact}", which scene ${scene.id} does not have` : `sound effect ${fx.id} names artifact "${fx.artifact}", a ${a}, not audio` });
    if (fx.startMs >= scene.durMs) add({ kind: 'sfx-outside-scene', severity: 'error', path: `${p}.startMs`, ...base, message: `sound effect ${fx.id} starts at ${fx.startMs} ms but scene ${scene.id} is ${scene.durMs} ms long` });
    if (gainOut(fx.gainDb)) add({ kind: 'value-range', severity: 'error', path: `${p}.gainDb`, ...base, message: `sound effect ${fx.id}: gain ${fx.gainDb} dB is outside ${gainDb.min}..${gainDb.max}` });
    if (fx.anchor && !scene.layers.some((l) => l.id === fx.anchor!.layerId)) add({ kind: 'sfx-anchor-unknown', severity: 'error', path: `${p}.anchor.layerId`, ...base, message: `sound effect ${fx.id} is anchored on layer "${fx.anchor.layerId}", which scene ${scene.id} does not have` });
  });
  scene.layers.forEach((l, i) => {
    if (!l.audio) return;
    const p = `${at}.layers[${i}].audio`;
    if (l.kind !== 'video') add({ kind: 'layer-audio', severity: 'error', path: p, sceneId: scene.id, layerId: l.id, message: `layer ${l.id} is a ${l.kind} layer: only a video layer has a sound of its own` });
    if (gainOut(l.audio.gainDb)) add({ kind: 'value-range', severity: 'error', path: `${p}.gainDb`, sceneId: scene.id, layerId: l.id, message: `layer ${l.id}: sound gain ${l.audio.gainDb} dB is outside ${gainDb.min}..${gainDb.max}` });
  });
}

/**
 * How the shape numbers of one neural run must agree with each other: no more frames under a bar than frames read, `ownMargin` and
 * `failedFramesRelative` both set or both null, and the status PASS exactly when no frame is under its bar. One home for the rule:
 * `validate`, the studio tools that take a run's record and the neural package all ask it.
 */
export function neuralRunProblems(run: Pick<NeuralRun, 'gates'>): string[] {
  const s = run.gates.shape;
  const out: string[] = [];
  if (s.failedFrames > s.frames || (s.failedFramesRelative ?? 0) > s.frames) out.push('more frames under the bar than frames read');
  if ((s.ownMargin === null) !== (s.failedFramesRelative === null)) out.push('ownMargin and failedFramesRelative are both set or both null');
  const failing = s.failedFramesRelative ?? s.failedFrames;
  if ((s.status === 'PASS') !== (failing === 0)) out.push(`the status says ${s.status} but ${failing} frames are under their bar`);
  return out;
}

function validateVideo(
  video: NonNullable<Scene['layers'][number]['video']>,
  windowMs: number,
  scene: Scene,
  li: number,
  p: string,
  lb: { sceneId: string; layerId: string },
  add: (p: Problem) => void,
): void {
  const { min, max } = LIMITS.rate;
  const rates = video.segments && video.segments.length > 0 ? video.segments.map((s) => s.rate) : [video.rate];
  if (rates.some((r) => r < min || r > max)) {
    add({ kind: 'retime-out-of-range', severity: 'warning', path: `${p}.video`, ...lb, message: `playback rate outside ${min}..${max}: above ${max} the picture visibly rushes (max ${videoMaxRate(video)})` });
  }
  const segs = video.segments ?? [];
  segs.forEach((s, i) => {
    if (s.toMs <= s.fromMs) add({ kind: 'retime-segments', severity: 'error', path: `${p}.video.segments[${i}]`, ...lb, message: `segment ${i} ends (${s.toMs}) at or before it starts (${s.fromMs})` });
    if (i > 0 && s.fromMs < segs[i - 1]!.toMs) add({ kind: 'retime-segments', severity: 'error', path: `${p}.video.segments[${i}]`, ...lb, message: `segment ${i} starts (${s.fromMs}) before segment ${i - 1} ends (${segs[i - 1]!.toMs}); source ranges must not overlap` });
  });
  const play = videoSegmentsPlayMs(video);
  if (play !== undefined && play + 1 < windowMs) {
    const below = scene.layers.slice(0, li).some((l) => l.kind === 'image' || l.kind === 'video' || l.kind === 'procedural');
    if (!below) add({ kind: 'video-ends-early', severity: 'warning', path: `${p}.video.segments`, ...lb, message: `video plays out after ${Math.round(play)} ms but its window is ${windowMs} ms, and nothing is under it: the last frame will hold` });
  }
}

const pathOf = (path: ReadonlyArray<PropertyKey>): string =>
  path.reduce<string>((acc, seg) => (typeof seg === 'number' ? `${acc}[${seg}]` : acc === '' ? String(seg) : `${acc}.${String(seg)}`), '');
