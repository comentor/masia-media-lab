/**
 * A camera path of a 3D scene as data: the one home of its two forms, for every package that writes or flies one (the island and
 * city engines and viewers, the Blender render, the editor, the tools and the player).
 *
 *  - **frames**: one camera per frame, nothing interpolated. What a recorder writes and a renderer reads:
 *
 *      { "version": 1, "scene": "island", "fps": 30,
 *        "frames": [ { "t": 0, "eye": [x, y, z], "look": [x, y, z], "fovDeg": 58.7155, "shiftY": -0.04 }, ... ] }
 *
 *  - **keys**: the form a person or a tool edits, `{ version: 1, scene, interpolation: 'hermite', keys: [{ at, eye, look, fovDeg?, ease? }] }`.
 *    `flightSampler` turns keys into a camera at any second, `sampleFlightKeys` into frames, and `simplifyFlight` turns frames
 *    back into keys within a stated tolerance.
 *
 * Frames:
 * - `t`: seconds from the start of the path; strictly increasing. Frame i is meant to be shown at `t`, usually `i / fps`.
 * - `eye`: the camera position. `look`: a point the camera looks at (any distance); the up vector is +y, so the view may not
 *   point straight up or down.
 * - `fovDeg`: the VERTICAL field of view, degrees (three.js `PerspectiveCamera.fov`); the horizontal one follows from the output
 *   aspect.
 * - `shiftY` (optional, default 0): a vertical lens shift, a share of the frame height; positive moves the view up (the picture
 *   moves down), like Blender's `shift_y` and three.js `setViewOffset`. The film's island flight uses -0.04: a level camera puts
 *   the horizon at 46 % of the height from the top instead of 50 %. Keys carry one lens shift for the whole path (their own
 *   `shiftY`): frames that all share one keep it as keys, and every frame sampled from the keys gets it back.
 *
 * Units and axes are the scene's own; every scene here has x east, y up, z south (-z north). `scene` names the world `eye` and
 * `look` are in: the `island` and `city` engines fly metres in their own worlds; `island/flights/film.json` is the film's flight in
 * the frame of the film's world model, 1 unit = 1 km, which the Blender render flies (`blender/README.md`), not the island engine.
 *
 * Interpolation of keys (`hermite`): each coordinate of `eye` and `look` is a cubic Hermite curve through the keys, with
 * finite-difference slopes (Catmull-Rom for uneven times) and a zero slope at the first and the last key, so the camera starts
 * and stops without a jolt and passes through every key. A key's `ease` (linear when absent) warps time across the span that
 * starts at it, the way a 2D camera key's ease does (`applyEase`). `fovDeg` is linear in the warped time between the keys that
 * name one; a key without one holds the last named value (the first named one before it, the engine's lens when none is named).
 * Before the first key the camera holds the first key; after the last key, the last. Pure data and a pure function of `t`: no
 * clock, no random number.
 *
 * In a film the keys are a scene artifact of kind `data` that the engine layer's `path` param names; `flightKeysDataUrl` puts
 * the JSON in the artifact's `src` itself, so the film file carries its path and needs no side file. An artifact whose `src` is a
 * file may hold either form (`flightKeysFromJson`).
 */
import { z } from 'zod';
import { applyEase } from './camera.ts';
import { sha256Hex } from './hash.ts';
import { EaseSchema } from './schema.ts';

/** The version of both forms. */
export const FLIGHT_PATH_VERSION = 1;

/** The scenes a camera path is for: the 3D engines that fly one. */
export const FLIGHT_SCENES = ['island', 'city'] as const;
export const FlightSceneSchema = z.enum(FLIGHT_SCENES);
export type FlightScene = z.infer<typeof FlightSceneSchema>;

const finite = z.number(); // zod 4: finite only (no NaN, no Infinity)
export const FlightVec3Schema = z.tuple([finite, finite, finite]);
export type FlightVec3 = [number, number, number];

const fov = finite.gt(0).lt(180);

