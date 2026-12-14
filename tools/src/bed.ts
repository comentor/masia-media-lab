/** The music bed: one film-wide track that plays from film time 0. */
import { z } from 'zod';
import { bedSet } from '@masia-media-lab/spec';
import { runPreviewed } from './common.ts';
import { defineTool, expectedDraftVersionArg } from './define.ts';

export const studioBedSet = defineTool({
  name: 'studio_bed_set',
  summary: 'Sets or removes the film\'s background music, its volume and its fades.',
  description:
    'Set the film\'s music bed: src (media path or URL; null removes it), gainDb (default -14, under the voice), fadeInMs and fadeOutMs. Fields you leave out keep their current value. The bed has its own length: it does not follow scene changes. Previews until you repeat it with apply: true and the preview\'s planHash.',
  write: true,
  schema: z.object({
    src: z.string().nullable().describe('Media path or URL; null removes the bed'),
    gainDb: z.number().optional(),
    fadeInMs: z.number().int().optional(),
    fadeOutMs: z.number().int().optional(),
    apply: z.boolean().optional().describe('Write the change. Without it the call is a preview'),
    planHash: z.string().optional().describe('The planHash the preview returned; needed with apply: true'),
    expectedDraftVersion: expectedDraftVersionArg,
  }),
  run: (args, run) => {
    const opArgs = { src: args.src, gainDb: args.gainDb, fadeInMs: args.fadeInMs, fadeOutMs: args.fadeOutMs };
    return runPreviewed(
      run,
      'studio_bed_set',
      args,
      opArgs,
      (spec) => bedSet(spec, opArgs, { expectedDraftVersion: spec.draft.version }),
      (_changes, after) => (after.bed ? `The music bed is ${after.bed.src} at ${after.bed.gainDb} dB (fade in ${after.bed.fadeInMs} ms, out ${after.bed.fadeOutMs} ms).` : 'The music bed is removed.'),
      args.src === null ? 'The film has no music bed.' : 'The music bed already has those settings.',
    );
  },
});
