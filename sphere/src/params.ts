/**
 * Every knob of the sphere layer, in one zod schema. A film layer's `params` is flat (number, string or boolean), so every knob
 * here is one of those; the schema checks a whole `params` object or a patch of it, fills the defaults, and is the only place a
 * default lives. The defaults are the film timings as the package first drew scene 4 ("The button"): a layer that sets none of
 * the nest's and capsule's knobs moves them by those timings, and its frames are the same bytes as before the knobs below grew.
 * A layer that sets them is moved by its own values. `FILM_SCENES` holds what each of the four scenes sets over the defaults.
 *
 * Time: every motion knob counts in WORLD seconds, w = (t + timeOffsetMs / 1000) / slowmo, where t is the layer-local second.
 * With slowmo 10 one second of the film is a tenth of a second of the world.
 */
import { z } from 'zod';

/** The generator id a film layer names to draw this package. */
export const SPHERE_GENERATOR = 'sphere' as const;

/** What is drawn: the home sphere with its nest, the capsule alone, or the capsule in (or leaving) the nest. */
export const SUBJECTS = ['city', 'capsule', 'both'] as const;
export type Subject = (typeof SUBJECTS)[number];

/** Skin tone: one age for every scute, or scutes of different ages (seeded by `seed`). */
export const TONES = ['uniform', 'patina'] as const;

/** How the camera's move in eases (`camMoveEase`). */
export const CAM_EASES = ['log', 'linear'] as const;

/** What the camera looks at. */
export const CAM_TARGETS = ['subject', 'nest', 'ball'] as const;

/** The two skins that ship with the package (ids of `artifacts.json`). */
export const SKIN_IDS = { film: 'skin-film', contrast: 'skin-contrast' } as const;

const unit = (dflt: number, doc: string) => z.number().min(0).max(1).default(dflt).describe(doc);
/** A start time in world seconds; -1 means "never": the knob keeps its start value. */
const startAt = (dflt: number, doc: string) => z.number().min(-1).max(3600).default(dflt).describe(doc);
const duration = (dflt: number, doc: string) => z.number().min(0.01).max(3600).default(dflt).describe(doc);