/** One frame of a path: the second, the eye, the point it looks at, the vertical field of view in degrees, a lens shift. */
export const FlightFrameSchema = z
  .object({
    t: finite.min(0),
    eye: FlightVec3Schema,
    look: FlightVec3Schema,
    fovDeg: fov,
    shiftY: finite.min(-1).max(1).optional(),
  })
  .strict();
export type FlightFrame = z.infer<typeof FlightFrameSchema>;

/** A path as one camera per frame: frames in strictly rising time, each with a view a renderer can fly. */
export const FlightFramesSchema = z
  .object({
    version: z.literal(FLIGHT_PATH_VERSION),
    scene: FlightSceneSchema,
    fps: finite.gt(0).max(240),
    frames: z.array(FlightFrameSchema).min(1),
  })
  .strict()
  .superRefine((path, ctx) => {
    let prev = -Infinity;
    path.frames.forEach((f, i) => {
      if (!(f.t > prev)) ctx.addIssue({ code: 'custom', path: ['frames', i, 't'], message: `t must grow: frame ${i} is at ${f.t} s, the one before at ${prev} s` });
      prev = f.t;
      const d = [f.look[0] - f.eye[0], f.look[1] - f.eye[1], f.look[2] - f.eye[2]] as const;
      const len = Math.hypot(d[0], d[1], d[2]);
      if (len === 0) ctx.addIssue({ code: 'custom', path: ['frames', i, 'look'], message: `frame ${i}: look is the eye itself, so the view has no direction` });
      else if (Math.hypot(d[0], d[2]) / len < 1e-6) ctx.addIssue({ code: 'custom', path: ['frames', i, 'look'], message: `frame ${i}: the view points straight up or down (+Y is up), so its roll is undefined` });
    });
  });
export type FlightFrames = z.infer<typeof FlightFramesSchema>;

