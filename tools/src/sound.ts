/**
 * Sound tools: the voice takes of a sentence, the sound effects of a scene, the mix (the bed's duck under the voice, a video
 * layer's own sound) and one read of it all. The read hands back `audioTimeline` itself: the same clips the export mixes and
 * the preview plays. Every write previews until it is repeated with apply: true and the planHash.
 */
import { z } from 'zod';
import {
  audioRead, bedSet, layerAudioSet, sfxAdd, sfxRemove, sfxSet, voiceTakeAdd, voiceTakePick, voiceTakeRemove,
  type FilmSpec, type OpResult,
} from '@masia-media-lab/spec';
import { refuseWith, runPreviewed } from './common.ts';
import { Refusal, defineTool, expectedDraftVersionArg } from './define.ts';

const sceneArg = z.string().describe('Scene id');
const sentenceArg = z.string().describe('Sentence id, e.g. s02.1');
const langArg = z.string().describe('Language code of the film, e.g. en');
const takeArg = z.string().describe('Take id, e.g. t2');
const sfxArg = z.string().describe('Sound effect id, e.g. fx1');
const applyArg = z.boolean().optional().describe('Write the change. Without it the call is a preview');
const planHashArg = z.string().optional().describe('The planHash the preview returned; needed with apply: true');
const anchorArg = z.object({
  layer: z.string().describe('Engine layer id'),
  event: z.string().describe('Name of the engine event'),
  offsetMs: z.number().int().optional().describe('Before (<0) or after the event'),
});

const write = (op: (spec: FilmSpec, opts: { expectedDraftVersion: number }) => OpResult) => (spec: FilmSpec): OpResult => op(spec, { expectedDraftVersion: spec.draft.version });

export const studioAudioGet = defineTool({
  name: 'studio_audio_get',
  description:
    'Read the film\'s sound in one language (default the first): the clips of the voice, sfx, footage and bed tracks in film ms (the same timeline the export mixes and the preview plays), the bed\'s duck windows, and per sentence its takes, the picked one and its state: ok, missing (no take), stale (the text changed after it was read) or too-long (it outlasts the sentence). Read it before any sound edit.',
  write: false,
  schema: z.object({ lang: langArg.optional() }),
  async run(args, run) {
    const spec = await run.open();
    const out = audioRead(spec, args.lang !== undefined ? { lang: args.lang } : {});
    if (!out.ok) refuseWith(out);
    const count = (state: string): number => out.sentences.filter((s) => s.state === state).length;
    const [voice, sfx, footage, bed] = out.timeline.tracks;
    const states = (['ok', 'missing', 'stale', 'too-long'] as const).map((s) => `${count(s)} ${s}`).join(', ');
    const duck = spec.bed?.duck ? `, ducking ${spec.bed.duck.depthDb} dB under the voice` : '';
    return {
      success: true,
      message: `Sound in ${out.lang}: ${voice!.clips.length} voice clip(s), ${sfx!.clips.length} effect(s), ${footage!.clips.length} footage clip(s), ${bed!.clips.length === 0 ? 'no bed' : `a bed${duck}`}. Sentences: ${states}.`,
      draftVersion: out.draftVersion,
      lang: out.lang,
      timeline: out.timeline,
      sentences: out.sentences,
    };
  },
});

