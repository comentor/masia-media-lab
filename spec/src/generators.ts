/**
 * Procedural layer generators: the vocabulary a spec can draw without any media file.
 *
 * This table is the contract between the spec and whoever draws it. A generator is a pure function of
 * (params, layer-local time, frame size): same inputs, same pixels, no clock and no unseeded randomness.
 * Every generator also honours the reserved param `timeOffsetMs` (added to the layer-local time), which is
 * how a split scene keeps traffic and twinkle continuous across the seam.
 */
import type { ArtifactKind, GeneratorId } from './schema.ts';
import { GENERATORS } from './schema.ts';
import { HIGHWAY_BOLT } from './highway.ts';

export type ParamValue = number | string | boolean;

export interface ParamDef {
  type: 'number' | 'string' | 'boolean';
  default: ParamValue;
  min?: number;
  max?: number;
  integer?: boolean;
  doc: string;
  /** What an editor shows in place of the key, e.g. "Flight length". The key stays the name a tool and a film use. */
  title?: string;
  /** The unit of a number, e.g. "s", "ms", "px", "°"; an editor writes it after the value. */
  unit?: string;
  /** The heading an editor puts the field under; fields without one go under "Other". */
  group?: string;
  /** Of a string param: it names one of the scene's artifacts by id, of these kinds (an empty string names none). */
  artifact?: readonly ArtifactKind[];
}

export const RESERVED_PARAMS: Record<string, ParamDef> = {
  timeOffsetMs: { type: 'number', default: 0, min: 0, integer: true, doc: 'Added to layer-local time before drawing.', title: 'Time offset', unit: 'ms', group: 'Time' },
};

/**
 * The longest city flight, seconds. Building a flight plans the camera over every frame, on the thread that loads the film, and
 * the cost grows with the length: about 40 ms per second of flight, 0.8 s for 20 s and 2.4 s for 60 s of planning (one reading in
 * Node on one machine; see `city/README.md`). A layer longer than its flight is fine, it holds the last view; a longer flight would
 * freeze the load of the film for seconds. The four timings can be at most half of it (the share rule).
 */
export const CITY_MAX_FLIGHT_S = 20;

