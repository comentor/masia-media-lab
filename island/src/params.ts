/**
 * The knobs of an `island` layer in a film: one zod schema, every field with the value the film's scene 7 uses as its default.
 * Values are numbers, strings and booleans only, because a layer's params are flat. The film spec reserves `timeOffsetMs` for
 * every generator (added to the layer's time before it is drawn), so it is not defined here.
 */
import { z } from "zod";
import { ISLAND_FLIGHT } from "./flight.ts";
import type { VariantName } from "./world.ts";

export const ISLAND_GENERATOR = "island" as const;

/** The three grounds the world builds; the film flies the welded one. */
export const WELDS = ["paste", "crossfade", "weld"] as const satisfies readonly VariantName[];

/** Scene 7 of the film is 31.52 s and the flight 30 s: at this speed the flight ends as the scene does. */
const FILM_SPEED = 0.95;

/**
 * What an editor shows for a knob besides its doc: a human `title`, the `unit` of its value and the `group` it sits in. It rides
 * in the zod metadata, so the JSON Schema of the knobs carries it too.
 */
const knob = (title: string, group: "World" | "Flight", unit?: string) => ({ title, group, ...(unit ? { unit } : {}) });

export const IslandParamsSchema = z
  .object({
    seed: z.number().int().min(0).max(4_294_967_295).default(1).describe("World seed: the same seed grows the same island (its outline, its terrain and the route over it).").meta(knob("Seed", "World")),
    weld: z
      .enum(WELDS)
      .default("weld")
      .describe("Which ground is flown: 'paste' (the real elevation dropped in with a narrow feather), 'crossfade' (a wide plain blend) or 'weld' (the seam the meter scores best).")
      .meta(knob("Ground", "World")),
    startS: z.number().min(0).max(ISLAND_FLIGHT.seconds).default(0).describe(`Flight second the layer starts at (the flight is ${ISLAND_FLIGHT.seconds} s).`).meta(knob("Start at", "Flight", "s")),
    speed: z.number().min(0.05).max(10).default(FILM_SPEED).describe("Flight seconds per layer second. Past the end of the flight the camera holds its last view.").meta(knob("Speed", "Flight", "×")),
    path: z
      .string()
      .default("")
      .describe("A camera path of the scene to fly instead of the island's own flight: the id of a data artifact holding flight keys. Empty: the island's own flight. startS and speed apply to a path too.")
      .meta(knob("Camera path", "Flight")),
  })
  .strict();

export type IslandParams = z.output<typeof IslandParamsSchema>;
export type IslandParamsInput = z.input<typeof IslandParamsSchema>;

/** A full set of knobs, defaults filled in; throws on a bad knob. */
export function islandParams(input: unknown = {}): IslandParams {
  return IslandParamsSchema.parse(input);
}

export const ISLAND_DEFAULTS: IslandParams = Object.freeze(islandParams());
