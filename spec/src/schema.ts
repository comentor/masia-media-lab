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
 *
 * Sound (all of it optional, so a film without it reads as before)
 *  - a sentence holds its voice takes per language (`voice`), each one an `audio` artifact of the scene, and the one it uses (`pick`);
 *  - a scene holds its sound effects (`sfx`), each one an `audio` artifact started at a scene time or at an engine's named event;
 *  - a video layer may say how loud its own sound is, or mute it (`audio`);
 *  - the bed may be pulled down under the voice (`bed.duck`).
 * Where every sound plays in film time is derived, by one function: `audioTimeline` (sound.ts).
 */
import { z } from 'zod';
import { LayerViewerSchema } from './viewers.ts';

export const SPEC_VERSION = 1 as const;

/**
 * Procedural layer generators the player must implement. Additive: new ids may be appended. Five are scene engines (sphere to
 * papyrus), each its own package with a zod schema of its params that it registers with `registerEngineParams` (engines.ts).
 */
export const GENERATORS = ['starfield', 'gradient', 'gosper', 'traffic', 'solid', 'city', 'sphere', 'island', 'pickup', 'comic-flip', 'papyrus', 'highway'] as const;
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
  /** How far the bed is pulled down under the voice, dB, and how fast it goes down before a sentence and comes back after it, ms. */
  duckDb: { min: 0, max: 40 },
  duckAttackMs: { min: 0, max: 2_000 },
  duckReleaseMs: { min: 0, max: 5_000 },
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

const hex64 = z.string().regex(/^[0-9a-f]{64}$/, 'a sha256 is 64 lowercase hex digits');

/**
 * What made a voice take: the synthesis adapter (`recorded` for a person at a microphone), its model, the voice and seed, other
 * settings, and the hash of the text it read (`sha256Hex` of the sentence's text in that language, as it was). When the sentence's
 * text no longer hashes to `textHash`, the take is stale: it says the old words.
 */
export const VoiceTakeMadeSchema = z.object({
  adapter: z.string().min(1),
  model: z.string().min(1).optional(),
  voice: z.string().min(1).optional(),
  seed: z.number().int().min(0).optional(),
  settings: z.record(z.string(), z.union([z.number(), z.string(), z.boolean()])).optional(),
  textHash: hex64,
  /** When the take was made (ISO 8601), if known. Tools never stamp it themselves: a write must not depend on the clock. */
  at: z.string().min(1).optional(),
});

/** One recording of one sentence in one language: an `audio` artifact of the scene, and how long it plays. */
export const VoiceTakeSchema = z.object({
  id,
  /** Id of the scene's `audio` artifact that holds the take. */
  artifact: id,
  /** Length of the take, ms: where its sound ends after the sentence starts. */
  durMs: z.number().int().min(1),
  /** SHA-256 of the take's file, as it was made. */
  sha256: hex64.optional(),
  /** Gain of the take in the mix, dB; 0 when left out. */
  gainDb: z.number().optional(),
  made: VoiceTakeMadeSchema,
});

/** The takes of a sentence in one language and the one the film uses; without `pick` the last take plays. */
export const SentenceVoiceSchema = z.object({
  takes: z.array(VoiceTakeSchema),
  pick: id.optional(),
});

/** Where one sentence sits inside a scene take's file, on the file's clock (ms from the file's start). */
export const SceneTakeMarkSchema = z.object({
  /** Id of the scene's sentence it reads, when it reads one. */
  sentence: id.optional(),
  startMs: ms,
  endMs: ms,
  /** The words as the file says them (the file's own transcript). */
  text: z.string().optional(),
});

/**
 * One recording of a whole scene in one language: one file that reads all of the scene's sentences, as a narrator reads a page.
 * The film plays it from `speechStartMs` in the file for `durMs`, with the file's `speechStartMs` at scene time `atMs` (left out:
 * the start of the scene's first sentence). `marks` say where each sentence is inside the file. A scene with a take of its own in a
 * language plays that take there; its sentences' own takes in that language stay in the spec and are not played (audioTimeline).
 * `made.textHash` hashes the scene's text in that language (`sceneText`), so editing any sentence makes the take stale.
 */
