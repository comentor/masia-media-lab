/** The character overlay: attach it to a scene, set when it is on screen, turn its porthole frame on or off. */
import { z } from 'zod';
import { masiaAttach, masiaSeat, masiaSpan } from '@masia-media-lab/spec';
import { runWrite } from './common.ts';
import { defineTool, expectedDraftVersionArg } from './define.ts';

const sceneArg = z.string().describe('Scene id');

export const studioMasiaAttach = defineTool({
  name: 'studio_masia_attach',
  summary: 'Puts the narrator character on a scene.',
  description:
    'Put the character on a scene (one per scene). By default she is on screen for the narration window (the whole scene when it has no narration), sitting lower right. startMs/endMs set another window; seat {x, y, scale, tiltDeg} moves her; porthole frames her. Refused when she is already there: use studio_masia_span.',
  write: true,
  schema: z.object({
    scene: sceneArg,
    startMs: z.number().int().optional().describe('Scene-local start, default the first sentence'),
    endMs: z.number().int().optional().describe('Scene-local end, default the last sentence end'),
    seat: z
      .object({
        x: z.number().optional().describe('0..1 across the frame'),
        y: z.number().optional().describe('0..1 down the frame'),
        scale: z.number().optional(),
        tiltDeg: z.number().optional(),
      })
      .optional(),
    porthole: z.boolean().optional(),
    expectedDraftVersion: expectedDraftVersionArg,
  }),
  run: (args, run) =>
    runWrite(
      run,
      args.expectedDraftVersion,
      (spec) =>
        masiaAttach(spec, { sceneId: args.scene, startMs: args.startMs, endMs: args.endMs, seat: args.seat, porthole: args.porthole }, { expectedDraftVersion: spec.draft.version }),
      (changes) => {
        const to = changes[0]?.to as { startMs: number; endMs: number } | undefined;
        return `Masia is on ${args.scene} from ${to?.startMs} to ${to?.endMs} ms.`;
      },
    ),
});

export const studioMasiaSpan = defineTool({
  name: 'studio_masia_span',
  summary: 'Changes when the narrator character is on screen in a scene.',
  description:
    'Change when the character is on screen in a scene: scene-local startMs and endMs, start before end, end inside the scene. She must already be attached (studio_masia_attach).',
  write: true,
  schema: z.object({
    scene: sceneArg,
    startMs: z.number().int(),
    endMs: z.number().int(),
    expectedDraftVersion: expectedDraftVersionArg,
  }),
  run: (args, run) =>
    runWrite(
      run,
      args.expectedDraftVersion,
      (spec) => masiaSpan(spec, { sceneId: args.scene, startMs: args.startMs, endMs: args.endMs }, { expectedDraftVersion: spec.draft.version }),
      () => `Masia is on ${args.scene} from ${args.startMs} to ${args.endMs} ms.`,
      `Masia is already on ${args.scene} for that span.`,
    ),
});

export const studioMasiaPorthole = defineTool({
  name: 'studio_masia_porthole',
  summary: 'Turns the round window frame around the narrator character on or off in a scene.',
  description: 'Turn the round porthole frame around the character on or off for one scene. She must already be attached (studio_masia_attach).',
  write: true,
  schema: z.object({
    scene: sceneArg,
    porthole: z.boolean().describe('true = framed in the porthole'),
    expectedDraftVersion: expectedDraftVersionArg,
  }),
  run: (args, run) =>
    runWrite(
      run,
      args.expectedDraftVersion,
      (spec) => masiaSeat(spec, { sceneId: args.scene, porthole: args.porthole }, { expectedDraftVersion: spec.draft.version }),
      () => `Masia's porthole on ${args.scene} is ${args.porthole ? 'on' : 'off'}.`,
      `The porthole on ${args.scene} is already ${args.porthole ? 'on' : 'off'}.`,
    ),
});
