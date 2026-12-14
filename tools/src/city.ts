/** The 3D city layer: change its flight. It previews first, like every tool that changes how a picture plays. */
import { z } from 'zod';
import { cityFlight, cityFlightSet, type FilmSpec } from '@masia-media-lab/spec';
import { runPreviewed } from './common.ts';
import { defineTool, expectedDraftVersionArg } from './define.ts';

const num = (what: string): z.ZodOptional<z.ZodNumber> => z.number().optional().describe(what);

/** What the layer shows once the flight is changed: the flight seconds its window covers, and how long it holds the last view. */
function shows(spec: FilmSpec, sceneId: string, layerId: string): Record<string, unknown> {
  const layer = spec.scenes.find((s) => s.id === sceneId)?.layers.find((l) => l.id === layerId);
  if (!layer) return {};
  const flight = cityFlight(layer.params);
  const toS = flight.fromS + (layer.endMs - layer.startMs) / 1000;
  return { flight: { ...flight, toS, holdsLastViewS: Math.max(0, Math.round((toS - flight.flightS) * 1000) / 1000) } };
}

export const studioCityFlightSet = defineTool({
  name: 'studio_city_flight_set',
  summary: 'Changes the camera flight of a 3D city layer: its seed, its length and which stretch of it the scene shows.',
  description:
    'Change the flight of a "city" layer (a seeded 3D city flown by one camera move): seed, fromS (the flight second the layer starts at, 0 to flightS: which stretch of the flight shows), flightS (the whole flight) and the timings holdS, gronoS, nodeS, finalS. Fields you leave out keep their value. The four timings may take at most half of flightS. A scene split leaves each half its own layer: change one half and the seam moves. Previews until you repeat it with apply: true and the preview\'s planHash.',
  write: true,
  schema: z.object({
    scene: z.string().describe('Scene id'),
    layer: z.string().describe('Id of a procedural layer whose generator is "city"'),
    seed: num('City seed, a whole number 0..4294967295'),
    fromS: num('Flight second the layer starts at, 0 to flightS; 0 = from the first home'),
    flightS: num('Length of the whole flight, seconds, 1..20'),
    holdS: num('Hold on the first view before the camera pulls back, seconds'),
    gronoS: num('Near-stop at the second stop, a grono (a family: a heart sphere and nine homes), seconds'),
    nodeS: num('Near-stop at the third stop, a node (twelve families), seconds'),
    finalS: num('Slow drift at the end of the flight, seconds, at least 0.1'),
    apply: z.boolean().optional().describe('Write the change. Without it the call is a preview'),
    planHash: z.string().optional().describe('The planHash the preview returned; needed with apply: true'),
    expectedDraftVersion: expectedDraftVersionArg,
  }),
  run: (args, run) => {
    const opArgs = {
      sceneId: args.scene, layerId: args.layer, seed: args.seed, fromS: args.fromS, flightS: args.flightS,
      holdS: args.holdS, gronoS: args.gronoS, nodeS: args.nodeS, finalS: args.finalS,
    };
    return runPreviewed(
      run,
      'studio_city_flight_set',
      args,
      opArgs,
      (spec) => cityFlightSet(spec, opArgs, { expectedDraftVersion: spec.draft.version }),
      (_changes, after) => {
        const f = cityFlight(after.scenes.find((s) => s.id === args.scene)?.layers.find((l) => l.id === args.layer)?.params);
        return `The city flight of ${args.scene}/${args.layer} is seed ${f.seed}, ${f.flightS} s long, starting at second ${f.fromS}.`;
      },
      'The city flight already looks like that.',
      (_before, after) => shows(after, args.scene, args.layer),
    );
  },
});