export const studioVoiceTakeAdd = defineTool({
  name: 'studio_voice_take_add',
  description:
    'Add a voice take to a sentence in one language: the file as src (attached as a new audio artifact) or as artifact (an audio artifact of the scene), durMs, and who made it (adapter, optional voice, model, seed). It records the hash of the sentence\'s text now, so a later text change shows the take as stale. Optional id (default t1, t2, ...), gainDb, pick (default true: it plays). Previews until you repeat it with apply: true and the planHash.',
  write: true,
  schema: z.object({
    scene: sceneArg,
    sentence: sentenceArg,
    lang: langArg,
    src: z.string().optional().describe('Audio file, relative to the film file, or a URL'),
    artifact: z.string().optional().describe('Or: an audio artifact of the scene'),
    durMs: z.number().int().describe('Length of the take, ms'),
    adapter: z.string().describe('What made it: a synthesis adapter id, or "recorded"'),
    voice: z.string().optional(),
    model: z.string().optional(),
    seed: z.number().int().optional(),
    id: z.string().optional().describe('Take id (default: next free t<n>)'),
    gainDb: z.number().optional(),
    sha256: z.string().optional(),
    bytes: z.number().int().optional(),
    pick: z.boolean().optional().describe('Make it the take that plays (default true)'),
    apply: applyArg,
    planHash: planHashArg,
    expectedDraftVersion: expectedDraftVersionArg,
  }),
  run: (args, run) => {
    const made = { adapter: args.adapter, ...(args.voice !== undefined ? { voice: args.voice } : {}), ...(args.model !== undefined ? { model: args.model } : {}), ...(args.seed !== undefined ? { seed: args.seed } : {}) };
    const take = {
      durMs: args.durMs, made,
      ...(args.src !== undefined ? { src: args.src } : {}), ...(args.artifact !== undefined ? { artifact: args.artifact } : {}),
      ...(args.id !== undefined ? { id: args.id } : {}), ...(args.gainDb !== undefined ? { gainDb: args.gainDb } : {}),
      ...(args.sha256 !== undefined ? { sha256: args.sha256 } : {}), ...(args.bytes !== undefined ? { bytes: args.bytes } : {}),
    };
    const opArgs = { sceneId: args.scene, sentenceId: args.sentence, lang: args.lang, take, ...(args.pick !== undefined ? { pick: args.pick } : {}) };
    return runPreviewed(
      run, 'studio_voice_take_add', args, opArgs,
      write((spec, o) => voiceTakeAdd(spec, opArgs, o)),
      (changes) => `${args.sentence} (${args.lang}) has a new take: ${changes.find((c) => c.kind === 'take.add')?.note ?? ''}.`,
      'That take is already there.',
    );
  },
});

export const studioVoiceTakePick = defineTool({
  name: 'studio_voice_take_pick',
  description: 'Pick which take of a sentence plays in a language (studio_audio_get lists them). Previews until you repeat it with apply: true and the planHash.',
  write: true,
  schema: z.object({ scene: sceneArg, sentence: sentenceArg, lang: langArg, take: takeArg, apply: applyArg, planHash: planHashArg, expectedDraftVersion: expectedDraftVersionArg }),
  run: (args, run) => {
    const opArgs = { sceneId: args.scene, sentenceId: args.sentence, lang: args.lang, takeId: args.take };
    return runPreviewed(
      run, 'studio_voice_take_pick', args, opArgs,
      write((spec, o) => voiceTakePick(spec, opArgs, o)),
      () => `${args.sentence} (${args.lang}) now plays take ${args.take}.`,
      `${args.sentence} (${args.lang}) already plays take ${args.take}.`,
    );
  },
});

export const studioVoiceTakeRemove = defineTool({
  name: 'studio_voice_take_remove',
  description:
    'Remove a take of a sentence. If it was the picked one, the newest remaining take plays. Its audio artifact is detached when nothing else uses it (keepArtifact: true keeps it); the file stays on disk. Previews until you repeat it with apply: true and the planHash.',
  write: true,
  schema: z.object({ scene: sceneArg, sentence: sentenceArg, lang: langArg, take: takeArg, keepArtifact: z.boolean().optional(), apply: applyArg, planHash: planHashArg, expectedDraftVersion: expectedDraftVersionArg }),
  run: (args, run) => {
    const opArgs = { sceneId: args.scene, sentenceId: args.sentence, lang: args.lang, takeId: args.take, ...(args.keepArtifact !== undefined ? { keepArtifact: args.keepArtifact } : {}) };
    return runPreviewed(
      run, 'studio_voice_take_remove', args, opArgs,
      write((spec, o) => voiceTakeRemove(spec, opArgs, o)),
      (changes) => `Take ${args.take} of ${args.sentence} (${args.lang}) is removed; ${changes.find((c) => c.kind === 'take.remove')?.note ?? ''}.`,
      'Nothing to remove.',
    );
  },
});

