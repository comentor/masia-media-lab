/**
 * Every knob of the papyrus engine, as one flat zod object: a layer's `params` is flat (number, string or boolean). The defaults
 * are the values the film was made with (scene 11, "The brief").
 *
 * What the knobs move, in the order things happen on screen:
 * - `start` is the frame the scene begins on (an artifact: the last frame of scene 10); until `peel.startMs` nothing moves.
 * - `reassemble.*`: the old frame comes apart in Gosper-island pieces (the same tiling as scene 10, centred on Masia) and the
 *   pieces of `background` fly in and sit down; both waves run from the centre outwards.
 * - `rollers.*`, `papyrus.*`: two rollers appear in the middle, and between `tl.<lang>.spreadFromMs` and `spreadToMs` they part to
 *   the sheet's open edges, unrolling the `sheet` picture between them. `hands.*` are the two glowing fists that bump and pull.
 * - `puzzle.*`: glass islands land on the open sheet in a wave from left to right; the islands under the letters are sockets.
 * - `stones.*`, `letter.*`, `light.*`: one twelve-sided stone per letter of `text.<lang>`, all appearing at once in their sockets,
 *   spinning in place, then settling on their letter one after another; the last one lands at `settle.lastEndMs`.
 * - `hallelujah.*`: when the last letter lands, rays from above, a warm bloom and falling sparkles.
 * - `tl.<lang>.*` are the moments tied to the narration of that language (the film's own numbers per voice).
 */
import { z } from 'zod';

/** The narrations the film has. A language outside this list is refused by the schema. */
export const LANGS = ['en', 'uk', 'de'] as const;
export type Lang = (typeof LANGS)[number];

const ms = z.number().int().min(0).max(600_000).meta({ unit: 'ms' });
const dur = z.number().int().min(1).max(60_000).meta({ unit: 'ms' });
const px = z.number().min(-10_000).max(10_000).meta({ unit: 'px' });
const share = z.number().min(0).max(1);
const ref = z.string().min(1).max(64);
const text = z.string().min(1).max(40);

/** The moments of one narration, ms from the start of the scene. The film's English numbers differ from the Ukrainian ones. */
const TIMELINE: Readonly<Record<Lang, { pulseMs: number; bumpMs: number; spreadFromMs: number; spreadToMs: number; puzzleStartMs: number }>> = {
  en: { pulseMs: 5080, bumpMs: 9080, spreadFromMs: 9540, spreadToMs: 10_920, puzzleStartMs: 11_050 },
  uk: { pulseMs: 5640, bumpMs: 9900, spreadFromMs: 10_140, spreadToMs: 12_020, puzzleStartMs: 12_150 },
  // the German cut ran on the Ukrainian moments
  de: { pulseMs: 5640, bumpMs: 9900, spreadFromMs: 10_140, spreadToMs: 12_020, puzzleStartMs: 12_150 },
};

const tl = <L extends Lang>(l: L) =>
  ({
    [`tl.${l}.pulseMs`]: ms.default(TIMELINE[l].pulseMs),
    [`tl.${l}.bumpMs`]: ms.default(TIMELINE[l].bumpMs),
    [`tl.${l}.spreadFromMs`]: ms.default(TIMELINE[l].spreadFromMs),
    [`tl.${l}.spreadToMs`]: ms.default(TIMELINE[l].spreadToMs),
    [`tl.${l}.puzzleStartMs`]: ms.default(TIMELINE[l].puzzleStartMs),
  }) as { [K in `tl.${L}.${'pulseMs' | 'bumpMs' | 'spreadFromMs' | 'spreadToMs' | 'puzzleStartMs'}`]: z.ZodDefault<typeof ms> };

const FAMILIES: Readonly<Record<string, string>> = {
  text: 'Phrase',
  reassemble: 'Reassemble',
  peel: 'Peel',
  land: 'Land',
  pulse: 'Pulse',
  rollers: 'Rollers',
  papyrus: 'Sheet',
  hands: 'Hands',
  puzzle: 'Puzzle',
  stones: 'Stones',
  settle: 'Settle',
  letter: 'Letters',
  light: 'Light',
  hallelujah: 'Hallelujah',
};

/** The group an editor shows a knob in, from its name: the scene, the artifacts, one narration's moments, or a `prefix.` family. */
export function groupOf(name: string): string {
  if (name === 'lang' || name === 'durMs') return 'Scene';
  if (['start', 'background', 'sheet', 'glyphs', 'stone'].includes(name) || name.startsWith('words.')) return 'Artifacts';
  const voice = /^tl\.([a-z]{2})\./.exec(name);
  if (voice) return `Moments (${voice[1]})`;
  return FAMILIES[name.split('.')[0] ?? ''] ?? 'Other';
}

