/**
 * The op table: one place that lists every op with its name, kind, one-line meaning and argument schema.
 * An editor that turns a typed sentence into an edit (a language model with tool calls, a command palette)
 * reads this table instead of hard-coding the op list; `opJsonSchema` gives the JSON Schema of the arguments.
 *
 *   kind 'read'  : never writes, needs no draft version
 *   kind 'plan'  : dry run of a destructive op; returns a plan and a planHash, writes nothing
 *   kind 'write' : needs { expectedDraftVersion }; bumps the draft version on success, refuses a stale one
 */
import { z } from 'zod';
import type { FilmSpec } from '../schema.ts';
import { validate } from '../validate.ts';
import { refuse, type WriteOpts } from './result.ts';
import { ScenesGetArgs, SceneAddArgs, SceneSetArgs, SceneParkArgs, ScenesOrderArgs, scenesGet, sceneAdd, sceneSet, scenePark, scenesOrder } from './scenes.ts';
import { SceneSplitArgs, SceneSplitApplyArgs, planSceneSplit, sceneSplit } from './split.ts';
import { ScenesRenumberArgs, ScenesRenumberApplyArgs, planScenesRenumber, scenesRenumber } from './renumber.ts';
import { ScenesRelayArgs, ScenesRelayApplyArgs, planScenesRelay, scenesRelay } from './relay.ts';
import {
  FramePlaceArgs, FrameShelveArgs, FrameRestoreArgs, FrameRetimeArgs, LayerAddArgs, LayerSetArgs, LayerRemoveArgs, SentencesSetArgs, SentenceSetArgs,
  framePlace, frameShelve, frameRestore, frameRetime, layerAdd, layerSet, layerRemove, sentencesSet, sentenceSet,
} from './layers.ts';
import { CameraReadArgs, CameraSetArgs, CameraKeysSetArgs, cameraRead, cameraSet, cameraKeysSet } from './camera.ts';
import { ArtifactAttachArgs, ArtifactDetachArgs, ArtifactsReadArgs, artifactAttach, artifactDetach, artifactsRead } from './artifacts.ts';
import { EngineParamsSetArgs, engineParamsSet } from './engine.ts';
import { MasiaAttachArgs, MasiaSpanArgs, MasiaSeatArgs, MasiaDetachArgs, masiaAttach, masiaSpan, masiaSeat, masiaDetach } from './masia.ts';
import { BedSetArgs, bedSet } from './bed.ts';
import { CityFlightSetArgs, cityFlightSet } from './city.ts';
import {
  AudioReadArgs, LayerAudioSetArgs, SfxAddArgs, SfxRemoveArgs, SfxSetArgs, VoiceTakeAddArgs, VoiceTakePickArgs, VoiceTakeRemoveArgs,
  audioRead, layerAudioSet, sfxAdd, sfxRemove, sfxSet, voiceTakeAdd, voiceTakePick, voiceTakeRemove,
} from './sound.ts';

export type OpKind = 'read' | 'plan' | 'write';

export interface OpDef {
  name: string;
  kind: OpKind;
  /** One line a person (or a model choosing a tool) can act on. */
  summary: string;
  args: z.ZodType;
  run: (spec: FilmSpec, args: unknown, opts?: WriteOpts) => unknown;
}

// The registry hands `unknown` args to typed ops; every op re-parses them with its own schema.
const def = <A>(name: string, kind: OpKind, summary: string, args: z.ZodType<unknown, A>, run: (spec: FilmSpec, args: never, opts: WriteOpts) => unknown): OpDef => ({
  name, kind, summary, args: args as z.ZodType, run: (spec, a, opts) => run(spec, a as never, opts as WriteOpts),
});

const NoArgs = z.object({});