export const sphereParamsSchema = z
  .object({
    subject: z.enum(SUBJECTS).default('both').describe("'city': the home sphere and its nest, no capsule. 'capsule': the capsule alone, centred. 'both': the capsule in its nest on the home sphere."),
    open: unit(0, 'Nest petals at the start: 0 closed (flush with the skin), 1 open (110 degrees out). One function opens all four.'),
    openAtS: startAt(0.1, 'World second the petals start to open toward 1; -1 keeps `open` as it is.'),
    openS: duration(0.5, 'World seconds the petals take from `open` to 1 (smootherstep).'),
    eject: unit(0, 'Capsule travel at the start: 0 docked in the cradle, 0.5 at the end of the rails, 1 released and one release distance along the rim.'),
    ejectAtS: startAt(0.65, 'World second the capsule starts to travel toward 1; -1 keeps `eject` as it is.'),
    ejectS: duration(1.2, 'World seconds the capsule takes from `eject` to 1 (smootherstep).'),
    releaseM: z.number().min(0).max(1000).default(33.8).describe('How far the released capsule flies along the rim at eject = 1, metres (release speed x a quarter turn of the home sphere: 16.6 m/s x 2.03 s).'),
    hatch: unit(0, "Capsule's top hatch at the start: 0 closed, 1 open (110 degrees)."),
    hatchAtS: startAt(-1, 'World second the top hatch starts to open toward 1; -1 (the film) keeps `hatch` as it is.'),
    hatchS: duration(0.5, 'World seconds the top hatch takes from `hatch` to 1 (smootherstep).'),
    roll: z.number().min(-10_000).max(10_000).default(0).describe('Capsule roll angle at the start, radians, about `rollAxis`.'),
    rollRate: z.number().min(-100).max(100).default(0).describe('Roll speed, radians per world second.'),
    rollAxis: z.number().min(-7).max(7).default(0).describe("Azimuth of the roll axis in the capsule's own horizontal plane, radians (0: its +Z, the pilot's right)."),
    skin: z.string().min(1).max(200).default(SKIN_IDS.film).describe('Artifact id of the skin texture (a 16 x 10 scute atlas): the same image dresses the home sphere (2 x 2 tiles) and the capsule (1 tile).'),
    tone: z.enum(TONES).default('uniform').describe("'uniform': every scute as the atlas paints it. 'patina': each scute also aged by the seed (fresh turquoise to dark olive)."),
    seed: z.number().int().min(0).max(4_294_967_295).default(1).describe('Seed of the patina: the same seed ages the same scutes.'),
    charge: unit(0.06, "Glow of the capsule's amber seams (its heart's charge)."),
    heat: unit(0, 'Re-entry glow of the capsule: an orange skin and a halo (scene 5).'),
    second: z.boolean().default(false).describe('A second home sphere in the scene: the same model and skin, placed by the knobs below. Off in the film.'),
    secondDist: z.number().min(0).max(100_000).default(160).describe("Centre of the home sphere to the second's centre, metres (the home sphere is 33.02 m across). The defaults of the placement put it behind the home sphere, right of it in the cameras of scenes 3 and 4."),
    secondAz: z.number().min(-720).max(720).default(119).describe("Where the second sphere stands, degrees around the home sphere's axis: 0 straight out of the nest, 90 along the rim (where the capsule flies)."),
    secondEl: z.number().min(-89).max(89).default(-7).describe("Where the second sphere stands, degrees above the home sphere's equator."),
    secondScale: z.number().min(0.05).max(20).default(1).describe('Size of the second sphere against the home sphere: 1 is the same 33.02 m.'),
    secondSpin: z.number().min(-720).max(720).default(-50).describe("Rotation phase of the second sphere about its own axis, degrees: 0 turns its nest the way the home sphere's faces (+Z), -90 turns it to face back at the home sphere when it stands at az 90."),
    secondNest: z.boolean().default(true).describe('The second sphere has its own nest (four petals, rails, cradle; no capsule in it); off: a whole skin.'),
    secondOpen: unit(0, "The second sphere's nest petals: 0 closed, 1 open. Held; no ramp."),
    camTarget: z.enum(CAM_TARGETS).default('nest').describe("'subject': the centre of what is drawn. 'nest': the nest's mouth on the home sphere. 'ball': the capsule, wherever it is."),
    camDist: z.number().min(1).max(100_000).default(42).describe('Eye to target, metres.'),
    camDistFrom: z.number().min(0).max(100_000).default(0).describe('Eye to target at world second 0 when the camera moves in (scene 3), metres; 0 = no move.'),
    camMoveS: z.number().min(0).max(3600).default(0).describe('World seconds of the move from `camDistFrom` to `camDist` (smootherstep, in log distance or in distance: `camMoveEase`).'),
    camMoveEase: z.enum(CAM_EASES).default('log').describe("How the move eases: 'log' (smootherstep in log distance: the size on screen grows evenly) or 'linear' (smootherstep in distance: a fly-in at a steady speed, far away for long, then close fast)."),
    camAz: z.number().min(-720).max(720).default(28).describe("Camera azimuth around the home sphere's axis, degrees; 0 faces the nest."),
    camAzRate: z.number().min(-360).max(360).default(0).describe('Azimuth drift, degrees per world second.'),
    camEl: z.number().min(-89).max(89).default(14).describe('Camera elevation above the equator, degrees.'),
    camFov: z.number().min(5).max(120).default(35).describe('Vertical field of view, degrees.'),
    slowmo: z.number().min(0.01).max(1000).default(10).describe('Time divisor: one layer second is 1/slowmo world seconds (10 = the film\'s x10 slow motion).'),
    bg: z.string().regex(/^(#[0-9a-fA-F]{6})?$/).default('').describe("Background colour '#rrggbb'; empty = transparent, so the layers under it show."),
    timeOffsetMs: z.number().int().min(0).default(0).describe('Reserved by the film spec: added to layer-local time before drawing.'),
  })
  .strict();

/** A full set of knobs, defaults filled in. */
export type SphereParams = z.output<typeof sphereParamsSchema>;
/** What a film layer may write: any subset. */
export type SphereParamsInput = z.input<typeof sphereParamsSchema>;
export type SphereKnob = keyof SphereParams;

/** Every knob at its default: the timings the package first drew scene 4 with (a layer with no params gets these). */
export const SPHERE_DEFAULTS: SphereParams = Object.freeze(sphereParamsSchema.parse({}));

/** Parse and fill a layer's params; throws a zod error naming the knob on a bad value (e.g. `open: 2`). */
export function sphereParams(input: unknown = {}): SphereParams {
  return sphereParamsSchema.parse(input);
}

/** Check a patch against the schema without filling it: what `studio_engine_params_set` applies. Returns the problems, or []. */
export function patchProblems(patch: unknown): string[] {
  const r = sphereParamsSchema.partial().safeParse(patch);
  return r.success ? [] : r.error.issues.map((i) => `${i.path.join('.') || '(params)'}: ${i.message}`);
}

/** The schema as JSON Schema (2020-12): defaults, ranges, enums and docs for an editor or an agent tool. */
export const sphereParamsJsonSchema = z.toJSONSchema(sphereParamsSchema, { io: 'input' });

/** The film's four scenes on this layer. */
export const FILM_SCENE_IDS = ['s03', 's04', 's05', 's06'] as const;
export type FilmSceneId = (typeof FILM_SCENE_IDS)[number];

export interface FilmScene {
  readonly title: string;
  /** Length of the scene in the cut, seconds (`spec/examples/lore-12.json`). */
  readonly durS: number;
  /** What the scene changes against the defaults. */
  readonly params: SphereParamsInput;
}

/**
 * What each scene sets. The timings and cameras of scenes 3 and 4 are matched to the public cut (`media/film-vs-engine-s03.jpg`,
 * `-s04.jpg`): scene 3 flies in at a steady speed from 5 km, so the sphere stays a dot for half the shot and fills a third of the
 * frame height at the end; scene 4 holds the home sphere on the left with the nest on its right, opens the petals from second 1
 * to 4 of the shot, starts the capsule on its rails at second 2.5, has it at the mouth at 6 and lets it go by 9.5. The film shows no second home sphere, so
 * `second` stays off. Scenes 5 and 6 are chosen for this package; the durations are the scenes' own (`spec/examples/lore-12.json`).
 */
export const FILM_SCENES: Readonly<Record<FilmSceneId, FilmScene>> = {
  s03: {
    title: 'Bam',
    durS: 25.84,
    params: { openAtS: -1, ejectAtS: -1, slowmo: 1, camTarget: 'subject', camDist: 160, camDistFrom: 5000, camMoveS: 25.84, camMoveEase: 'linear', camAz: -40, camAzRate: 1.2, camEl: 10 },
  },
  s04: { title: 'The button', durS: 19.28, params: { openS: 0.3, ejectAtS: 0.25, releaseM: 45, camAz: -28, camDist: 52 } },
  s05: {
    title: 'Missing pieces',
    durS: 18.16,
    params: { subject: 'capsule', openAtS: -1, ejectAtS: -1, slowmo: 1, heat: 1, charge: 0.6, rollRate: 2.4, rollAxis: 0.4, camTarget: 'ball', camDist: 16, camAz: 20, camEl: 8 },
  },
  s06: {
    title: 'Signal lost',
    durS: 25.42,
    params: { subject: 'capsule', openAtS: -1, ejectAtS: -1, slowmo: 1, heat: 0, charge: 0.06, roll: 1.1, rollRate: 0.35, rollAxis: 0.4, camTarget: 'ball', camDist: 13, camAz: -25, camEl: 12 },
  },
};

/** The full params of a film scene. */
export const filmParams = (id: FilmSceneId, over: SphereParamsInput = {}): SphereParams =>
  sphereParams({ ...FILM_SCENES[id].params, ...over });

/** One knob in the shape of the film spec's generator table (`spec/src/generators.ts` ParamDef), plus the options of an enum. */
export interface KnobDef {
  readonly type: 'number' | 'string' | 'boolean';
  readonly default: number | string | boolean;
  readonly min?: number;
  readonly max?: number;
  readonly integer?: boolean;
  readonly options?: readonly string[];
  readonly doc: string;
}

interface JsonProp { type?: string; default?: unknown; minimum?: number; maximum?: number; enum?: string[]; description?: string }

/** The knobs as a generator table, read off the JSON Schema (so it cannot drift from the zod schema). */
export function knobDefs(): Record<string, KnobDef> {
  const props = (sphereParamsJsonSchema as { properties: Record<string, JsonProp> }).properties;
  const out: Record<string, KnobDef> = {};
  for (const [name, p] of Object.entries(props)) {
    const integer = p.type === 'integer';
    out[name] = {
      type: integer ? 'number' : (p.type as KnobDef['type']),
      default: p.default as KnobDef['default'],
      ...(p.minimum !== undefined ? { min: p.minimum } : {}),
      ...(p.maximum !== undefined ? { max: p.maximum } : {}),
      ...(integer ? { integer: true } : {}),
      ...(p.enum ? { options: p.enum } : {}),
      doc: p.description ?? '',
    };
  }
  return out;
}

/** How an editor groups and names the knobs. Every knob of the schema has one entry (a test holds the two together). */
export interface KnobUi {
  readonly group: string;
  readonly label: string;
}

export const KNOB_GROUPS = ['What is drawn', 'Nest and capsule', 'Capsule', 'Second sphere', 'Skin', 'Camera', 'Time'] as const;

export const SPHERE_KNOB_UI: Readonly<Record<Exclude<SphereKnob, 'timeOffsetMs'>, KnobUi & { readonly group: (typeof KNOB_GROUPS)[number] }>> = {
  subject: { group: 'What is drawn', label: 'Subject' },
  bg: { group: 'What is drawn', label: 'Background' },
  open: { group: 'Nest and capsule', label: 'Petals open' },
  openAtS: { group: 'Nest and capsule', label: 'Open at' },
  openS: { group: 'Nest and capsule', label: 'Open over' },
  eject: { group: 'Nest and capsule', label: 'Eject' },
  ejectAtS: { group: 'Nest and capsule', label: 'Eject at' },
  ejectS: { group: 'Nest and capsule', label: 'Eject over' },
  releaseM: { group: 'Nest and capsule', label: 'Release distance' },
  hatch: { group: 'Nest and capsule', label: 'Hatch' },
  hatchAtS: { group: 'Nest and capsule', label: 'Hatch at' },
  hatchS: { group: 'Nest and capsule', label: 'Hatch over' },
  roll: { group: 'Capsule', label: 'Roll' },
  rollRate: { group: 'Capsule', label: 'Roll rate' },
  rollAxis: { group: 'Capsule', label: 'Roll axis' },
  charge: { group: 'Capsule', label: 'Charge' },
  heat: { group: 'Capsule', label: 'Heat' },
  second: { group: 'Second sphere', label: 'Second sphere' },
  secondDist: { group: 'Second sphere', label: 'Distance' },
  secondAz: { group: 'Second sphere', label: 'Around' },
  secondEl: { group: 'Second sphere', label: 'Above' },
  secondScale: { group: 'Second sphere', label: 'Scale' },
  secondSpin: { group: 'Second sphere', label: 'Spin phase' },
  secondNest: { group: 'Second sphere', label: 'Own nest' },
  secondOpen: { group: 'Second sphere', label: 'Its petals open' },
  skin: { group: 'Skin', label: 'Skin' },
  tone: { group: 'Skin', label: 'Tone' },
  seed: { group: 'Skin', label: 'Patina seed' },
  camTarget: { group: 'Camera', label: 'Look at' },
  camDist: { group: 'Camera', label: 'Distance' },
  camDistFrom: { group: 'Camera', label: 'Distance from' },
  camMoveS: { group: 'Camera', label: 'Move over' },
  camMoveEase: { group: 'Camera', label: 'Move ease' },
  camAz: { group: 'Camera', label: 'Azimuth' },
  camAzRate: { group: 'Camera', label: 'Azimuth drift' },
  camEl: { group: 'Camera', label: 'Elevation' },
  camFov: { group: 'Camera', label: 'Field of view' },
  slowmo: { group: 'Time', label: 'Slow motion' },
};