export const studioSfxAdd = defineTool({
  name: 'studio_sfx_add',
  description:
    'Add a sound effect to a scene: the file as src (attached as a new audio artifact) or as artifact, startMs in scene time, optional gainDb (default 0), durMs, id (default fx1, fx2, ...), and anchor {layer, event, offsetMs} to play it on a named event of an engine layer instead (startMs is the fallback when the event is not there). Previews until you repeat it with apply: true and the planHash.',
  write: true,
  schema: z.object({
    scene: sceneArg,
    src: z.string().optional().describe('Audio file, relative to the film file, or a URL'),
    artifact: z.string().optional().describe('Or: an audio artifact of the scene'),
    startMs: z.number().int().describe('Scene time, ms'),
    gainDb: z.number().optional(),
    durMs: z.number().int().optional().describe('Length of the file, ms'),
    id: z.string().optional(),
    anchor: anchorArg.optional(),
    apply: applyArg,
    planHash: planHashArg,
    expectedDraftVersion: expectedDraftVersionArg,
  }),
  run: (args, run) => {
    const sfx = {
      startMs: args.startMs,
      ...(args.src !== undefined ? { src: args.src } : {}), ...(args.artifact !== undefined ? { artifact: args.artifact } : {}),
      ...(args.gainDb !== undefined ? { gainDb: args.gainDb } : {}), ...(args.durMs !== undefined ? { durMs: args.durMs } : {}),
      ...(args.id !== undefined ? { id: args.id } : {}), ...(args.anchor ? { anchor: anchorOf(args.anchor) } : {}),
    };
    const opArgs = { sceneId: args.scene, sfx };
    return runPreviewed(
      run, 'studio_sfx_add', args, opArgs,
      write((spec, o) => sfxAdd(spec, opArgs, o)),
      (changes) => `${args.scene} has a new sound effect: ${changes.find((c) => c.kind === 'sfx.add')?.note ?? ''}.`,
      'That effect is already there.',
    );
  },
});

const anchorOf = (a: z.infer<typeof anchorArg>): { layerId: string; event: string; offsetMs?: number } => ({ layerId: a.layer, event: a.event, ...(a.offsetMs !== undefined ? { offsetMs: a.offsetMs } : {}) });

export const studioSfxSet = defineTool({
  name: 'studio_sfx_set',
  description:
    'Change a sound effect of a scene: startMs, gainDb, durMs, artifact (another audio artifact of the scene), or anchor ({layer, event, offsetMs}; null takes it off). Fields you leave out stay. Previews until you repeat it with apply: true and the planHash.',
  write: true,
  schema: z.object({
    scene: sceneArg,
    sfx: sfxArg,
    startMs: z.number().int().optional(),
    gainDb: z.number().optional(),
    durMs: z.number().int().optional(),
    artifact: z.string().optional(),
    anchor: anchorArg.nullable().optional(),
    apply: applyArg,
    planHash: planHashArg,
    expectedDraftVersion: expectedDraftVersionArg,
  }),
  run: (args, run) => {
    const patch = {
      ...(args.startMs !== undefined ? { startMs: args.startMs } : {}), ...(args.gainDb !== undefined ? { gainDb: args.gainDb } : {}),
      ...(args.durMs !== undefined ? { durMs: args.durMs } : {}), ...(args.artifact !== undefined ? { artifact: args.artifact } : {}),
      ...(args.anchor !== undefined ? { anchor: args.anchor === null ? null : anchorOf(args.anchor) } : {}),
    };
    const opArgs = { sceneId: args.scene, sfxId: args.sfx, patch };
    return runPreviewed(
      run, 'studio_sfx_set', args, opArgs,
      write((spec, o) => sfxSet(spec, opArgs, o)),
      (_c, after) => {
        const fx = after.scenes.find((s) => s.id === args.scene)?.sfx?.find((x) => x.id === args.sfx);
        return fx ? `${args.sfx} of ${args.scene} plays at ${fx.startMs} ms${fx.anchor ? ` (on ${fx.anchor.layerId}.${fx.anchor.event})` : ''}, ${fx.gainDb} dB.` : `${args.sfx} changed.`;
      },
      `${args.sfx} already looks like that.`,
    );
  },
});

