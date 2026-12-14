/**
 * Every knob of the comic-flip engine, as one flat zod object: a layer's `params` is flat (number, string or boolean), so a
 * panel's knobs are spelled `s3.word.en`, `s3.on`, and so on. The defaults are the values the film was made with (scene 10).
 *
 * What the knobs move:
 * - `lang` picks the narration whose word table drives the flips (`words.<lang>` names that table among the scene's artifacts).
 * - Each of the seven panels `s1`...`s7` flips on its word: `sN.word.<lang>` is the word looked up in the table (its `sN.nth`-th
 *   match, counting from 1), `sN.on` switches the panel's flip off, `sN.before` names the picture the panel shows until then (pasted over the page),
 *   `sN.after` the picture its pieces turn into.
 * - `wave.*` is the wave of pieces inside one panel: it starts at `wave.cx, wave.cy`, takes `wave.ms` from the nearest live piece
 *   to the farthest (`wave.order` "out" = nearest first), and each piece turns over in `wave.flipMs`. `wave.anchor` "start" begins
 *   the wave on the first sound of the word; "end" finishes the panel there instead (the wave runs before the word).
 * - `lattice.*` is the tiling of Gosper islands the pieces are cut from: one tiling for the whole frame, centred on Masia.
 * - `diff.*` decides which pieces turn at all: a piece whose "before" and "after" differ in fewer than `diff.frac` of its pixels
 *   (by more than `diff.levels` on some channel) stays still.
 * - `flip.*` is the look of a turning card.
 * - `match.*` is how strictly a heard word must equal the wanted one (whisper hears "ratuyete" for "ryatuyete").
 */
import { z } from 'zod';

/** The narrations the film has word tables for. A language outside this list is refused by the schema. */
export const LANGS = ['en', 'uk', 'de'] as const;
export type Lang = (typeof LANGS)[number];

/** The seven comic panels of the page, in reading order (top row left to right, middle row, bottom row). */
export const PANEL_IDS = ['s1', 's2', 's3', 's4', 's5', 's6', 's7'] as const;
export type PanelId = (typeof PANEL_IDS)[number];

const ms = z.number().int().min(0).max(600_000).meta({ unit: 'ms' });
const px = z.number().min(-10_000).max(10_000).meta({ unit: 'px' });
const share = z.number().min(0).max(1);
const ref = z.string().max(64);
const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'a colour is #rrggbb');

/** The word each panel flips on, per narration. English: the published English cut; Ukrainian and German: those cuts. */
const WORDS: Readonly<Record<PanelId, Readonly<Record<Lang, string>>>> = {
  s1: { en: 'plans', uk: 'плани', de: 'Pläne' },
  s2: { en: 'stories', uk: 'історії', de: 'Geschichten' },
  s3: { en: 'disaster', uk: 'бюрократію', de: 'Desaster' },
  s4: { en: 'close', uk: 'поруч', de: 'Nähe' },
  s5: { en: 'solutions', uk: 'рішення', de: 'Lösungen' },
  s6: { en: 'texts', uk: 'тексти', de: 'Texte' },
  s7: { en: 'chaos', uk: 'хаос', de: 'Chaos' },
};

type PanelShape<I extends string> = { [K in `${I}.on`]: z.ZodDefault<z.ZodBoolean> } & {
  [K in `${I}.word.${Lang}`]: z.ZodDefault<z.ZodString>;
} & { [K in `${I}.nth`]: z.ZodDefault<z.ZodNumber> } & { [K in `${I}.before` | `${I}.after`]: z.ZodDefault<z.ZodString> };

function panel<I extends PanelId>(id: I): PanelShape<I> {
  return {
    [`${id}.on`]: z.boolean().default(true),
    [`${id}.word.en`]: z.string().min(1).max(40).default(WORDS[id].en),
    [`${id}.word.uk`]: z.string().min(1).max(40).default(WORDS[id].uk),
    [`${id}.word.de`]: z.string().min(1).max(40).default(WORDS[id].de),
    [`${id}.nth`]: z.number().int().min(1).max(20).default(1),
    [`${id}.before`]: ref.default(`before-${id}`),
    [`${id}.after`]: ref.default(`after-${id}`),
  } as PanelShape<I>;
}

/** The group an editor shows a knob in, from its name: the scene, the artifacts, one panel, or a `prefix.` family. */
export function groupOf(name: string): string {
  if (name === 'lang' || name === 'durMs') return 'Scene';
  if (name === 'base' || name === 'layout' || name.startsWith('words.')) return 'Artifacts';
  const panelId = /^s([1-7])\./.exec(name);
  if (panelId) return `Panel ${panelId[1]}`;
  const families: Record<string, string> = { wave: 'Wave', lattice: 'Lattice', diff: 'Which pieces turn', flip: 'Card look', match: 'Word match' };
  return families[name.split('.')[0] ?? ''] ?? 'Other';
}