export const SceneTakeSchema = z.object({
  id,
  /** Id of the scene's `audio` artifact that holds the file. */
  artifact: id,
  /** Where the speech starts in the file, ms. */
  speechStartMs: ms,
  /** How long the take plays from `speechStartMs`, ms. */
  durMs: z.number().int().min(1),
  /** Scene time the file's `speechStartMs` plays at, ms; left out: the start of the scene's first sentence. */
  atMs: ms.optional(),
  marks: z.array(SceneTakeMarkSchema).optional(),
  sha256: hex64.optional(),
  /** Gain of the take in the mix, dB; 0 when left out. */
  gainDb: z.number().optional(),
  made: VoiceTakeMadeSchema,
});

/** The scene takes in one language and the one the film uses; without `pick` the last take plays. */
export const SceneVoiceSchema = z.object({
  takes: z.array(SceneTakeSchema),
  pick: id.optional(),
});

export const SentenceSchema = z.object({
  id,
  /** Narration text per language. */
  text: z.record(lang, z.string()),
  startMs: ms,
  endMs: ms,
  /** Voice takes per language. A take starts with the sentence. */
  voice: z.record(lang, SentenceVoiceSchema).optional(),
});

export const VideoSegmentSchema = z.object({
  /** Source-media range, ms, played at `rate`. */
  fromMs: ms,
  toMs: ms,
  rate: z.number().positive(),
});

/**
 * Where a picture sits when it does not fill the frame: its centre and its height as fractions of the frame (0..1 from the left and
 * the top; a height over 1 is taller than the frame), its width from the picture's own aspect, turned by `rotDeg` (clockwise).
 */
export const LayerPlaceSchema = z.object({
  cx: z.number(),
  cy: z.number(),
  h: z.number().positive(),
  rotDeg: z.number().optional(),
});

/** One key of a layer's movement: its place at `tMs` on the layer's clock (ms from the layer's start), and its opacity there (x the layer's). */
export const LayerPlaceKeySchema = LayerPlaceSchema.extend({
  tMs: ms,
  opacity: z.number().min(0).max(1).optional(),
});

/**
 * How a picture is cut out (`Layer.key`): `luma`, black is see-through. Each pixel is as visible as its brightest channel (in place of
 * any alpha the picture has), its colour divided back by that, so a clip made on black lays its lit parts over the scene in their own colours.
 */
export const LayerKeySchema = z.enum(['luma']);

/** A soft disc: its centre in fractions of the picture's width and height, its radius and the width of its soft edge in fractions of the picture's height. */
export const MaskCircleSchema = z.object({
  cx: z.number(),
  cy: z.number(),
  /** Fully visible out to this radius. */
  r: z.number().positive(),
  /** From `r` the visibility falls to nothing over this width; 0 or left out: a hard edge. */
  feather: z.number().min(0).optional(),
});

/**
 * Where a layer's picture is visible, stretched over the picture (whatever its place): `src`, a picture whose brightness is the
 * visibility (white shows, black hides), or `circle`, a soft disc (one of the two). With `key: 'luma'` too, a pixel is as visible as
 * the larger of the two: the mask keeps a body solid, the luma carries the lit parts outside it.
 */