/** Parse a path of frames; throws a readable error naming the first problems. */
export function parseFlightFrames(input: unknown): FlightFrames {
  const r = FlightFramesSchema.safeParse(input);
  if (r.success) return r.data;
  const lines = r.error.issues.slice(0, 5).map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`);
  const more = r.error.issues.length > 5 ? ` (+${r.error.issues.length - 5} more)` : '';
  throw new Error(`not a flight path: ${lines.join('; ')}${more}`);
}

/** The frame that is on screen at `t` seconds: the last one whose `t` is not after it (the first one before the start). */
export function flightFrameAt(path: FlightFrames, t: number): FlightFrame {
  const fr = path.frames;
  let lo = 0;
  let hi = fr.length - 1;
  if (t <= fr[0]!.t) return fr[0]!;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (fr[mid]!.t <= t + 1e-9) lo = mid;
    else hi = mid - 1;
  }
  return fr[lo]!;
}

/** One key of an editable path. `fovDeg` absent: hold the last named lens. `ease`: the time warp of the span that starts here. */
export const FlightKeySchema = z.object({
  at: finite.min(0),
  eye: FlightVec3Schema,
  look: FlightVec3Schema,
  fovDeg: fov.optional(),
  ease: EaseSchema.optional(),
});
export type FlightKey = z.infer<typeof FlightKeySchema>;

/** What is wrong with a key list: times that do not rise, an eye on its own aim point. Empty when it is a path. */
export function flightKeyProblems(keys: readonly FlightKey[]): string[] {
  const out: string[] = [];
  if (keys.length < 2) out.push(`a path needs at least 2 keys, it has ${keys.length}`);
  keys.forEach((k, i) => {
    const prev = keys[i - 1];
    if (prev && !(k.at > prev.at)) out.push(`key ${i} is at ${k.at} s, not after key ${i - 1} at ${prev.at} s: key times must rise`);
    if (k.eye.every((v, j) => v === k.look[j])) out.push(`key ${i}: the eye sits on its own aim point`);
  });
  return out;
}

/** An editable path: keys in rising time, joined by Hermite curves. */
export const FlightKeysSchema = z
  .object({
    version: z.literal(FLIGHT_PATH_VERSION),
    scene: FlightSceneSchema,
    interpolation: z.literal('hermite'),
    keys: z.array(FlightKeySchema),
    /** A vertical lens shift held over the whole path, as a frame's `shiftY`; absent: none. */
    shiftY: finite.min(-1).max(1).optional(),
  })
  .superRefine((doc, ctx) => {
    for (const message of flightKeyProblems(doc.keys)) ctx.addIssue({ code: 'custom', path: ['keys'], message });
  });
export type FlightKeys = z.infer<typeof FlightKeysSchema>;

/** A camera at one second. */
export interface FlightPose {
  eye: FlightVec3;
  look: FlightVec3;
  fovDeg: number;
}

/** The length of a path, seconds: the time of its last key. */
export const flightSeconds = (doc: Pick<FlightKeys, 'keys'>): number => doc.keys[doc.keys.length - 1]?.at ?? 0;

/** The index of the span `[keys[i].at, keys[i+1].at)` that holds `t`, for `t` strictly inside the path. */
function spanOf(times: readonly number[], t: number): number {
  let lo = 0;
  let hi = times.length - 2;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (times[mid]! <= t) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/**
 * The camera of a key path at any second. `lensDeg` is the engine's lens, for a path whose keys name none. The returned
 * function is pure; it reads nothing but the keys.
 */
export function flightSampler(doc: Pick<FlightKeys, 'keys'>, lensDeg: number): (t: number) => FlightPose {
  const keys = doc.keys;
  const n = keys.length;
  if (n === 0) throw new Error('flightSampler: a path with no keys');
  const times = keys.map((k) => k.at);
  // six channels: eye x y z, look x y z
  const values = keys.map((k) => [...k.eye, ...k.look]);
  const slopes = values.map((v, i) =>
    v.map((_, c) => (i === 0 || i === n - 1 ? 0 : (values[i + 1]![c]! - values[i - 1]![c]!) / (times[i + 1]! - times[i - 1]!))),
  );
  // the lens per key: its own, else the last named before it, else the first named after it, else the engine's
  const firstNamed = keys.find((k) => k.fovDeg !== undefined)?.fovDeg ?? lensDeg;
  const lens: number[] = [];
  keys.forEach((k, i) => lens.push(k.fovDeg ?? (i === 0 ? firstNamed : lens[i - 1]!)));
  const pose = (row: readonly number[], f: number): FlightPose => ({ eye: [row[0]!, row[1]!, row[2]!], look: [row[3]!, row[4]!, row[5]!], fovDeg: f });
  return (t) => {
    if (n === 1 || t <= times[0]!) return pose(values[0]!, lens[0]!);
    if (t >= times[n - 1]!) return pose(values[n - 1]!, lens[n - 1]!);
    const i = spanOf(times, t);
    const h = times[i + 1]! - times[i]!;
    const s = applyEase(keys[i]!.ease, (t - times[i]!) / h);
    const s2 = s * s;
    const s3 = s2 * s;
    const a = values[i]!;
    const b = values[i + 1]!;
    const ma = slopes[i]!;
    const mb = slopes[i + 1]!;
    const row = a.map((_, c) => (2 * s3 - 3 * s2 + 1) * a[c]! + (s3 - 2 * s2 + s) * h * ma[c]! + (-2 * s3 + 3 * s2) * b[c]! + (s3 - s2) * h * mb[c]!);
    return pose(row, lens[i]! + (lens[i + 1]! - lens[i]!) * s);
  };
}

/** The camera of a key path at one second (builds a sampler; use `flightSampler` for many seconds). */
export const flightKeysAt = (doc: Pick<FlightKeys, 'keys'>, t: number, lensDeg: number): FlightPose => flightSampler(doc, lensDeg)(t);

/** A key path as frames: one per `1/fps` from 0 to its last key (the last frame at or before it). */
export function sampleFlightKeys(doc: FlightKeys, fps: number, lensDeg: number): FlightFrames {
  const at = flightSampler(doc, lensDeg);
  const count = Math.floor(flightSeconds(doc) * fps + 1e-9) + 1;
  const frames: FlightFrame[] = [];
  for (let i = 0; i < count; i++) {
    const t = Math.round((i / fps) * 1e6) / 1e6;
    frames.push({ t, ...at(t), ...(doc.shiftY !== undefined && doc.shiftY !== 0 ? { shiftY: doc.shiftY } : {}) });
  }
  return { version: FLIGHT_PATH_VERSION, scene: doc.scene, fps, frames };
}

/**
 * How far keys may stray from the frames they were made from. A frame is matched when all three hold:
 *  - the eye is within `eyeShare` of the frame's eye-to-aim distance (but never asked closer than `minEyeM`): a far, wide view
 *    may move more than a close one before it shows;
 *  - the aim direction is within `aimDeg` degrees;
 *  - the lens is within `fovDeg` degrees.
 */
export interface FlightTolerance {
  eyeShare: number;
  minEyeM: number;
  aimDeg: number;
  fovDeg: number;
}

/** The tolerance a recording is simplified with: 1% of the aim distance (at least 5 cm), 0.5° of aim, 0.25° of lens. */
export const FLIGHT_TOLERANCE: FlightTolerance = { eyeShare: 0.01, minEyeM: 0.05, aimDeg: 0.5, fovDeg: 0.25 };

/** Keys are written to this many decimals (a millimetre, a tenth of a millisecond, a hundredth of a degree). */
const round = (v: number, digits: number): number => {
  const k = 10 ** digits;
  return Math.round(v * k) / k || 0;
};

const sub = (a: readonly number[], b: readonly number[]): number[] => a.map((v, i) => v - b[i]!);
const norm = (a: readonly number[]): number => Math.hypot(...a);

/** The worst of the three errors of a camera against a frame, as a share of the tolerance: at most 1 is a match. */
export function poseError(frame: FlightFrame, pose: FlightPose, tol: FlightTolerance = FLIGHT_TOLERANCE): number {
  const reach = norm(sub(frame.look, frame.eye));
  const eye = norm(sub(pose.eye, frame.eye)) / Math.max(tol.minEyeM, tol.eyeShare * reach);
  const d0 = sub(frame.look, frame.eye);
  const d1 = sub(pose.look, pose.eye);
  const n0 = norm(d0);
  const n1 = norm(d1);
  const cos = n0 > 0 && n1 > 0 ? Math.min(1, Math.max(-1, (d0[0]! * d1[0]! + d0[1]! * d1[1]! + d0[2]! * d1[2]!) / (n0 * n1))) : 1;
  const aim = (Math.acos(cos) * 180) / Math.PI / tol.aimDeg;
  const lens = Math.abs(pose.fovDeg - frame.fovDeg) / tol.fovDeg;
  return Math.max(eye, aim, lens);
}

/**
 * Frames to keys: start with the first and the last frame, then keep adding the frame the keys miss worst until every frame
 * is matched within `tol` (or every frame is a key). Keys pass through the frames they are made from, so the loop ends. A lens
 * that never changes is not written into the keys. The result is plain data: the same frames give the same keys.
 */
export function simplifyFlight(path: FlightFrames, tol: FlightTolerance = FLIGHT_TOLERANCE): FlightKeys {
  const frames = path.frames;
  const lensDeg = frames[0]!.fovDeg;
  const fixedLens = frames.every((f) => Math.abs(f.fovDeg - lensDeg) <= 1e-9);
  const keyOf = (f: FlightFrame): FlightKey => ({
    at: round(f.t, 4),
    eye: [round(f.eye[0], 3), round(f.eye[1], 3), round(f.eye[2], 3)],
    look: [round(f.look[0], 3), round(f.look[1], 3), round(f.look[2], 3)],
    ...(fixedLens ? {} : { fovDeg: round(f.fovDeg, 2) }),
  });
  const shift = frames[0]!.shiftY ?? 0;
  // one lens shift held over every frame stays with the keys; a shift that changes is not something keys can say
  const lens = shift !== 0 && frames.every((f) => (f.shiftY ?? 0) === shift) ? { shiftY: shift } : {};
  const chosen = new Set<number>([0, Math.max(1, frames.length - 1)].filter((i) => i < frames.length));
  // a path of one frame is a hold: the same camera twice, a frame apart
  if (frames.length === 1) {
    const f = frames[0]!;
    return { version: FLIGHT_PATH_VERSION, scene: path.scene, interpolation: 'hermite', keys: [keyOf(f), keyOf({ ...f, t: f.t + 1 / path.fps })], ...lens };
  }
  const build = (): FlightKey[] => [...chosen].sort((a, b) => a - b).map((i) => keyOf(frames[i]!));
  for (;;) {
    const keys = build();
    const at = flightSampler({ keys }, lensDeg);
    let worst = -1;
    let worstErr = 1;
    frames.forEach((f, i) => {
      if (chosen.has(i)) return;
      const e = poseError(f, at(f.t), tol);
      if (e > worstErr) {
        worstErr = e;
        worst = i;
      }
    });
    if (worst < 0) return { version: FLIGHT_PATH_VERSION, scene: path.scene, interpolation: 'hermite', keys, ...lens };
    chosen.add(worst);
  }
}

/** The largest error of keys against frames, as a share of the tolerance (at most 1: every frame is matched). */
export function flightFit(keys: FlightKeys, path: FlightFrames, tol: FlightTolerance = FLIGHT_TOLERANCE): number {
  const at = flightSampler(keys, path.frames[0]!.fovDeg);
  return path.frames.reduce((worst, f) => Math.max(worst, poseError(f, at(f.t), tol)), 0);
}

const DATA_PREFIX = 'data:application/json,';

/** The JSON text of a key path, as it is stored and hashed. */
export const flightKeysJson = (doc: FlightKeys): string => JSON.stringify(doc);

/**
 * A key path as a `data:` URL: the JSON itself, with only `%`, `#` and white space escaped, so it stays readable in the film
 * file and any browser or Node `fetch` reads it back.
 */
export function flightKeysDataUrl(doc: FlightKeys): string {
  return DATA_PREFIX + flightKeysJson(doc).replace(/[%#\s]/g, (c) => encodeURIComponent(c));
}

/** The artifact fields that carry a key path in a scene: the data URL, its sha256 and size (of the JSON text). */
export function flightKeysArtifact(doc: FlightKeys): { src: string; sha256: string; bytes: number } {
  const json = flightKeysJson(doc);
  return { src: flightKeysDataUrl(doc), sha256: sha256Hex(json), bytes: new TextEncoder().encode(json).length };
}

/**
 * The key path in a `data:application/json` URL (as `flightKeysDataUrl` writes it; frames are simplified into keys), or null for
 * any other src (a file, another URL). Throws on a bad path.
 */
export function flightKeysFromSrc(src: string): FlightKeys | null {
  if (!src.startsWith('data:application/json')) return null;
  const comma = src.indexOf(',');
  const head = src.slice(0, comma);
  const body = src.slice(comma + 1);
  const text = head.endsWith(';base64') ? new TextDecoder().decode(Uint8Array.from(atob(body), (c) => c.charCodeAt(0))) : decodeURIComponent(body);
  return flightKeysFromJson(JSON.parse(text));
}

/** A key path from parsed JSON: the keys form as it is, or frames simplified into keys. */
export function flightKeysFromJson(json: unknown, tol: FlightTolerance = FLIGHT_TOLERANCE): FlightKeys {
  const asFrames = FlightFramesSchema.safeParse(json);
  if (asFrames.success) return simplifyFlight(asFrames.data, tol);
  return FlightKeysSchema.parse(json);
}