export const OPS: Record<string, OpDef> = Object.fromEntries(
  [
    def('validate', 'read', 'List every problem in the film: errors that break it and warnings that make it play wrong.', NoArgs, (spec) => ({ ok: true, problems: validate(spec) })),
    def('scenesGet', 'read', 'List scenes with their place, film start/end, counts and the end of their recorded material.', ScenesGetArgs, scenesGet),
    def('sceneAdd', 'write', 'Insert an empty scene of durMs after a scene (null = at the start, omitted = at the end).', SceneAddArgs, sceneAdd),
    def('sceneSet', 'write', 'Change a scene\'s durMs, pauseMs, title or transitionIn; refuses a duration below the recorded material.', SceneSetArgs, sceneSet),
    def('scenePark', 'write', 'Park (skip) or unpark a scene; film time closes the gap, the scene keeps its content.', SceneParkArgs, scenePark),
    def('scenesOrder', 'write', 'Put ALL scenes in a new order (a partial list is refused).', ScenesOrderArgs, scenesOrder),
    def('planSceneSplit', 'plan', 'Dry run: where a scene would be cut before a sentence, and what each half gets.', SceneSplitArgs, planSceneSplit),
    def('sceneSplit', 'write', 'Apply a reviewed split plan (planHash required).', SceneSplitApplyArgs, sceneSplit),
    def('planScenesRenumber', 'plan', 'Dry run: the old-to-new scene id map after renumbering to s01, s02, ...', ScenesRenumberArgs, planScenesRenumber),
    def('scenesRenumber', 'write', 'Apply a reviewed renumber plan (planHash required).', ScenesRenumberApplyArgs, scenesRenumber),
    def('planScenesRelay', 'plan', 'Dry run: push later scenes right (deltaMs > 0) or pull them left (< 0) from a scene.', ScenesRelayArgs, planScenesRelay),
    def('scenesRelay', 'write', 'Apply a reviewed relay plan (planHash required).', ScenesRelayApplyArgs, scenesRelay),
    def('framePlace', 'write', 'Place an image or video on the scene timeline (default: whole scene, on top).', FramePlaceArgs, framePlace),
    def('frameShelve', 'write', 'Take a picture off the timeline and keep it on the scene shelf.', FrameShelveArgs, frameShelve),
    def('frameRestore', 'write', 'Put a shelved picture back on the timeline.', FrameRestoreArgs, frameRestore),
    def('frameRetime', 'write', 'Change a video layer\'s speed: constant rate, piecewise segments, or fit to the narration length.', FrameRetimeArgs, frameRetime),
    def('cameraRead', 'read', 'Read a scene\'s camera keys, optionally sampled at a time.', CameraReadArgs, cameraRead),
    def('cameraSet', 'write', 'Replace a scene\'s camera keys (ascending, inside the scene, within limits).', CameraSetArgs, cameraSet),
    def('masiaAttach', 'write', 'Attach the character to a scene (default span: the narration; default seat: lower right).', MasiaAttachArgs, masiaAttach),
    def('masiaSpan', 'write', 'Change when the character is on screen.', MasiaSpanArgs, masiaSpan),
    def('masiaSeat', 'write', 'Move, scale or tilt the character, or toggle the porthole frame.', MasiaSeatArgs, masiaSeat),
    def('masiaDetach', 'write', 'Remove the character from a scene.', MasiaDetachArgs, masiaDetach),
    def('bedSet', 'write', 'Set (or, with src null, remove) the film-wide music bed: its gain, fades and how far it ducks under the voice.', BedSetArgs, bedSet),
    def('cityFlightSet', 'write', 'Change the flight of a city layer: its seed, where in the flight it starts (fromS) and the timing of the fly-out.', CityFlightSetArgs, cityFlightSet),
    def('layerAdd', 'write', 'Add a text, procedural, image or video layer to a scene.', LayerAddArgs, layerAdd),
    def('layerSet', 'write', 'Patch fields of one layer (window, depth, opacity, params, text).', LayerSetArgs, layerSet),
    def('layerRemove', 'write', 'Delete a layer from a scene (frameShelve keeps a picture instead).', LayerRemoveArgs, layerRemove),
    def('sentencesSet', 'write', 'Replace a scene\'s narration sentences (inside the scene, ordered, not overlapping).', SentencesSetArgs, sentencesSet),
    def('sentenceSet', 'write', 'Change one narration sentence: its text in the languages given, its start or end; the rest stays.', SentenceSetArgs, sentenceSet),
    def('cameraKeysSet', 'write', 'Change, add or remove camera keys one by one (named by their time); the other keys stay.', CameraKeysSetArgs, cameraKeysSet),
    def('engineParamsSet', 'write', 'Patch the params of a procedural layer, checked by its engine\'s own schema (null = back to the default).', EngineParamsSetArgs, engineParamsSet),
    def('artifactAttach', 'write', 'Attach a file (model, texture, sprite pack, image, video, audio, data, engine) to a scene; layers name it by id.', ArtifactAttachArgs, artifactAttach),
    def('artifactDetach', 'write', 'Detach an artifact no layer or neural pass of its scene uses any more.', ArtifactDetachArgs, artifactDetach),
    def('audioRead', 'read', 'Read the film\'s sound in one language: every clip on the voice, sfx, footage and bed tracks, and the state of each sentence\'s takes.', AudioReadArgs, audioRead),
    def('voiceTakeAdd', 'write', 'Add a voice take (an audio file) to a sentence in one language; by default it becomes the picked take.', VoiceTakeAddArgs, voiceTakeAdd),
    def('voiceTakePick', 'write', 'Pick which take of a sentence plays in a language.', VoiceTakePickArgs, voiceTakePick),
    def('voiceTakeRemove', 'write', 'Remove a voice take; if it was picked, the newest remaining take is picked.', VoiceTakeRemoveArgs, voiceTakeRemove),
    def('sfxAdd', 'write', 'Add a sound effect to a scene at a time, or on a named event of an engine layer.', SfxAddArgs, sfxAdd),
    def('sfxSet', 'write', 'Move, re-gain, re-anchor or swap the file of a scene\'s sound effect.', SfxSetArgs, sfxSet),
    def('sfxRemove', 'write', 'Remove a sound effect from a scene.', SfxRemoveArgs, sfxRemove),
    def('layerAudioSet', 'write', 'Set the gain of a video layer\'s own sound, or mute it.', LayerAudioSetArgs, layerAudioSet),
    def('artifactsRead', 'read', 'Read a scene\'s artifacts, which layer uses which, and the params schema of its engines.', ArtifactsReadArgs, artifactsRead),
  ].map((d) => [d.name, d]),
);

/** Run an op by name. Unknown names and bad arguments come back as a refusal, never as an exception. */
export function runOp(spec: FilmSpec, name: string, args: unknown, opts?: WriteOpts): unknown {
  const op = OPS[name];
  if (!op) return refuse('BAD_ARGS', `Unknown op "${name}". Known: ${Object.keys(OPS).join(', ')}.`, { name });
  return op.run(spec, args, opts);
}

/** JSON Schema (draft 2020-12) of an op's arguments, for tool-calling clients. */
export function opJsonSchema(name: string): Record<string, unknown> | null {
  const op = OPS[name];
  return op ? (z.toJSONSchema(op.args) as Record<string, unknown>) : null;
}