export const LayerMaskSchema = z.object({
  src: z.string().min(1).optional(),
  circle: MaskCircleSchema.optional(),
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
  /** An image or video cut out by its own brightness: see `LayerKeySchema`. */
  key: LayerKeySchema.optional(),
  /** An image or video seen through a mask: see `LayerMaskSchema`. */
  mask: LayerMaskSchema.optional(),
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
  /** A video layer's own sound: its gain in the mix, dB, or muted. Left out: it plays at 0 dB. */
  audio: z
    .object({
      gainDb: z.number(),
      muted: z.boolean().optional(),
    })
    .optional(),
  /** An image or video placed in the frame instead of filling it (`fit`): see `LayerPlaceSchema`. */
  place: LayerPlaceSchema.optional(),
  /** The place moving over time: keys in order of `tMs`, linear between two, the first held before it and the last after it. Wins over `place`. */
  placeKeys: z.array(LayerPlaceKeySchema).optional(),
  /** Fade from transparent over the first `fadeInMs` of the layer, and to transparent over its last `fadeOutMs`. */
  fadeInMs: ms.optional(),
  fadeOutMs: ms.optional(),
  /** Parked layers stay in the scene (with their ids, params and artifacts) but are not drawn. */
  parked: z.boolean().optional(),
  /** Where a person can look around this layer's world: a page, or a Blender scene with a camera path (viewers.ts). */
  viewer: LayerViewerSchema.optional(),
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

export const ArtifactKindSchema = z.enum(['model', 'texture', 'sprite-pack', 'image', 'video', 'audio', 'data', 'engine']);

/**
 * A file a scene is made of (a model, a texture, a sprite pack, a control pack...), kept with the scene. A layer uses one by
 * naming its id in a param (`params.model = "<artifact id>"`). The spec only records it; the player and the engines load it.
 */
export const ArtifactSchema = z.object({
  id,
  kind: ArtifactKindSchema,
  title: z.string(),
  /** Path relative to the film file, or a URL. */
  src: z.string().min(1),
  sha256: z.string().regex(/^[0-9a-f]{64}$/, 'sha256 is 64 lowercase hex digits').optional(),
  bytes: z.number().int().min(0).optional(),
  note: z.string().optional(),
  /** Of an audio file: its waveform peaks (an `mml-peaks/1` JSON), relative to the film file or a URL. Only for drawing it. */
  peaks: z.string().min(1).optional(),
});

const count = z.number().int().min(0);
const correlation = z.number().min(-1).max(1);
const share = z.number().min(0).max(1);

/**
 * The shape gate's numbers for one run, as the gates package measures them. `bar` is the plain bar; with `ownMargin` set, each
 * frame was judged at the lower of the bar and the control pack's own reading of that frame less the margin,
 * `failedFramesRelative` counts the frames under that, and `status` follows it. `reads`: what the pack gave the gate, its depth
 * and its masks, or the masks alone (an engine that draws in 2D has no depth). How the numbers must agree: `neuralRunProblems`.
 */
export const ShapeNumbersSchema = z.object({
  status: z.enum(['PASS', 'FAIL']),
  frames: count.min(1),
  bar: correlation,
  ownMargin: share.nullable(),
  failedFrames: count,
  failedFramesRelative: count.nullable(),
  worstCorrelation: correlation,
  worstFrame: count,
  medianCorrelation: correlation,
  reads: z.enum(['depth+masks', 'masks']),
});

/** The sky diagnostic, never judged: of the pixels the pack's masks call sky, the share lit in the output. */
export const SkyNumbersSchema = z.object({ framesRead: count, medianShare: share.nullable(), worstShare: share.nullable(), worstFrame: count.nullable(), framesOver: count });

/** The flicker gate over the frames' mean luma: windows read, windows with a tone, one-frame pops. */
export const FlickerNumbersSchema = z.object({ status: z.enum(['PASS', 'FAIL', 'SKIP']), windows: count, flickeringWindows: count, strongestLevels: z.number().min(0), pops: count });

/** What steered a run, by name; `none` is a run with no control, made as the other half of a pair to compare. Others may be named. */
export const NEURAL_CONTROLS = ['depth', 'edges', 'masks', 'none'] as const;
export const NeuralControlSchema = z.union([z.enum(NEURAL_CONTROLS), z.string().min(1)]);

export const NeuralRunSchema = z.object({
  id,
  /** The model the adapter ran. */
  model: z.string().min(1),
  seed: count,
  /** The output video: path relative to the film file, or a URL. */
  video: z.string().min(1),
  /** What steered the model (`NEURAL_CONTROLS`, or another name); left out: not said. */
  control: NeuralControlSchema.optional(),
  /** What the checks read on the output. */
  gates: z.object({ shape: ShapeNumbersSchema, sky: SkyNumbersSchema.optional(), flicker: FlickerNumbersSchema.optional() }),
});

/**
 * Which scene the control pack was rendered from: a hash of the params it was drawn with, and the film's draft version then. When the
 * scene's params hash to something else now, the pack (and every run made from it) is out of date.
 */
export const PackRenderedSchema = z.object({
  paramsHash: z.string().min(1),
  draftVersion: count.optional(),
});

/**
 * A neural pass over a scene: an adapter turns the scene's control pack (one of its artifacts) into video, one run per model
 * and seed. `pick` names the run the film uses; that run is placed as an ordinary video layer.
 */
export const NeuralPassSchema = z.object({
  id,
  adapter: z.string().min(1),
  /** Id of the scene artifact the runs were made from. */
  controlPack: id,
  /** What the control pack was rendered from; left out: not said. */
  packRendered: PackRenderedSchema.optional(),
  runs: z.array(NeuralRunSchema),
  pick: id.optional(),
});

// -- keyframes: pictures approved first, video only between two approved ones ------------------------------------------------------
// The contract the neural package's `keyframes` command and the studio tools share (neural/KEYFRAMES.md). Structure only: how a
// segment's inputs hash and when it is stale are pure functions next to the command (neural/src/keyframes.ts) and the tools.

const keyframeId = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,63}$/, 'a short lower-case id: letters, digits, - and _, up to 64');
const levels = z.number().min(0).max(255);