/**
 * Every knob with the `group` an editor shows it in and, when its name ends in `Ms`, `Px`, `Rad` or `Deg` (or it is built on
 * `ms`, `dur` or `px`), its `unit`, in the zod metadata, so the JSON Schema of the knobs carries them. The label stays the name.
 */
function grouped<S extends Record<string, z.ZodType>>(shape: S): S {
  return Object.fromEntries(
    Object.entries(shape).map(([name, field]) => {
      const unit = /Ms$/.test(name) ? 'ms' : /Px$/.test(name) ? 'px' : /Rad$/.test(name) ? 'rad' : /Deg$/.test(name) ? '°' : undefined;
      return [name, field.meta({ group: groupOf(name), ...(unit ? { unit } : {}) })];
    }),
  ) as S;
}

export const PapyrusParamsSchema = z
  .object(grouped({
    lang: z.enum(LANGS).default('en'),
    /** Scene length, ms (the English cut's page 11). */
    durMs: dur.default(27_060),
    /** Artifact ids. */
    start: ref.default('start-frame'),
    background: ref.default('background'),
    sheet: ref.default('sheet'),
    glyphs: ref.default('glyphs'),
    stone: ref.default('stone-geometry'),
    'words.en': ref.default('words-en'),
    'words.uk': ref.default('words-uk'),
    'words.de': ref.default('words-de'),
    /** The phrase on the stones, per language: one stone per letter, spaces split words. */
    'text.en': text.default('Clear brief'),
    'text.uk': text.default('Чьотке ТЗ'),
    'text.de': text.default('Klares Briefing'),
    ...tl('en'),
    ...tl('uk'),
    ...tl('de'),
    'reassemble.sidePx': z.number().min(20).max(1000).default(110),
    'reassemble.cx': px.default(960),
    'reassemble.cy': px.default(540),
    'reassemble.ghostAlpha': share.default(0.3),
    'peel.startMs': ms.default(500),
    'peel.waveMs': dur.default(2300),
    'peel.ms': dur.default(650),
    'peel.flyMinPx': z.number().min(0).max(4000).default(260),
    'peel.flyMaxPx': z.number().min(0).max(4000).default(520),
    'peel.spinRad': z.number().min(0).max(20).default(1.5),
    'land.startMs': ms.default(1250),
    'land.waveMs': dur.default(3200),
    'land.ms': dur.default(800),
    'land.fromMinPx': z.number().min(0).max(4000).default(380),
    'land.fromMaxPx': z.number().min(0).max(4000).default(760),
    'land.spinRad': z.number().min(0).max(20).default(1.9),
    /** The dandelion of the background glows once on the narration's word for "floof" (`tl.<lang>.pulseMs`). */
    'pulse.cx': px.default(1285),
    'pulse.cy': px.default(880),
    'pulse.r': z.number().min(1).max(2000).default(215),
    'pulse.alpha': share.default(0.34),
    'pulse.ms': dur.default(1100),
    'rollers.appearMs': ms.default(7220),
    'rollers.appearDurMs': dur.default(700),
    'rollers.color': z.string().regex(/^#[0-9a-fA-F]{6}$/).default('#3b3f9a'),
    'papyrus.yTop': px.default(260),
    'papyrus.yBottom': px.default(820),
    'papyrus.xLeftOpen': px.default(50),
    'papyrus.xRightOpen': px.default(1870),
    'papyrus.r0': z.number().min(1).max(400).default(40),
    'papyrus.r1': z.number().min(1).max(400).default(22),
    'papyrus.spindleOverPx': z.number().min(0).max(200).default(26),
    'papyrus.marginPx': z.number().min(0).max(400).default(40),
    'hands.comeMs': dur.default(1500),
    'hands.fadeOutMs': dur.default(700),
    'hands.r': z.number().min(1).max(200).default(40),
    'hands.y': px.default(862),
    'puzzle.waveMs': dur.default(2100),
    'puzzle.landMs': dur.default(700),
    'puzzle.glass': share.default(0.09),
    'puzzle.seamAlpha': share.default(0.38),
    'stones.sizeFrac': z.number().min(0.2).max(1).default(0.92),
    'stones.maxPitchPx': z.number().min(20).max(600).default(200),
    'stones.maxOneRow': z.number().int().min(1).max(40).default(10),
    'stones.wordGapSlots': z.number().int().min(0).max(4).default(1),
    'stones.appearAfterWave': share.default(0.55),
    'stones.appearMs': dur.default(520),
    'stones.appearFromScale': z.number().min(0).max(1).default(0.72),
    'stones.spin': z.number().min(0).max(10).default(1),
    'settle.startMs': ms.default(22_000),
    'settle.everyMs': ms.max(5000).default(260),
    'settle.lastEndMs': ms.default(25_400),
    'settle.durMs': dur.default(1000),
    'settle.pitch': z.number().min(-1).max(1).default(-0.12),
    /** Letter box on a face: share of the face's inner circle the glyph cell fills. The font is the `glyphs` artifact. */
    'letter.size': z.number().min(0.1).max(2).default(1.15),
    'letter.fullDeg': z.number().min(0).max(90).default(22),
    'letter.goneDeg': z.number().min(0).max(90).default(38),
    /** Each stone glows in its own hue: the first at `light.hue`, the rest spread over `light.span` degrees. */
    'light.hue': z.number().min(0).max(360).default(160),
    'light.span': z.number().min(0).max(360).default(220),
    'light.sat': share.default(0.85),
    'light.glow': share.default(0.9),
    'light.body': z.string().regex(/^#[0-9a-fA-F]{6}$/).default('#24262e'),
    'light.dirX': z.number().min(-1).max(1).default(-0.35),
    'light.dirY': z.number().min(-1).max(1).default(-0.55),
    'light.ambient': share.default(0.35),
    'hallelujah.riseMs': dur.default(700),
    'hallelujah.peakMs': dur.default(500),
    'hallelujah.calmMs': dur.default(1200),
    'hallelujah.calm': share.default(0.55),
    'hallelujah.rays': z.number().int().min(0).max(64).default(9),
    'hallelujah.rayAlpha': share.default(0.12),
    'hallelujah.sparkles': z.number().int().min(0).max(2000).default(120),
  }))
  .strict()
  .superRefine((p, ctx) => {
    if (p['papyrus.xLeftOpen'] >= p['papyrus.xRightOpen']) ctx.addIssue({ code: 'custom', path: ['papyrus.xRightOpen'], message: 'the sheet opens to the right of its left edge' });
    if (p['papyrus.yTop'] >= p['papyrus.yBottom']) ctx.addIssue({ code: 'custom', path: ['papyrus.yBottom'], message: 'the sheet bottom is below its top' });
    if (p['letter.fullDeg'] >= p['letter.goneDeg']) ctx.addIssue({ code: 'custom', path: ['letter.goneDeg'], message: 'a letter fades out after it is full' });
    for (const l of LANGS) {
      if (p[`tl.${l}.spreadFromMs`] >= p[`tl.${l}.spreadToMs`]) ctx.addIssue({ code: 'custom', path: [`tl.${l}.spreadToMs`], message: 'the sheet opens after it starts opening' });
    }
  });

export type PapyrusParams = z.infer<typeof PapyrusParamsSchema>;
/** What a layer may hold: any subset of the knobs; the rest take the film's values. */
export type PapyrusParamsInput = z.input<typeof PapyrusParamsSchema>;

/** The film's values. */
export const PAPYRUS_DEFAULTS: PapyrusParams = PapyrusParamsSchema.parse({});

/** Parse a layer's `params`: unknown keys, wrong types and out-of-range values throw a ZodError naming the key. */
export function parsePapyrusParams(raw: unknown): PapyrusParams {
  return PapyrusParamsSchema.parse(raw ?? {});
}

export interface Timeline {
  pulseMs: number;
  bumpMs: number;
  spreadFromMs: number;
  spreadToMs: number;
  puzzleStartMs: number;
}

/** The moments of the chosen narration. */
export function timelineOf(p: PapyrusParams): Timeline {
  const l = p.lang;
  return { pulseMs: p[`tl.${l}.pulseMs`], bumpMs: p[`tl.${l}.bumpMs`], spreadFromMs: p[`tl.${l}.spreadFromMs`], spreadToMs: p[`tl.${l}.spreadToMs`], puzzleStartMs: p[`tl.${l}.puzzleStartMs`] };
}

/** The phrase of the chosen language. */
export const phraseOf = (p: PapyrusParams): string => p[`text.${p.lang}`];
/** The artifact id of the word table of the chosen language. */
export const wordsRef = (p: PapyrusParams): string => p[`words.${p.lang}`];