/**
 * Every knob with the `group` an editor shows it in and, when its name ends in `Ms` or `Px` (or it is built on `ms` or `px`),
 * its `unit`, in the zod metadata, so the JSON Schema of the knobs carries them. The label stays the knob's name.
 */
function grouped<S extends Record<string, z.ZodType>>(shape: S): S {
  return Object.fromEntries(
    Object.entries(shape).map(([name, field]) => {
      const unit = /Ms$/.test(name) ? 'ms' : /Px$/.test(name) ? 'px' : undefined;
      return [name, field.meta({ group: groupOf(name), ...(unit ? { unit } : {}) })];
    }),
  ) as S;
}

export const ComicFlipParamsSchema = z
  .object(grouped({
    lang: z.enum(LANGS).default('en'),
    /** Scene length, ms: every enabled flip must be over before it. */
    durMs: ms.min(1).default(24_860),
    /** Artifact ids: the page at frame 0 (frames, gutters, Masia's panel), the page geometry, the word tables. */
    base: ref.default('page-before'),
    layout: ref.default('layout'),
    'words.en': ref.default('words-en'),
    'words.uk': ref.default('words-uk'),
    'words.de': ref.default('words-de'),
    ...panel('s1'),
    ...panel('s2'),
    ...panel('s3'),
    ...panel('s4'),
    ...panel('s5'),
    ...panel('s6'),
    ...panel('s7'),
    'wave.anchor': z.enum(['start', 'end']).default('start'),
    'wave.order': z.enum(['out', 'in']).default('out'),
    'wave.ms': ms.max(10_000).default(600),
    'wave.flipMs': ms.min(1).max(10_000).default(260),
    'wave.offsetMs': z.number().int().min(-10_000).max(10_000).default(0),
    'wave.cx': px.default(960),
    'wave.cy': px.default(540),
    'lattice.sidePx': z.number().min(20).max(1000).default(110),
    'lattice.cx': px.default(960),
    'lattice.cy': px.default(540),
    'lattice.mirror': z.boolean().default(false),
    'diff.levels': z.number().int().min(0).max(255).default(24),
    'diff.frac': share.default(0.02),
    'flip.axis': z.enum(['dominant', 'radial']).default('dominant'),
    'flip.shadowAlpha': share.default(0.4),
    'flip.backLight': share.default(0.28),
    'flip.lift': z.number().min(0).max(0.5).default(0.045),
    'flip.edgeColor': hex.default('#fffaec'),
    'flip.edgeAlpha': share.default(0.9),
    'flip.edgeWidthPx': z.number().min(0).max(20).default(3),
    'match.maxEdits': z.number().int().min(0).max(3).default(1),
    'match.editsFromLen': z.number().int().min(1).max(20).default(5),
  }))
  .strict();

export type ComicFlipParams = z.infer<typeof ComicFlipParamsSchema>;
/** What a layer may hold: any subset of the knobs; the rest take the film's values. */
export type ComicFlipParamsInput = z.input<typeof ComicFlipParamsSchema>;

/** The film's values. */
export const COMIC_FLIP_DEFAULTS: ComicFlipParams = ComicFlipParamsSchema.parse({});

/** Parse a layer's `params`: unknown keys, wrong types and out-of-range values throw a ZodError naming the key. */
export function parseComicFlipParams(raw: unknown): ComicFlipParams {
  return ComicFlipParamsSchema.parse(raw ?? {});
}

/** One panel's knobs, read out of the flat object. */
export function panelParams(p: ComicFlipParams, id: PanelId): { on: boolean; word: string; nth: number; before: string; after: string } {
  const r = p as unknown as Record<string, unknown>;
  return { on: r[`${id}.on`] as boolean, word: r[`${id}.word.${p.lang}`] as string, nth: r[`${id}.nth`] as number, before: r[`${id}.before`] as string, after: r[`${id}.after`] as string };
}

/**
 * A film layer's params with `lang` filled in from the language the film plays in (its voice, and the preview's), so a German
 * cut flips on the German words without a German copy of the layer. A layer that names its own `lang` keeps it; a playing
 * language without a word table leaves the default (`en`).
 */
export function withPlayingLang<P extends Readonly<Record<string, unknown>>>(params: P, playing: string | undefined): P {
  if (params['lang'] !== undefined || playing === undefined || !(LANGS as readonly string[]).includes(playing)) return params;
  return { ...params, lang: playing };
}

/** The artifact id of the word table of the chosen language. */
export const wordsRef = (p: ComicFlipParams): string => (p as unknown as Record<string, string>)[`words.${p.lang}`] as string;