/** The pack frame a keyframe stands on: the pack (its content hash), the frame's number in it, and the sha256 of that frame's own picture. */
export const KeyframeControlSchema = z.object({
  pack: hex64.describe('The control pack\'s contentHash'),
  frame: count.describe('The pack frame the keyframe stands on'),
  sha256: hex64.describe('Of that frame\'s own picture'),
});

/** The shape gate on one picture: its correlation, the bar it was held to, the pack's own reading of that frame. */
export const KeyframeShapeSchema = z
  .object({ status: z.enum(['PASS', 'FAIL']), correlation, bar: correlation, own: correlation.nullable(), reads: z.enum(['depth+masks', 'masks']) })
  .refine((s) => (s.status === 'PASS') === (s.correlation >= s.bar), { message: 'the status says the other thing than the correlation against the bar' });

/** One picture an image model made for a keyframe. `image`: a path relative to the film file, or an https URL. */
export const CandidateSchema = z.object({
  id: keyframeId,
  image: z.string().min(1).describe('A path relative to the keyframes file or an https URL'),
  sha256: hex64,
  model: z.string().min(1),
  seed: count,
  prompt: z.string(),
  gates: z.object({ shape: KeyframeShapeSchema }),
});

/** A moment of the scene (`tMs`, scene-local) on a frame of the control pack; `approved` names a candidate, locked by `approvedSha256`. */
export const KeyframeSchema = z.object({
  id: keyframeId,
  tMs: count,
  control: KeyframeControlSchema,
  candidates: z.array(CandidateSchema),
  approved: keyframeId.optional(),
  approvedSha256: hex64.optional(),
});

/** What a segment is made from: the approved images' sha256 at both ends (null: not approved), the pack, the frames, the model, the prompt. */
export const SegmentInputsSchema = z.object({
  from: hex64.nullable(),
  to: hex64.nullable(),
  pack: hex64.nullable(),
  frames: z.tuple([count, count]),
  model: z.string(),
  prompt: z.string(),
});

/** The seam check of one end of a segment's run: how far its frame is from the approved image there. */
export const SeamNumbersSchema = z.object({ status: z.enum(['PASS', 'FAIL']), meanAbs: levels, bigShare: share, maxAbs: levels });

/** One take of a segment, with the inputs it was made on (`inputsHash`) and the checks. */
export const SegmentRunSchema = z.object({
  id: keyframeId,
  model: z.string().min(1),
  seed: count,
  video: z.string().min(1).describe('Its frames or its mp4, relative to the keyframes file, or an https URL'),
  frames: count.min(2),
  inputs: SegmentInputsSchema,
  inputsHash: hex64,
  gates: z.object({ shape: ShapeNumbersSchema, seam: z.object({ first: SeamNumbersSchema, last: SeamNumbersSchema }), flicker: FlickerNumbersSchema.optional() }),
});

/** The stretch between two neighbouring keyframes (`<from>_<to>`): its inputs now, its runs, the run the scene shows. */
export const SegmentSchema = z.object({
  id: z.string().min(1),
  from: keyframeId,
  to: keyframeId,
  inputs: SegmentInputsSchema,
  inputsHash: hex64,
  runs: z.array(SegmentRunSchema),
  pick: keyframeId.optional(),
});

/** A scene's keyframes: the control pack (the id of one of its artifacts), the model and prompt a new segment starts with, the keyframes, the segments. */
export const KeyframeTrackSchema = z.object({
  controlPack: keyframeId,
  model: z.string(),
  prompt: z.string(),
  keyframes: z.array(KeyframeSchema),
  segments: z.array(SegmentSchema),
});

/**
 * A sound effect of a scene: an `audio` artifact played at `startMs` (scene time). With an `anchor` it plays at a named event of an
 * engine layer instead (plus `offsetMs`), so it stays on the event when the engine's params move it; `startMs` is where it plays when
 * the event cannot be found.
 */
export const SfxSchema = z.object({
  id,
  /** Id of the scene's `audio` artifact. */
  artifact: id,
  startMs: ms,
  gainDb: z.number(),
  /** Length of the file, ms, when known (the timeline draws the effect that long). */
  durMs: z.number().int().min(1).optional(),
  anchor: z
    .object({
      layerId: id,
      event: z.string().min(1),
      offsetMs: z.number().int().optional(),
    })
    .optional(),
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
  /** Files the scene is made of; layers name them by id in their params. */
  artifacts: z.array(ArtifactSchema).optional(),
  /** Neural passes laid over the scene. */
  neural: z.array(NeuralPassSchema).optional(),
  /** Keyframes approved as pictures, and the segments of video between them. */
  keyframes: KeyframeTrackSchema.optional(),
  /** Sound effects, in no particular order. */
  sfx: z.array(SfxSchema).optional(),
  /** Takes of the whole scene per language (one file reads every sentence); where there is one, it plays instead of the sentences' takes. */
  voice: z.record(lang, SceneVoiceSchema).optional(),
});

