/**
 * The three tools that change several scenes at once (split, renumber, relay). Each is a dry run until it is
 * called again with the planHash of the dry run: the spec package plans them, and the apply re-plans against
 * the film as it is now and refuses when the plan no longer matches.
 */
import { z } from 'zod';
import { planSceneSplit, planScenesRelay, planScenesRenumber, sceneSplit, scenesRelay, scenesRenumber, totalDurationMs } from '@masia-media-lab/spec';
import { runPlanned, seconds } from './common.ts';
import { defineTool, expectedDraftVersionArg } from './define.ts';

const planHashArg = z.string().optional().describe('The planHash a dry run returned; with it the call applies, without it the call is a dry run');

export const studioSceneSplit = defineTool({
  name: 'studio_scene_split',
  summary: 'Cuts one scene in two just before a chosen sentence of the narration, after showing where the cut falls.',
  description:
    'Cut one scene in two before a sentence (beforeSentence: its id; not the scene\'s first). The cut falls in the silence before that sentence; layers crossing it are split so the seam does not show, the pause moves to the second half, the film keeps its length. Without planHash: a dry run (cut time, both halves, renamed sentence ids). Repeat with its planHash to apply.',
  write: true,
  schema: z.object({
    scene: z.string().describe('Scene id to cut'),
    beforeSentence: z.string().describe('Sentence id the new (second) scene starts with'),
    newId: z.string().optional().describe('Id of the second scene (default: next free sNN)'),
    title: z.string().optional().describe('Title of the second scene (default: "<title> (2)")'),
    planHash: planHashArg,
    expectedDraftVersion: expectedDraftVersionArg,
  }),
  run: (args, run) => {
    const opArgs = { id: args.scene, beforeSentence: args.beforeSentence, newId: args.newId, title: args.title };
    return runPlanned(
      run,
      args,
      {
        plan: (spec) => planSceneSplit(spec, opArgs),
        apply: (spec, planHash) => sceneSplit(spec, { ...opArgs, planHash }, { expectedDraftVersion: spec.draft.version }),
        describe: (p) =>
          `Would cut ${p.sceneId} before sentence ${p.beforeSentence} at ${p.cutMs} ms, in the silence ${p.gap.fromMs}..${p.gap.toMs} ms (rule: ${p.gap.rule}). ` +
          `${p.sceneId} would keep ${p.head.durMs} ms and ${p.head.sentences.length} sentence(s); the new scene ${p.newSceneId} would get ${p.tail.durMs} ms and ${p.tail.sentences.length}. ` +
          `${p.layers.filter((l) => l.where === 'both').length} layer(s) would be split at the cut` +
          `${p.rekeyed.length > 0 ? `, ${p.rekeyed.length} sentence id(s) renamed` : ''}. ` +
          `The film stays ${seconds(p.runtime.afterMs)} long.`,
        say: (_changes, after) => {
          const at = after.scenes.findIndex((s) => s.id === args.scene);
          const added = args.newId ?? after.scenes[at + 1]?.id ?? '?';
          return `Split ${args.scene} before ${args.beforeSentence}: the second half is the new scene ${added}. The film is ${seconds(totalDurationMs(after))} long.`;
        },
        nothing: 'Nothing to change.',
      },
    );
  },
});

export const studioScenesRenumber = defineTool({
  name: 'studio_scenes_renumber',
  summary: 'Renames the scenes s01, s02 and so on in their current order, after showing the old and new names.',
  description:
    'Give every scene the id of its place (s01, s02, ...) after reordering or splitting left gaps. One simultaneous rename: sentence and layer ids that start with a scene id follow it. Refuses if two ids in a scene would collide. Without planHash: a dry run with the old-to-new map (anything outside the film that stores a scene id needs it). Repeat with its planHash to apply.',
  write: true,
  schema: z.object({
    planHash: planHashArg,
    expectedDraftVersion: expectedDraftVersionArg,
  }),
  run: (args, run) =>
    runPlanned(run, args, {
      plan: (spec) => planScenesRenumber(spec, {}),
      apply: (spec, planHash) => scenesRenumber(spec, { planHash }, { expectedDraftVersion: spec.draft.version }),
      describe: (p) => {
        if (p.noop) return 'Every scene already has the id of its place.';
        const moved = p.mapping.filter((m) => m.from !== m.to);
        return `Would rename ${moved.length} scene(s): ${moved.map((m) => `${m.from} -> ${m.to}`).join(', ')}; ${p.rekeyed.length} layer, shelf or sentence id(s) follow their scene.`;
      },
      say: (changes) => `Scenes renumbered (${changes.length} change${changes.length === 1 ? '' : 's'}).`,
      nothing: 'Every scene already has the id of its place.',
    }),
});

export const studioScenesRelay = defineTool({
  name: 'studio_scenes_relay',
  summary: 'Moves every scene after a given one later or earlier by lengthening or shortening that scene\'s pause, after showing which scenes move.',
  description:
    'Move everything after a scene: deltaMs > 0 pushes later scenes right (adds pause after it), deltaMs < 0 pulls them left using its pause, then its empty tail. Recorded material is never cut; a pull that would is refused with the amount that fits. Without planHash: a dry run listing each scene that moves. Repeat with its planHash to apply.',
  write: true,
  schema: z.object({
    scene: z.string().describe('The scene whose room changes; every played scene after it moves'),
    deltaMs: z.number().int().describe('Positive pushes later scenes right, negative pulls them left'),
    planHash: planHashArg,
    expectedDraftVersion: expectedDraftVersionArg,
  }),
  run: (args, run) => {
    const opArgs = { fromId: args.scene, deltaMs: args.deltaMs };
    return runPlanned(run, args, {
      plan: (spec) => planScenesRelay(spec, opArgs),
      apply: (spec, planHash) => scenesRelay(spec, { ...opArgs, planHash }, { expectedDraftVersion: spec.draft.version }),
      describe: (p) => {
        if (p.noop) return p.reason === 'last-scene' ? `${p.fromId} is the last scene: nothing comes after it to move.` : 'A delta of 0 moves nothing.';
        const shown = p.moves.slice(0, 6).map((m) => `${m.sceneId} ${m.fromStartMs} -> ${m.toStartMs} ms`);
        return (
          `Would ${p.deltaMs > 0 ? 'push' : 'pull'} ${p.moves.length} later scene(s) by ${Math.abs(p.deltaMs)} ms: ${shown.join(', ')}${p.moves.length > shown.length ? ', ...' : ''}. ` +
          `${p.fromId}: pause ${p.edit?.pauseMs.from} -> ${p.edit?.pauseMs.to} ms, length ${p.edit?.durMs.from} -> ${p.edit?.durMs.to} ms. ` +
          `The film would be ${seconds(p.runtime.afterMs)} long.${p.bed ? ' The music bed keeps its own length.' : ''}`
        );
      },
      say: (_changes, after) => `Relayed from ${args.scene} by ${args.deltaMs} ms. The film is ${seconds(totalDurationMs(after))} long.`,
      nothing: `Relaying ${args.scene} by ${args.deltaMs} ms changes nothing.`,
    });
  },
});