export const GENERATOR_DEFS: Record<GeneratorId, { doc: string; params: Record<string, ParamDef> }> = {
  starfield: {
    doc: 'Seeded points of light with optional twinkle and slow drift.',
    params: {
      count: { type: 'number', default: 400, min: 1, max: 5000, integer: true, doc: 'Number of stars.' },
      seed: { type: 'number', default: 1, integer: true, doc: 'Random seed.' },
      twinkle: { type: 'number', default: 0.3, min: 0, max: 1, doc: 'Brightness modulation depth.' },
      drift: { type: 'number', default: 0.01, min: -1, max: 1, doc: 'Horizontal drift, frame widths per second.' },
      color: { type: 'string', default: '#ffffff', doc: 'CSS color of the stars.' },
    },
  },
  gradient: {
    doc: 'Two-color linear gradient, e.g. a sky.',
    params: {
      from: { type: 'string', default: '#0b1030', doc: 'CSS color at the start of the gradient.' },
      to: { type: 'string', default: '#5b7fb5', doc: 'CSS color at the end.' },
      angleDeg: { type: 'number', default: 180, min: -360, max: 360, doc: 'CSS-style angle: 180 runs top to bottom.' },
    },
  },
  gosper: {
    doc: 'Outline of a Gosper island: the closed fractal made of three Gosper-curve sides.',
    params: {
      order: { type: 'number', default: 3, min: 1, max: 5, integer: true, doc: 'Fractal order; the island has 7^order cells and a boundary of 6 * 3^order edges.' },
      cx: { type: 'number', default: 0.5, min: 0, max: 1, doc: 'Centre x, fraction of frame width.' },
      cy: { type: 'number', default: 0.55, min: 0, max: 1, doc: 'Centre y, fraction of frame height.' },
      size: { type: 'number', default: 0.6, min: 0.05, max: 2, doc: 'Island diameter, fraction of frame height.' },
      rotDeg: { type: 'number', default: 0, min: -360, max: 360, doc: 'Rotation of the island.' },
      stroke: { type: 'string', default: '#9fe3c0', doc: 'CSS color of the outline.' },
      width: { type: 'number', default: 2, min: 0.5, max: 20, doc: 'Outline width, px at 720p.' },
      fill: { type: 'string', default: '', doc: 'CSS fill color; empty = no fill.' },
      drawOnMs: { type: 'number', default: 0, min: 0, max: 60000, integer: true, doc: 'Draw the outline on over this many ms; 0 = whole outline at once.' },
    },
  },
  traffic: {
    doc: 'Dots moving along parallel lanes, each lane at its own speed and direction.',
    params: {
      count: { type: 'number', default: 60, min: 1, max: 2000, integer: true, doc: 'Number of dots.' },
      lanes: { type: 'number', default: 6, min: 1, max: 40, integer: true, doc: 'Number of lanes.' },
      seed: { type: 'number', default: 1, integer: true, doc: 'Random seed.' },
      speed: { type: 'number', default: 0.08, min: 0, max: 2, doc: 'Mean speed, frame widths per second.' },
      radius: { type: 'number', default: 0.004, min: 0.0005, max: 0.05, doc: 'Dot radius, fraction of frame height.' },
      color: { type: 'string', default: '#ffd27a', doc: 'CSS color of the dots.' },
      top: { type: 'number', default: 0.35, min: 0, max: 1, doc: 'Top of the lane band, fraction of frame height.' },
      bottom: { type: 'number', default: 0.75, min: 0, max: 1, doc: 'Bottom of the lane band.' },
    },
  },
  solid: {
    doc: 'A single flat color.',
    params: { color: { type: 'string', default: '#000000', doc: 'CSS color.' } },
  },
  city: {
    doc: 'A seeded city on a sphere flown by one camera move, from a single home out to the whole city. Layer-local time is the second of the flight (timeOffsetMs is the flight second the layer starts at); after flightS the camera holds its last view. The spec only describes and checks this layer: drawing it takes the city and player packages of the source repository (not published), and a player without the city draws a placeholder card.',
    params: {
      seed: { type: 'number', default: 1, min: 0, max: 4_294_967_295, integer: true, doc: 'City seed: the same seed grows the same city.', title: 'Seed', group: 'City' },
      flightS: { type: 'number', default: 6, min: 1, max: CITY_MAX_FLIGHT_S, doc: 'Length of the whole flight, seconds. A longer layer holds the last view.', title: 'Flight length', unit: 's', group: 'Flight' },
      holdS: { type: 'number', default: 0.6, min: 0, max: CITY_MAX_FLIGHT_S / 2, doc: 'Hold on the first view (one home) before the camera pulls back, seconds.', title: 'Hold on the home', unit: 's', group: 'Flight' },
      gronoS: { type: 'number', default: 0.5, min: 0, max: CITY_MAX_FLIGHT_S / 2, doc: 'The camera nearly parks this long at the second stop of the flight, a grono: the city\'s word for a family, one heart sphere with nine homes around it, seconds.', title: 'Stop at the grono', unit: 's', group: 'Flight' },
      nodeS: { type: 'number', default: 0.5, min: 0, max: CITY_MAX_FLIGHT_S / 2, doc: 'The camera nearly parks this long at the third stop, a node: the cluster of twelve families (gronos) the home belongs to, seconds.', title: 'Stop at the node', unit: 's', group: 'Flight' },
      finalS: { type: 'number', default: 1.2, min: 0.1, max: CITY_MAX_FLIGHT_S / 2, doc: 'From arrival on the whole city to the end of the flight, a slow drift back, seconds.', title: 'Final drift', unit: 's', group: 'Flight' },
      path: { type: 'string', default: '', artifact: ['data'], doc: 'A camera path of the scene to fly instead of the zoom-out: the id of a data artifact holding flight keys (spec flight-path.ts). Empty: the zoom-out. The timings above do not move a path.', title: 'Camera path', group: 'Flight' },
    },
  },
  // The scene engines. Their params are not listed here: each engine's package has a zod schema of all of them and registers it
  // with `registerEngineParams` (engines.ts). Until it is registered, a param is taken as it is (a number, a string or a boolean).
  sphere: { doc: 'Scene engine: the city sphere and the capsule sphere, the nest that opens, the roll.', params: {} },
  island: { doc: 'Scene engine: the island, its terrain and the flight over it.', params: {} },
  pickup: { doc: 'Scene engine: the pickup on the road, its background, the family on board and the gags timed to words.', params: {} },
  'comic-flip': { doc: 'Scene engine: comic panels flipping in a wave, timed to words.', params: {} },
  papyrus: { doc: 'Scene engine: the papyrus and its twelve-sided letters.', params: {} },
  highway: {
    doc: 'The paint and the light of a highway seen in perspective (a road picture laid over the frame): part "marks" paints the stop line, the lane arrows and the give-way triangle on the road; part "bolt" draws the light of a ball that flies off the road into the sky (its trail, the take-off flash, the twinkle where it vanishes). Road px are the road picture\'s own pixels; the road sits at `left` (moving from left0 to left1 over spanMs of layer time plus timeOffsetMs) and `top`, `k` frame heights per road px. The defaults are the highway of the lore film (scene 2).',
    params: {
      part: { type: 'string', default: 'marks', doc: 'What to draw: "marks" (the road paint) or "bolt" (the flight light).', title: 'Part' },
      k: { type: 'number', default: 0.0010787, min: 0.00001, max: 1, doc: 'Scale: frame heights per road px.', title: 'Road scale', group: 'Road' },
      left0: { type: 'number', default: 0, min: -10, max: 10, doc: 'Left edge of the road picture at time 0, frame heights from the left of the frame.', title: 'Road left at start', group: 'Road' },
      left1: { type: 'number', default: -0.05876, min: -10, max: 10, doc: 'Left edge of the road picture at spanMs (the road drifts linearly between the two).', title: 'Road left at end', group: 'Road' },
      top: { type: 'number', default: -0.00108, min: -10, max: 10, doc: 'Top edge of the road picture, frame heights from the top of the frame.', title: 'Road top', group: 'Road' },
      spanMs: { type: 'number', default: 16800, min: 1, doc: 'Time over which the road drifts from left0 to left1 (layer time plus timeOffsetMs).', title: 'Drift time', unit: 'ms', group: 'Road' },
      focal: { type: 'number', default: 1427, min: 1, doc: 'Perspective: a lane width in road px at depth Z is focal / Z.', title: 'Focal', group: 'Perspective' },
      vanishY: { type: 'number', default: 35, doc: 'Perspective: the horizon row, road px.', title: 'Horizon', unit: 'px', group: 'Perspective' },
      laneK: { type: 'number', default: 0.25566, min: 0.0001, doc: 'Perspective: lane width over the distance below the horizon.', title: 'Lane slope', group: 'Perspective' },
      axisX0: { type: 'number', default: 1059, doc: 'The road\'s centre line at row axisY0, road px.', title: 'Axis x', unit: 'px', group: 'Perspective' },
      axisK: { type: 'number', default: 0.0694, doc: 'The centre line leans: x grows by axisK per row upwards.', title: 'Axis lean', group: 'Perspective' },
      axisY0: { type: 'number', default: 920, doc: 'The row axisX0 is measured at, road px.', title: 'Axis row', unit: 'px', group: 'Perspective' },
      stopY: { type: 'number', default: 540, doc: 'The stop line\'s row, road px.', title: 'Stop line row', unit: 'px', group: 'Marks' },
      line: { type: 'number', default: 0.24, min: 0.01, max: 2, doc: 'Stop line thickness, lane widths.', title: 'Line thickness', group: 'Marks' },
      arrowLength: { type: 'number', default: 1.5, min: 0.1, max: 10, doc: 'Lane arrow length, lane widths.', title: 'Arrow length', group: 'Marks' },
      arrowFromLine: { type: 'number', default: 2.4, min: 0, max: 20, doc: 'The arrows\' tails this far before the stop line, lane widths.', title: 'Arrow distance', group: 'Marks' },
      yieldFromLine: { type: 'number', default: 4.2, min: 0, max: 20, doc: 'The give-way triangle\'s apex this far before the stop line, lane widths.', title: 'Triangle distance', group: 'Marks' },
      yieldW: { type: 'number', default: 0.62, min: 0.05, max: 2, doc: 'Give-way triangle width, lane widths.', title: 'Triangle width', group: 'Marks' },
      yieldL: { type: 'number', default: 1.25, min: 0.05, max: 5, doc: 'Give-way triangle length, lane widths.', title: 'Triangle length', group: 'Marks' },
      color: { type: 'string', default: 'rgb(222,220,236)', doc: 'CSS color of the paint.', title: 'Paint', group: 'Marks' },
      alpha: { type: 'number', default: 0.6, min: 0, max: 1, doc: 'Opacity of the paint.', title: 'Paint opacity', group: 'Marks' },
      fromX: { type: 'number', default: 1114.09, doc: 'Where the ball takes off, road px.', title: 'Take-off x', unit: 'px', group: 'Bolt' },
      fromY: { type: 'number', default: 506.64, doc: 'Where the ball takes off, road px.', title: 'Take-off y', unit: 'px', group: 'Bolt' },
      ball: { type: 'number', default: 54.26, min: 0, doc: 'The ball\'s diameter at take-off, road px.', title: 'Ball size', unit: 'px', group: 'Bolt' },
      targetX: { type: 'number', default: HIGHWAY_BOLT.target.x, doc: 'Where it vanishes, road px.', title: 'Target x', unit: 'px', group: 'Bolt' },
      targetY: { type: 'number', default: HIGHWAY_BOLT.target.y, doc: 'Where it vanishes, road px.', title: 'Target y', unit: 'px', group: 'Bolt' },
      controlDX: { type: 'number', default: HIGHWAY_BOLT.control.dx, doc: 'The arc bends towards take-off plus this, road px.', title: 'Arc bend x', unit: 'px', group: 'Bolt' },
      controlDY: { type: 'number', default: HIGHWAY_BOLT.control.dy, doc: 'The arc bends towards take-off plus this, road px.', title: 'Arc bend y', unit: 'px', group: 'Bolt' },
      boltMs: { type: 'number', default: 11428, min: 0, doc: 'Take-off (layer time plus timeOffsetMs).', title: 'Take-off', unit: 'ms', group: 'Bolt' },
      boltEndMs: { type: 'number', default: 13450.4, min: 0, doc: 'Gone: the ball has reached the target.', title: 'Gone', unit: 'ms', group: 'Bolt' },
      resumeMs: { type: 'number', default: 14398.4, min: 0, doc: 'The twinkle where it vanished lasts until halfway from boltEndMs to this.', title: 'Twinkle end', unit: 'ms', group: 'Bolt' },
    },
  },
};

