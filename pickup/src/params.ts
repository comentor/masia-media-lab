/**
 * Every knob of the pickup engine, as one flat zod schema. A layer of a film keeps its params flat (numbers, strings and
 * booleans), so the schema is flat too: what would be a nested object in code is a group of fields with a common prefix.
 * Every default is the value the film uses.
 *
 * Units: px are px of the 1920 x 1080 design frame unless the name says "car px" (px of the car image, `car` artifact) or
 * "Frac" (a fraction of what the doc names). Times are ms.
 *
 * A param whose value names an artifact of the scene (an image, a sprite pack, a data file, the code-drawn wheel) carries the
 * marker `{ artifact: kinds }` in its zod metadata, the same marker the spec's `artifactParam()` puts there, so the spec can
 * check the id against the scene's artifact list.
 */
import { z } from 'zod';

export const PICKUP_GENERATOR_ID = 'pickup' as const;

/** The design frame every number below is measured in; the drawer scales it into the layer's area. */
export const DESIGN_W = 1920;
export const DESIGN_H = 1080;

type ArtifactKind = 'model' | 'texture' | 'sprite-pack' | 'image' | 'video' | 'audio' | 'data' | 'engine';

/** A param naming an artifact of the scene by id; same zod metadata as the spec's `artifactParam`. */
function artifact(kinds: readonly ArtifactKind[], id: string, doc: string) {
  return z.string().meta({ artifact: kinds }).default(id).describe(doc);
}
const num = (v: number, doc: string, min?: number, max?: number) => {
  let n = z.number();
  if (min !== undefined) n = n.min(min);
  if (max !== undefined) n = n.max(max);
  return n.default(v).describe(doc);
};
const int = (v: number, doc: string, min?: number, max?: number) => {
  let n = z.number().int();
  if (min !== undefined) n = n.min(min);
  if (max !== undefined) n = n.max(max);
  return n.default(v).describe(doc);
};
const bool = (v: boolean, doc: string) => z.boolean().default(v).describe(doc);
const str = (v: string, doc: string) => z.string().default(v).describe(doc);

/** The groups an editor shows the knobs in, in this order (the sections below). */
export const PICKUP_GROUPS = ['Page', 'Artifacts', 'Speed and road', 'Car and suspension', 'Wheels', 'Windows and seats', 'How the family moves', 'Gags', 'Thought bubble', 'Comic strips', 'Paper'] as const;

/**
 * The unit of a knob, as its name or its doc spells it: `...PxS` px/s, `...Ms` ms, `...Px` px, `...Deg` degrees, `...Hz` Hz;
 * a doc that says "car px" or ends a measure with ", px" names its unit too. Fractions and opacities have none.
 */
export function unitOf(name: string, doc: string | undefined): string | undefined {
  if (/PxS$/.test(name)) return 'px/s';
  if (/Ms$/.test(name)) return 'ms';
  if (/Px$/.test(name)) return 'px';
  if (/Deg$/.test(name)) return '°';
  if (/Hz$/.test(name)) return 'Hz';
  if (doc && /\bcar px\b/.test(doc)) return 'car px';
  if (doc && /, px\b/.test(doc)) return 'px';
  return undefined;
}

/**
 * One section of knobs: each field gets the `group` an editor shows it in and its `unit`, in the zod metadata (so the JSON Schema
 * of the knobs carries them). The label stays the knob's name.
 */
function section<S extends Record<string, z.ZodType>>(group: (typeof PICKUP_GROUPS)[number], shape: S): S {
  return Object.fromEntries(
    Object.entries(shape).map(([name, field]) => {
      const unit = unitOf(name, field.description);
      return [name, field.meta({ group, ...(unit ? { unit } : {}) })];
    }),
  ) as S;
}

