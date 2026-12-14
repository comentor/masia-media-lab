/**
 * A flight path: one camera, frame by frame, as plain JSON that any renderer can fly.
 *
 * The same file drives the Blender render of a 3D scene (`blender/`) and can drive the three.js one. It names its scene and
 * carries no units: the scene defines its frame (for `island`: the island world model, glTF axes +X east, +Y up, -Z north,
 * 1 unit = 1 km; see `blender/README.md`).
 *
 *   { "version": 1, "scene": "island", "fps": 30,
 *     "frames": [ { "t": 0, "eye": [x, y, z], "look": [x, y, z], "fovDeg": 58.7155, "shiftY": -0.04 }, ... ] }
 *
 * - `t`: seconds from the start of the path; strictly increasing. Frame i is meant to be shown at `t`, usually `i / fps`.
 * - `eye`: the camera position. `look`: a point the camera looks at (any distance); the up vector is the frame's +Y, so the
 *   view may not point straight up or down.
 * - `fovDeg`: the VERTICAL field of view of the frame, degrees (three.js `PerspectiveCamera.fov`). The horizontal one follows
 *   from the output aspect.
 * - `shiftY` (optional, default 0): a vertical lens shift, a fraction of the frame height; positive moves the view up (the
 *   picture moves down), like Blender's `shift_y` and three.js `setViewOffset`. The film's island flight uses -0.04: a level
 *   camera puts the horizon at 46 % of the height from the top instead of 50 %.
 */
import { z } from 'zod';

export const FLIGHT_PATH_VERSION = 1;

const finite = z.number(); // zod 4: finite only (no NaN, no Infinity)
const vec3 = z.tuple([finite, finite, finite]);

export const flightFrameSchema = z
  .object({
    t: finite.min(0),
    eye: vec3,
    look: vec3,
    fovDeg: finite.gt(0).lt(180),
    shiftY: finite.min(-1).max(1).optional(),
  })
  .strict();

export const flightPathSchema = z
  .object({
    version: z.literal(FLIGHT_PATH_VERSION),
    scene: z.string().regex(/^[a-z][a-z0-9-]*$/, 'a scene id: lower case letters, digits and dashes'),
    fps: finite.gt(0).max(240),
    frames: z.array(flightFrameSchema).min(1),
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

export type FlightFrame = z.infer<typeof flightFrameSchema>;
export type FlightPath = z.infer<typeof flightPathSchema>;

/** Parse a flight path; throws a readable error naming the first problems. */
export function parseFlightPath(input: unknown): FlightPath {
  const r = flightPathSchema.safeParse(input);
  if (r.success) return r.data;
  const lines = r.error.issues.slice(0, 5).map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`);
  const more = r.error.issues.length > 5 ? ` (+${r.error.issues.length - 5} more)` : '';
  throw new Error(`not a flight path: ${lines.join('; ')}${more}`);
}

/** The frame that is on screen at `t` seconds: the last one whose `t` is not after it (the first one before the start). */
export function flightFrameAt(path: FlightPath, t: number): FlightFrame {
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