/**
 * The share of a city flight that must be left for the fly-out once the holds, the two stops and the final are taken out.
 * What was measured (one machine, one run each; the flight sampled 3001 times over 1.2 flights, each timing in turn taking all it
 * may, and an even split; "steps back" means the distance to the city, as its logarithm, shrinking while the camera zooms out):
 * - at 50% it never steps back and the camera is always finite: seeds 1 to 12 at 2 s and 6 s, and seeds 1 to 3 at 30 s and 60 s
 *   (those two lengths were measured before the longest flight was set to `CITY_MAX_FLIGHT_S`);
 * - the same at 49%, 47% and 46% (seeds 1 to 12 at 2 s and 6 s);
 * - at 45% every seed steps back at 6 s, by up to 0.002 (2 s is still clean), and seeds 1 to 3 at 30 s and 60 s by up to 0.03;
 * - at 42% every seed steps back, by up to 0.07 at 2 s and 0.13 at 6 s.
 * So half is a round number four points above the lowest share found clean (46%), not a proof: other seeds and lengths were not
 * tried. `city/test/fly-share.test.ts` repeats part of it: the corners at exactly half, and one set of corners below it.
 */
export const CITY_MIN_FLY_SHARE = 0.5;

export function isGeneratorId(v: unknown): v is GeneratorId {
  return typeof v === 'string' && (GENERATORS as readonly string[]).includes(v);
}

