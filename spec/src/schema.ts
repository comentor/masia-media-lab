/**
 * FilmSpec v1 - a film as plain, JSON-serializable data.
 *
 * Structure only lives here (zod). Rules that need to look across fields or scenes
 * ("this layer ends after its scene", "unknown generator") live in validate.ts, so a
 * hand-edited file produces a list of named problems instead of one opaque schema error.
 *
 * Time model
 *  - Every time inside a scene (layers, sentences, camera keys, masia) is integer ms
 *    relative to the START OF THAT SCENE. Scenes carry no absolute start: it is derived
 *    (see timeline.ts), which is what makes reordering and relaying cheap.
 *  - `bed` is the one film-global element; it plays from film time 0.
 */
import { z } from 'zod';

export const SPEC_VERSION = 1 as const;

/** Procedural layer generators the player must implement. Additive: new ids may be appended. */
export const GENERATORS = ['starfield', 'gradient', 'gosper', 'traffic', 'solid', 'city'] as const;
export type GeneratorId = (typeof GENERATORS)[number];

/** Numeric limits shared by schema, ops and validate (one home, no copies). */
export const LIMITS = {
  durMs: { min: 1, max: 30 * 60 * 1000 },
  pauseMs: { min: 0, max: 10_000 },
  transitionMs: { min: 0, max: 5_000 },
  rate: { min: 0.25, max: 2 },
  zoom: { min: 0.1, max: 10 },
  cameraOffset: { min: -2, max: 2 },
  rotDeg: { min: -180, max: 180 },
  layerZ: { min: -0.9, max: 50 },
  opacity: { min: 0, max: 1 },
  masiaSeat: { x: [0, 1], y: [0, 1], scale: [0.05, 1], tiltDeg: [-45, 45] },
  gainDb: { min: -60, max: 12 },
  size: { min: 16, max: 8192 },
} as const;

/** Gap kept before a cut inside a narration pause (ms); port of the production planner's 40 ms rule. */
export const SPLIT_MIN_AFTER_SENTENCE_MS = 40;

const id = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/, 'ids are letters, digits and . _ : -');
const ms = z.number().int().min(0);
const lang = z.string().regex(/^[a-z]{2,3}(-[A-Za-z0-9]+)*$/, 'language tag like "en" or "pt-BR"');

export const EaseSchema = z.enum(['linear', 'inOutSine', 'outCubic']);
export const LayerKindSchema = z.enum(['image', 'video', 'text', 'procedural']);
export const BlendSchema = z.enum(['normal', 'screen', 'multiply']);
export const FitSchema = z.enum(['cover', 'contain']);
export const TransitionKindSchema = z.enum(['cut', 'crossfade', 'dip']);

export const SentenceSchema = z.object({
  id,
  /** Narration text per language. */
  text: z.record(lang, z.string()),
  startMs: ms,
  endMs: ms,
});

export const VideoSegmentSchema = z.object({
  /** Source-media range, ms, played at `rate`. */
  fromMs: ms,
  toMs: ms,
  rate: z.number().positive(),
});

export const LayerSchema = z.object({
  id,
  kind: LayerKindSchema,
  /** Media path or URL for image/video, resolved relative to the spec file. */
  src: z.string().min(1).optional(),
  /** Procedural generator id (one of GENERATORS) for kind "procedural". */
  generator: z.string().min(1).optional(),
  params: z.record(z.string(), z.union([z.number(), z.string(), z.boolean()])).optional(),
  startMs: ms,
  endMs: ms,
  /** Parallax depth: 0 = focal plane (moves 1:1 with the camera), larger = farther, negative = closer. */
  z: z.number(),
  opacity: z.number().min(0).max(1),
  blend: BlendSchema.optional(),
  fit: FitSchema.optional(),
  video: z
    .object({
      /** Constant playback rate; ignored when `segments` is present. */
      rate: z.number().positive(),
      /** Source offset, ms, where the layer starts playing (constant rate only; segments carry their own). */
      inMs: ms.optional(),
      segments: z.array(VideoSegmentSchema).optional(),
    })
    .optional(),
  text: z
    .object({
      value: z.record(lang, z.string()),
      style: z.enum(['title', 'caption']),
    })
    .optional(),
});