export const studioSfxRemove = defineTool({
  name: 'studio_sfx_remove',
  description:
    'Remove a sound effect from a scene. Its audio artifact is detached when nothing else uses it (keepArtifact: true keeps it); the file stays on disk. Previews until you repeat it with apply: true and the planHash.',
  write: true,
  schema: z.object({ scene: sceneArg, sfx: sfxArg, keepArtifact: z.boolean().optional(), apply: applyArg, planHash: planHashArg, expectedDraftVersion: expectedDraftVersionArg }),
  run: (args, run) => {
    const opArgs = { sceneId: args.scene, sfxId: args.sfx, ...(args.keepArtifact !== undefined ? { keepArtifact: args.keepArtifact } : {}) };
    return runPreviewed(
      run, 'studio_sfx_remove', args, opArgs,
      write((spec, o) => sfxRemove(spec, opArgs, o)),
      () => `${args.sfx} is removed from ${args.scene}.`,
      'Nothing to remove.',
    );
  },
});

export const studioMixSet = defineTool({
  name: 'studio_mix_set',
  description:
    'Set the mix, one of two per call. The bed\'s duck under the voice: duck {depthDb, attackMs, releaseMs} (left-out numbers keep their value; the first duck starts from 9 dB, 200 ms, 500 ms), or duck: null to take it off. Or a video layer\'s own sound: scene, layer, and gainDb and/or muted. The bed itself (file, gain, fades) is studio_bed_set. Previews until you repeat it with apply: true and the planHash.',
  write: true,
  schema: z.object({
    duck: z
      .object({ depthDb: z.number().optional(), attackMs: z.number().int().optional(), releaseMs: z.number().int().optional() })
      .nullable()
      .optional()
      .describe('How far the bed ducks under the voice; null: no duck'),
    scene: sceneArg.optional(),
    layer: z.string().optional().describe('Video layer id'),
    gainDb: z.number().optional().describe('Gain of the video layer\'s own sound'),
    muted: z.boolean().optional(),
    apply: applyArg,
    planHash: planHashArg,
    expectedDraftVersion: expectedDraftVersionArg,
  }),
  run: (args, run) => {
    const layerPart = args.scene !== undefined || args.layer !== undefined || args.gainDb !== undefined || args.muted !== undefined;
    if (args.duck !== undefined && layerPart) throw new Refusal('studio_mix_set sets one thing per call: either the bed\'s duck, or a video layer\'s sound (scene, layer, gainDb, muted). Make two calls.', { code: 'BAD_ARGS' });
    if (args.duck !== undefined) {
      const opArgs = { duck: args.duck };
      return runPreviewed(
        run, 'studio_mix_set', args, opArgs,
        write((spec, o) => bedSet(spec, opArgs, o)),
        (_c, after) => (after.bed?.duck ? `The bed ducks ${after.bed.duck.depthDb} dB under the voice (attack ${after.bed.duck.attackMs} ms, release ${after.bed.duck.releaseMs} ms).` : 'The bed no longer ducks under the voice.'),
        args.duck === null ? 'The bed does not duck.' : 'The duck already has those settings.',
      );
    }
    if (args.scene === undefined || args.layer === undefined) throw new Refusal('Name what to mix: duck for the bed, or scene and layer (with gainDb or muted) for a video layer\'s own sound.', { code: 'BAD_ARGS' });
    const opArgs = { sceneId: args.scene, layerId: args.layer, ...(args.gainDb !== undefined ? { gainDb: args.gainDb } : {}), ...(args.muted !== undefined ? { muted: args.muted } : {}) };
    return runPreviewed(
      run, 'studio_mix_set', args, opArgs,
      write((spec, o) => layerAudioSet(spec, opArgs, o)),
      (changes) => `${args.layer} of ${args.scene}: ${changes[0]?.note ?? 'changed'}.`,
      `${args.layer} already sounds like that.`,
    );
  },
});

export const SOUND_TOOLS = [studioAudioGet, studioVoiceTakeAdd, studioVoiceTakePick, studioVoiceTakeRemove, studioSfxAdd, studioSfxSet, studioSfxRemove, studioMixSet] as const;