/**
 * The bed pulled down under the voice: by `depthDb`, starting `attackMs` before a sentence so it is down when the first word comes,
 * back up over `releaseMs` after the sentence. The envelope is drawn from the sentence windows (audioTimeline), never from a
 * compressor listening to the voice, so the same film ducks the same way every time.
 */
export const DuckSchema = z.object({
  depthDb: z.number().min(0),
  attackMs: ms,
  releaseMs: ms,
});

export const BedSchema = z.object({
  src: z.string().min(1),
  /** SHA-256 of the bed's file, when known: the key its peaks are measured under. */
  sha256: z.string().regex(/^[0-9a-f]{64}$/, 'sha256 is 64 lowercase hex digits').optional(),
  /** Its waveform peaks (an `mml-peaks/1` JSON), relative to the film file or a URL. Only for drawing it. */
  peaks: z.string().min(1).optional(),
  gainDb: z.number(),
  fadeInMs: ms,
  fadeOutMs: ms,
  duck: DuckSchema.optional(),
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
export type VoiceTakeMade = z.infer<typeof VoiceTakeMadeSchema>;
export type VoiceTake = z.infer<typeof VoiceTakeSchema>;
export type SentenceVoice = z.infer<typeof SentenceVoiceSchema>;
export type SceneTakeMark = z.infer<typeof SceneTakeMarkSchema>;
export type SceneTake = z.infer<typeof SceneTakeSchema>;
export type SceneVoice = z.infer<typeof SceneVoiceSchema>;
export type Sentence = z.infer<typeof SentenceSchema>;
export type Sfx = z.infer<typeof SfxSchema>;
export type Duck = z.infer<typeof DuckSchema>;
export type VideoSegment = z.infer<typeof VideoSegmentSchema>;
export type Layer = z.infer<typeof LayerSchema>;
export type LayerPlace = z.infer<typeof LayerPlaceSchema>;
export type LayerPlaceKey = z.infer<typeof LayerPlaceKeySchema>;
export type LayerMask = z.infer<typeof LayerMaskSchema>;
export type MaskCircle = z.infer<typeof MaskCircleSchema>;
export type LayerRef = z.infer<typeof LayerRefSchema>;
export type CameraKey = z.infer<typeof CameraKeySchema>;
export type Camera = z.infer<typeof CameraSchema>;
export type Transition = z.infer<typeof TransitionSchema>;
export type Masia = z.infer<typeof MasiaSchema>;
export type ArtifactKind = z.infer<typeof ArtifactKindSchema>;
export type Artifact = z.infer<typeof ArtifactSchema>;
export type ShapeNumbers = z.infer<typeof ShapeNumbersSchema>;
export type SkyNumbers = z.infer<typeof SkyNumbersSchema>;
export type FlickerNumbers = z.infer<typeof FlickerNumbersSchema>;
export type NeuralControl = z.infer<typeof NeuralControlSchema>;
export type NeuralRun = z.infer<typeof NeuralRunSchema>;
export type PackRendered = z.infer<typeof PackRenderedSchema>;
export type NeuralPass = z.infer<typeof NeuralPassSchema>;
export type KeyframeControl = z.infer<typeof KeyframeControlSchema>;
export type KeyframeShape = z.infer<typeof KeyframeShapeSchema>;
export type Candidate = z.infer<typeof CandidateSchema>;
export type Keyframe = z.infer<typeof KeyframeSchema>;
export type SegmentInputs = z.infer<typeof SegmentInputsSchema>;
export type SeamNumbers = z.infer<typeof SeamNumbersSchema>;
export type SegmentRun = z.infer<typeof SegmentRunSchema>;
export type Segment = z.infer<typeof SegmentSchema>;
export type KeyframeTrack = z.infer<typeof KeyframeTrackSchema>;
export type Scene = z.infer<typeof SceneSchema>;
export type Bed = z.infer<typeof BedSchema>;
export type FilmSpec = z.infer<typeof FilmSpecSchema>;