/** A picture parked on the scene's shelf: off the timeline, kept with the scene. */
export const LayerRefSchema = z.object({
  id,
  kind: z.enum(['image', 'video']),
  src: z.string().min(1),
  fit: FitSchema.optional(),
  video: LayerSchema.shape.video,
});

export const CameraKeySchema = z.object({
  tMs: ms,
  /** Camera centre offset from the frame centre, in frame widths (+x looks right). */
  x: z.number(),
  /** Same in frame heights (+y looks down). */
  y: z.number(),
  /** 1 = frame as authored, 1.2 = 20 % push-in. */
  zoom: z.number().positive(),
  rotDeg: z.number().optional(),
  /** Easing of the span that STARTS at this key. Default linear. */
  ease: EaseSchema.optional(),
});

export const CameraSchema = z.object({ keys: z.array(CameraKeySchema) });

export const TransitionSchema = z.object({
  kind: TransitionKindSchema,
  ms: z.number().int().min(0),
});

export const MasiaSchema = z.object({
  startMs: ms,
  endMs: ms,
  seat: z.object({
    /** Fractions of the frame (0..1), centre of the character. */
    x: z.number(),
    y: z.number(),
    /** Character height as a fraction of frame height. */
    scale: z.number(),
    tiltDeg: z.number(),
  }),
  porthole: z.boolean().optional(),
});

export const SceneSchema = z.object({
  id,
  title: z.string(),
  durMs: z.number().int().min(1),
  /** Silence after the scene; the last frame is held. */
  pauseMs: z.number().int().min(0),
  /** Parked scenes exist (and keep their ids) but the player skips them. */
  parked: z.boolean(),
  sentences: z.array(SentenceSchema),
  /** Bottom to top. */
  layers: z.array(LayerSchema),
  camera: CameraSchema,
  /** How this scene begins; takes the first `ms` of the scene. */
  transitionIn: TransitionSchema,
  masia: MasiaSchema.optional(),
  shelf: z.array(LayerRefSchema),
});

export const BedSchema = z.object({
  src: z.string().min(1),
  gainDb: z.number(),
  fadeInMs: ms,
  fadeOutMs: ms,
});

export const FilmSpecSchema = z.object({
  version: z.literal(SPEC_VERSION),
  title: z.string(),
  fps: z.union([z.literal(30), z.literal(60)]),
  size: z.object({
    w: z.number().int().min(LIMITS.size.min).max(LIMITS.size.max),
    h: z.number().int().min(LIMITS.size.min).max(LIMITS.size.max),
  }),
  languages: z.array(lang).min(1),
  scenes: z.array(SceneSchema),
  bed: BedSchema.optional(),
  /** Optimistic-concurrency counter: every successful write adds 1. */
  draft: z.object({ version: z.number().int().min(0) }),
});

export type Ease = z.infer<typeof EaseSchema>;
export type LayerKind = z.infer<typeof LayerKindSchema>;
export type Sentence = z.infer<typeof SentenceSchema>;
export type VideoSegment = z.infer<typeof VideoSegmentSchema>;
export type Layer = z.infer<typeof LayerSchema>;
export type LayerRef = z.infer<typeof LayerRefSchema>;
export type CameraKey = z.infer<typeof CameraKeySchema>;
export type Camera = z.infer<typeof CameraSchema>;
export type Transition = z.infer<typeof TransitionSchema>;
export type Masia = z.infer<typeof MasiaSchema>;
export type Scene = z.infer<typeof SceneSchema>;
export type Bed = z.infer<typeof BedSchema>;
export type FilmSpec = z.infer<typeof FilmSpecSchema>;