/**
 * The generators a package of the lab draws (the five scene engines and the city), as against the built-in 2D generators. A
 * single-scene render of the engine layers (`film render --scene <id> --layers engine`) shows these and parks the rest.
 */
export const ENGINE_GENERATORS = ['sphere', 'island', 'pickup', 'comic-flip', 'papyrus', 'city'] as const satisfies readonly GeneratorId[];

/** Whether a layer is drawn by one of the lab's engines (`ENGINE_GENERATORS`). */
export const isEngineLayer = (l: { kind: string; generator?: string | undefined }): boolean =>
  l.kind === 'procedural' && (ENGINE_GENERATORS as readonly string[]).includes(l.generator ?? '');

/** Params with defaults filled in (and the reserved timeOffsetMs). Unknown keys are dropped. */
export function resolveGeneratorParams(
  id: GeneratorId,
  params: Record<string, ParamValue> | undefined,
): Record<string, ParamValue> {
  const out: Record<string, ParamValue> = {};
  const all = { ...GENERATOR_DEFS[id].params, ...RESERVED_PARAMS };
  for (const [name, def] of Object.entries(all)) {
    const v = params?.[name];
    out[name] = v !== undefined && typeof v === def.type ? v : def.default;
  }
  return out;
}

/** What is wrong with one param value, or null. `known` is false for a name the generator does not define. */
export function paramProblem(
  id: GeneratorId,
  name: string,
  value: unknown,
): { severity: 'error' | 'warning'; message: string } | null {
  const def = GENERATOR_DEFS[id].params[name] ?? RESERVED_PARAMS[name];
  if (!def) return { severity: 'warning', message: `generator "${id}" has no param "${name}" (it will be ignored)` };
  if (typeof value !== def.type) return { severity: 'error', message: `param "${name}" of "${id}" must be a ${def.type}` };
  if (def.type === 'number') {
    const n = value as number;
    if (!Number.isFinite(n)) return { severity: 'error', message: `param "${name}" must be a finite number` };
    if (def.integer && !Number.isInteger(n)) return { severity: 'error', message: `param "${name}" must be an integer` };
    if (def.min !== undefined && n < def.min) return { severity: 'error', message: `param "${name}" is ${n}, below the minimum ${def.min}` };
    if (def.max !== undefined && n > def.max) return { severity: 'error', message: `param "${name}" is ${n}, above the maximum ${def.max}` };
  }
  return null;
}