export const PickupParamsSchema = z.object({
  /* ── which page of the voice this layer shows ─────────────────────────────────────────────────────────────── */
  ...section('Page', {
    page: int(8, 'Which page of the narration the layer plays: 8 (the drive and the gags) or 9 (comic strips slide in over the drive). Page 9 continues the drive of page 8 without a jump.', 8, 9),
  }),

  /* ── artifacts ────────────────────────────────────────────────────────────────────────────────────────────── */
  ...section('Artifacts', {
    words: artifact(['data'], 'words', 'Word timings of the narration (pages 8 and 9). Every gag and strip is bound to a word of this file.'),
    gags: artifact(['data'], 'gags', 'The gag schedule: who does what from which word to which word.'),
    strips: artifact(['data'], 'strips', 'Layout of the comic strips of page 9 and the word each strip lands on.'),
    sprites: artifact(['data'], 'sprites', 'Frame table of every sprite pack: where each pose or prop sits in its atlas and how it attaches.'),
    bgFar: artifact(['image'], 'bg-far', 'Far street layer: sky, mountains, townhouses (opaque, loops).'),
    bgMid: artifact(['image'], 'bg-mid', 'Middle street layer: wall, lamps, trees (alpha, loops).'),
    bgNear: artifact(['image'], 'bg-near', 'Near street layer: pavement and road (alpha, loops).'),
    car: artifact(['image'], 'car', 'The pickup body with its windows cut out; the wheels are drawn by code.'),
    wheel: artifact(['engine'], 'wheel', 'The code-drawn wheel (src/wheel.ts).'),
    interiorRear: artifact(['image'], 'interior-rear', 'Empty cabin behind the rear window.'),
    interiorFront: artifact(['image'], 'interior-front', 'Empty cabin behind the front window.'),
    windowMasks: artifact(['image'], 'window-masks', 'Alpha masks of the two window panes (rear left, front right), in car px.'),
    paper: artifact(['texture'], 'paper', 'Paper grain multiplied over the whole frame.'),
    packDad: artifact(['sprite-pack'], 'pack-dad', 'Every image of the dad: seat doll, faces, poses.'),
    packMom: artifact(['sprite-pack'], 'pack-mom', 'Every image of the mum: seat doll, faces, poses.'),
    packElder: artifact(['sprite-pack'], 'pack-elder', 'Every image of the elder girl: seat doll, faces, poses.'),
    packLittle: artifact(['sprite-pack'], 'pack-little', 'Every image of the little girl: seat doll, faces, poses.'),
    packDog: artifact(['sprite-pack'], 'pack-dog', 'Every image of the dog: seat doll, faces, poses.'),
    packProps: artifact(['sprite-pack'], 'pack-props', 'Props the family holds or throws.'),
    packStreet: artifact(['sprite-pack'], 'pack-street', 'Street sprites: oncoming cars, cyclist, runners, garbage truck, courier.'),
    packBubble: artifact(['sprite-pack'], 'pack-bubble', 'Pictures of the thought bubble.'),
    strip1: artifact(['image'], 'strip-1', 'Comic panel 1 (lands on "figuring").'),
    strip2: artifact(['image'], 'strip-2', 'Comic panel 2 (lands on "rushing").'),
    strip3: artifact(['image'], 'strip-3', 'Comic panel 3 (lands on "filling").'),
    strip4: artifact(['image'], 'strip-4', 'Comic panel 4 (lands on "saving").'),
    strip5: artifact(['image'], 'strip-5', 'Comic panel 5 (lands on "fixing").'),
    strip6: artifact(['image'], 'strip-6', 'Comic panel 6 (lands on "explaining").'),
    strip7: artifact(['image'], 'strip-7', 'Comic panel 7 (lands on "putting").'),
    masiaPanel: artifact(['image'], 'masia-panel', 'The picture that fills the hole in the middle of the strips at the end of page 9.'),
  }),

  /* ── speed and road ───────────────────────────────────────────────────────────────────────────────────────── */
  ...section('Speed and road', {
    speedPxS: num(264, 'Speed of the road under the wheels, px/s. The one speed number: layer shifts, wheel turn and street sprites follow it.', 0, 2000),
    parallaxFar: num(0.2, 'Far layer (mountains, townhouses) moves at this fraction of speedPxS.', 0, 2),
    parallaxMid: num(0.5, 'Middle layer (wall, lamps) moves at this fraction of speedPxS.', 0, 2),
    parallaxNear: num(1, 'Near layer (road) moves at this fraction of speedPxS. The wheels roll on this layer.', 0, 2),
    bgFarY: num(-7.5, 'Top of the far layer, px.'),
    bgMidY: num(-7.5, 'Top of the middle layer, px.'),
    bgNearY: num(311.25, 'Top of the near layer, px.'),
    bgScale: num(1.25, 'Street layer px per image px.', 0.1, 10),
    roadContactY: num(1045.27, 'Where the near wheels touch the road, px.'),
    roadFarContactY: num(1007.56, 'Where the far wheels touch the road, px.'),
    roadWavePx: num(0, 'Road profile: height of a sine bump of the road surface under the wheels, px (0 = flat road, as in the film).', 0, 60),
    roadWaveLenPx: num(960, 'Road profile: length of one bump, px of road.', 20, 20000),
    freeze: bool(true, 'Hold the whole drive still for the freeze gag of the schedule ("God have mercy" beat).'),
  }),

  /* ── car and suspension ───────────────────────────────────────────────────────────────────────────────────── */
  ...section('Car and suspension', {
    carCenterXFrac: num(0.4, 'Centre of the car body, fraction of frame width.', -1, 2),
    carLengthFrac: num(0.76, 'Length of the car body, fraction of frame width. Scales the car, its wheels, windows and the family in them.', 0.05, 3),
    carBodyX: num(143, 'Left of the car body in the car image, car px.'),
    carBodyY: num(201, 'Top of the car body in the car image, car px.'),
    carBodyW: num(1048, 'Width of the car body in the car image, car px.', 1),
    carGroundY: num(578.0866, 'Row of the car image that stands on the road (bottom of the near tyres), car px.'),
    bobSinePx: num(1.6, 'Suspension: amplitude of the steady body bounce, px.', 0, 50),
    bobSineHz: num(1.3, 'Suspension: frequency of the steady body bounce, Hz.', 0, 20),
    bobNoisePx: num(1.0, 'Suspension: amplitude of the slow random sway, px.', 0, 50),
    bobNoiseHz: num(0.35, 'Suspension: rate of the slow random sway, Hz.', 0, 20),
    bobSeed: int(81, 'Suspension: seed of the random sway.'),
    bumpPx: num(9, 'Suspension: how deep the body sinks on a bump of the schedule, px.', 0, 80),
    bumpHz: num(3.4, 'Suspension: rebound frequency after a bump, Hz.', 0.1, 20),
    bumpDecay: num(4.5, 'Suspension: rebound damping after a bump, 1/s.', 0, 50),
    bumpLifeMs: num(1100, 'Suspension: how long a bump rings, ms.', 0, 10000),
    shadowAlpha: num(0.32, 'Soft shadow under the body: opacity.', 0, 1),
  }),

  /* ── wheels (car px of the car image; the wheel itself is drawn by code) ─────────────────────────────────── */
  ...section('Wheels', {
    wheelRearX: num(287.742, 'Rear near wheel centre x, car px.'),
    wheelRearY: num(510.104, 'Rear near wheel centre y, car px.'),
    wheelRearR: num(68.081, 'Rear near wheel radius, car px.', 1),
    wheelRearSx: num(0.766, 'Rear near wheel: horizontal squash of the 3/4 view.', 0.1, 1),
    wheelFrontX: num(853.681, 'Front near wheel centre x, car px.'),
    wheelFrontY: num(500.494, 'Front near wheel centre y, car px.'),
    wheelFrontR: num(77.494, 'Front near wheel radius, car px.', 1),
    wheelFrontSx: num(0.815, 'Front near wheel: horizontal squash of the 3/4 view.', 0.1, 1),
    farWheelRearX: num(522.5, 'Rear far wheel centre x, car px.'),
    farWheelRearR: num(61.273, 'Rear far wheel radius, car px.', 1),
    farWheelFrontX: num(1070, 'Front far wheel centre x, car px.'),
    farWheelFrontR: num(69.745, 'Front far wheel radius, car px.', 1),
    wheelSpokes: int(5, 'Spokes of the rim.', 0, 12),
    wheelInkPx: num(4, 'Ink line of the wheel, px of a 300 px wheel.', 0, 20),
    wheelLightDeg: num(-125, 'Direction of the light on the wheel, degrees (0 right, -90 up).', -360, 360),
    wellRgb: str('#44423b', 'Colour of the wheel well above each wheel.'),
  }),

  /* ── windows (car px) and seats ───────────────────────────────────────────────────────────────────────────── */
  ...section('Windows and seats', {
    winRearX: num(442, 'Rear window x, car px.'),
    winRearY: num(226, 'Rear window y, car px.'),
    winRearW: num(126, 'Rear window width, car px.', 1),
    winRearH: num(104, 'Rear window height, car px.', 1),
    winFrontX: num(581, 'Front window x, car px.'),
    winFrontY: num(223, 'Front window y, car px.'),
    winFrontW: num(144, 'Front window width, car px.', 1),
    winFrontH: num(106, 'Front window height, car px.', 1),
    headUnitPerCarLen: num(0.0401204, 'Head height of the dad (the largest head) as a fraction of the car length in the frame.', 0.001, 1),
    seatMomX: num(0.354, 'Mum: head centre x, fraction of the front window.'),
    seatMomY: num(0.313, 'Mum: head centre y, fraction of the front window.'),
    seatMomHead: num(0.93, 'Mum: head size relative to the unit (person 0.93 x near side 1).', 0.1, 3),
    seatDadX: num(0.6235, 'Dad (driver, far side): head centre x, fraction of the front window.'),
    seatDadY: num(0.35, 'Dad: head centre y, fraction of the front window.'),
    seatDadHead: num(0.85, 'Dad: head size relative to the unit (person 1 x far side 0.85).', 0.1, 3),
    seatElderX: num(0.255, 'Elder girl: head centre x, fraction of the rear window.'),
    seatElderY: num(0.445, 'Elder girl: head centre y, fraction of the rear window.'),
    seatElderHead: num(0.88, 'Elder girl: head size relative to the unit (person 0.88 x near side 1).', 0.1, 3),
    seatDogX: num(0.47, 'Dog: head centre x, fraction of the rear window.'),
    seatDogY: num(0.855, 'Dog: head centre y, fraction of the rear window.'),
    seatDogHead: num(0.69, 'Dog: head size relative to the unit (dog 0.75 x middle seat 0.92).', 0.1, 3),
    seatLittleX: num(0.74, 'Little girl: head centre x, fraction of the rear window.'),
    seatLittleY: num(0.68, 'Little girl: head centre y, fraction of the rear window.'),
    seatLittleHead: num(0.68, 'Little girl: head size relative to the unit (person 0.8 x far side 0.85).', 0.1, 3),
    sillShadeAlpha: num(0.55, 'Shade at the bottom of each window pane: opacity.', 0, 1),
    cabinZoomPerS: num(0.001, 'Slow push-in on the cabin behind the windows, scale per second.', 0, 0.1),
  }),

  /* ── how the family moves ─────────────────────────────────────────────────────────────────────────────────── */
  ...section('How the family moves', {
    puppetBobYFrac: num(0.035, 'Idle bob: vertical amplitude, fraction of the doll width.', 0, 1),
    puppetBobHz: num(0.9, 'Idle bob: frequency, Hz.', 0.01, 20),
    puppetBobRotDeg: num(2.5, 'Idle bob: rocking, degrees.', 0, 90),
    puppetBobRotHz: num(0.6, 'Idle bob: rocking frequency, Hz.', 0, 20),
    puppetWagDeg: num(9, 'Wag gag: swing, degrees.', 0, 90),
    puppetWagHz: num(2.2, 'Wag gag: frequency, Hz.', 0, 20),
    puppetShakeXFrac: num(0.02, 'Shake gag: horizontal jitter, fraction of the doll width.', 0, 1),
    puppetShakeYFrac: num(0.012, 'Shake gag: vertical jitter, fraction of the doll width.', 0, 1),
    puppetShakeHz: num(7, 'Shake gag: rate, Hz.', 0, 60),
    puppetShakeRotDeg: num(2.5, 'Shake gag: rotation jitter, degrees.', 0, 90),
    hopYFrac: num(0.07, 'Pop gag: hop height, fraction of the doll width.', 0, 1),
    hopMs: num(360, 'Pop gag: hop time, ms.', 1, 5000),
    leanLeftDeg: num(-7, 'Lean to the left of the frame, degrees.', -90, 90),
    leanRightDeg: num(7, 'Lean to the right of the frame, degrees.', -90, 90),
    leanBackDeg: num(-10, 'Lean back (towards the tail of the car), degrees.', -90, 90),
    leanFrontDeg: num(5, 'Lean forward, degrees.', -90, 90),
    leanUpDeg: num(-4, 'Look up, degrees.', -90, 90),
    leanUpDyFrac: num(-0.03, 'Look up: the doll also rises by this fraction of its width.', -1, 1),
    leanInMs: num(260, 'A gag eases in over this time, ms.', 0, 5000),
    leanOutMs: num(220, 'A gag eases out over this time, ms.', 0, 5000),
    propFadeMs: num(220, 'A prop without its own entrance fades in and out over this time, ms.', 0, 5000),
    propPopInMs: num(380, 'A popping prop springs in over this time, ms.', 1, 5000),
    propPopOutMs: num(220, 'A popping prop shrinks away over this time, ms.', 1, 5000),
    propSpringDecay: num(5, 'A popping prop: damping of its spring, per unit of its entrance time.', 0, 50),
    propSpringHz: num(1.4, 'A popping prop: wobbles of its spring per unit of its entrance time.', 0, 20),
    popUpInMs: num(420, 'A prop in a window rises from below the sill over this time, ms.', 1, 5000),
    popUpOutMs: num(320, 'A prop in a window sinks back over this time, ms.', 1, 5000),
    popUpDropFrac: num(1.1, 'A prop in a window starts this far below its place, fraction of its height.', 0, 5),
    propTiltDeg: num(28, 'A tilting prop turns to this angle, degrees.', -180, 180),
    propTiltInMs: num(260, 'A tilting prop turns over this time, ms.', 1, 5000),
    propTiltOutMs: num(300, 'A tilting prop turns back over this time, ms.', 1, 5000),
    propWobbleDeg: num(5, 'A tilted prop wobbles this much after it lands, degrees.', 0, 90),
    propWobbleHz: num(2.2, 'Wobble rate, Hz.', 0, 20),
    propWobbleDecay: num(3, 'Wobble damping, 1/s.', 0, 50),
    propSwingDeg: num(4, 'A swinging prop sways this far, degrees.', 0, 90),
    propSwingHz: num(0.8, 'A swinging prop sways at this rate, Hz.', 0, 20),
    flyArcFrac: num(0.35, 'A thrown prop flies on an arc this high, fraction of the distance.', 0, 3),
    flyTurns: num(0.75, 'A thrown prop turns this many times in flight.', -10, 10),
  }),

  /* ── the gag schedule ─────────────────────────────────────────────────────────────────────────────────────── */
  ...section('Gags', {
    leadMs: num(200, 'A gag starts this long before its word, so it reads on the word.', 0, 2000),
    gagsOff: str('', 'Ids of gags to leave out, comma separated (e.g. "b3-02,b4-11").'),
    streetOffFrac: num(0.55, 'Street sprites enter and leave this far outside the frame, fraction of their width.', 0, 3),
    streetShadowAlpha: num(0.32, 'Contact shadow of street sprites: opacity.', 0, 1),
    turnFadeMs: num(600, 'Turn signal gag: the lamps glow up and down over this time (steady light, no blinking), ms.', 1, 5000),
    turnGlowPx: num(18, 'Turn signal gag: radius of the glow around each lamp, px.', 0, 200),
    wiperRestDeg: num(-5, 'Wiper gag: angle of the wiper at rest, degrees (0 right, negative up).', -180, 180),
    wiperUpDeg: num(-33, 'Wiper gag: angle where the wiper sticks, degrees.', -180, 180),
    wiperJerks: int(4, 'Wiper gag: number of jerks on the way up.', 1, 20),
    wiperJerkMs: num(70, 'Wiper gag: length of one jerk, ms.', 1, 2000),
    wiperBackMs: num(160, 'Wiper gag: the wiper falls back over this time before the gag ends, ms.', 1, 5000),
    tapeSlapMs: num(140, 'Tape gag: each strip slaps on over this time, ms.', 1, 5000),
    farGlowAlpha: num(0.22, 'Far glow gag: strength of the warm light over the far layer.', 0, 1),
  }),

  /* ── the thought bubble over the roof ─────────────────────────────────────────────────────────────────────── */
  ...section('Thought bubble', {
    bubble: bool(true, 'Draw the thought bubble above the roof.'),
    bubbleDxFrac: num(0.035, 'Bubble centre: right of the front window centre, fraction of frame width.', -1, 1),
    bubbleCenterYFrac: num(0.285, 'Bubble centre: y, fraction of frame height.', -1, 2),
    bubbleWFrac: num(0.3, 'Bubble width, fraction of frame width.', 0.01, 1),
    bubbleHFrac: num(0.33, 'Bubble height, fraction of frame height.', 0.01, 1),
    bubbleLobes: int(11, 'Lobes around the bubble.', 3, 40),
    bubbleSeed: int(2026, 'Seed of the bubble outline.'),
    bubbleFlowMs: num(900, 'A new picture flows into the bubble over this time, ms.', 1, 5000),
    bubbleLeadMs: num(300, 'A new picture starts to flow in this long before its gag, ms.', 0, 3000),
    bubbleOutMs: num(600, 'The bubble fades away over this time before page 9, ms.', 1, 5000),
    bubbleBirthMs: num(900, 'The bubble springs open over this time, ms.', 1, 5000),
  }),

  /* ── comic strips of page 9 ───────────────────────────────────────────────────────────────────────────────── */
  ...section('Comic strips', {
    stripEnterMs: num(360, 'A strip slides in over this time and lands on its word, ms.', 1, 5000),
    stripOvershootPx: num(14, 'A strip overshoots its place by this much before it settles, px.', 0, 200),
    stripOffPx: num(24, 'A strip starts this far outside the frame, px.', 0, 500),
    stripZoom: num(0.03, 'Slow push-in on each strip picture from landing to the end of the page.', 0, 1),
    stripTopPx: num(14, 'Top and bottom margin of the strip page, px.', 0, 300),
    stripMarginXPx: num(20, 'Side margin of the strip page, px.', 0, 300),
    stripGutterXPx: num(16, 'Gap between strips in a row, px.', 0, 200),
    stripGutterYPx: num(12, 'Gap between rows of strips, px.', 0, 200),
    stripPaperPx: num(7, 'White border of each strip, px.', 0, 60),
    stripInkPx: num(4, 'Ink frame of each strip, px.', 0, 30),
    masiaHoleHFrac: num(1 / 3, 'The square hole in the middle row, fraction of frame height.', 0, 1),
    masiaPadPx: num(16, 'Padding around the hole, px.', 0, 200),
    masiaFillMs: num(600, 'The hole fills with its picture over this time from its word, ms.', 1, 5000),
  }),

  /* ── paper ────────────────────────────────────────────────────────────────────────────────────────────────── */
  ...section('Paper', {
    paperAlpha: num(0.15, 'Paper grain over the frame: opacity of the multiply.', 0, 1),
    vignetteAlpha: num(0.1, 'Warm vignette at the corners: opacity.', 0, 1),
  }),
});

export type PickupParams = z.output<typeof PickupParamsSchema>;
export type PickupParamsInput = z.input<typeof PickupParamsSchema>;

/** Fill every missing param with the film's value and check the rest. */
export function pickupParams(input: Record<string, unknown> = {}): PickupParams {
  return PickupParamsSchema.parse(input);
}

/** The film's params. */
export const FILM_PARAMS: PickupParams = pickupParams();

/** Names of the params that name an artifact, with the kinds each accepts. */
export function artifactParams(): Record<string, readonly ArtifactKind[]> {
  const out: Record<string, readonly ArtifactKind[]> = {};
  for (const [name, field] of Object.entries(PickupParamsSchema.shape)) {
    const inner = (field as { unwrap?: () => unknown }).unwrap?.() ?? field;
    const meta = (inner as { meta?: () => unknown }).meta?.() as { artifact?: readonly ArtifactKind[] } | undefined;
    if (meta?.artifact) out[name] = meta.artifact;
  }
  return out;
}