/**
 * What is wrong with one generator's params taken together (a rule that spans params), or nothing. `paramProblem` judges each
 * value alone; this is the rest. `windowMs` is how long the layer plays, when known, for the rules that look at it.
 *
 * city: the holds, the two stops and the final must leave `CITY_MIN_FLY_SHARE` of the flight to fly out in (an error: below it
 * the camera has to cross the whole city in a blink and the zoom stops being monotone), and a layer that plays past the end of
 * the flight holds the last view for the difference (a warning, like a video layer that outlasts its clip).
 */
export function crossParamProblems(
  id: GeneratorId,
  params: Record<string, ParamValue> | undefined,
  windowMs?: number,
): { severity: 'error' | 'warning'; message: string }[] {
  if (id !== 'city') return [];
  const p = resolveGeneratorParams(id, params);
  const n = (name: string): number => p[name] as number;
  const out: { severity: 'error' | 'warning'; message: string }[] = [];
  const round = (x: number): number => Math.round(x * 1000) / 1000;
  const taken = n('holdS') + n('gronoS') + n('nodeS') + n('finalS');
  const need = CITY_MIN_FLY_SHARE * n('flightS');
  if (n('flightS') - taken < need - 1e-9) {
    out.push({
      severity: 'error',
      message: `city flight: holdS + gronoS + nodeS + finalS is ${round(taken)} s of a ${round(n('flightS'))} s flight, which leaves ${round(n('flightS') - taken)} s to fly out; at least ${round(need)} s (${CITY_MIN_FLY_SHARE * 100}% of the flight) is needed`,
    });
  }
  if (windowMs !== undefined) {
    const from = n('timeOffsetMs') / 1000;
    const to = (n('timeOffsetMs') + windowMs) / 1000;
    if (from >= n('flightS')) {
      out.push({ severity: 'warning', message: `city flight: the layer starts at flight second ${round(from)}, after the ${round(n('flightS'))} s flight has ended: it shows one still view` });
    } else if (to > n('flightS') + 1e-9) {
      out.push({ severity: 'warning', message: `city flight: the layer plays to flight second ${round(to)} but the flight is ${round(n('flightS'))} s long: the camera holds its last view for the last ${round(to - n('flightS'))} s` });
    }
  }
  return out;
}
