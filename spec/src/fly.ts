/**
 * Free flight in an engine's viewer: a camera flown by hand, the recorder that turns what was flown into a camera path
 * (`./flight-path.ts`), and "save to scene". Pure: the page hands in key codes, drag distances and its clock; nothing here
 * reads a page, a clock or a random number of its own, so a test can fly the same way a person does.
 *
 * Controls (by `KeyboardEvent.code`, so they sit where W, A, S, D sit on any keyboard layout):
 *  - W / S forward and back (along the view, so looking down and pressing W dives), A / D left and right, E / Q up and down
 *    (straight up, whatever the view), Shift held: `fastTimes` faster;
 *  - a drag with the primary button turns the camera (right: turn right, up: look up). One finger on a trackpad is enough:
 *    no right button, no pointer lock, no wheel.
 *
 * The recorder keeps the camera as the page drew it, at whatever rate the page drew, and puts it on an even grid of `fps`
 * frames; `keys()` simplifies those frames with `simplifyFlight` within `FLIGHT_TOLERANCE` (1% of the aim distance for the
 * eye, at least 5 cm; 0.5 degrees of aim; 0.25 degrees of lens): a steady stretch costs a few keys (the path eases in and out
 * at its ends, so an even pace needs a key near each end), a turn a few more.
 */
import {
  FLIGHT_TOLERANCE,
  FlightFramesSchema,
  simplifyFlight,
  type FlightFrame,
  type FlightFrames,
  type FlightKeys,
  type FlightPose,
  type FlightScene,
  type FlightTolerance,
  type FlightVec3,
} from './flight-path.ts';

type Axis = 'forward' | 'right' | 'up';

/** The flight keys, by `KeyboardEvent.code`: the axis each moves along and which way. */
export const FLY_CODES: Readonly<Record<string, readonly [Axis, 1 | -1]>> = {
  KeyW: ['forward', 1],
  KeyS: ['forward', -1],
  KeyD: ['right', 1],
  KeyA: ['right', -1],
  KeyE: ['up', 1],
  KeyQ: ['up', -1],
};
/** The keys that make the flight faster while held. */
export const FLY_FAST_CODES: readonly string[] = ['ShiftLeft', 'ShiftRight'];
/** The keys that turn the camera while held, as a drag does: left and right turn, up and down look up and down. */
export const FLY_LOOK_CODES: Readonly<Record<string, readonly ['yaw' | 'pitch', 1 | -1]>> = {
  ArrowLeft: ['yaw', -1],
  ArrowRight: ['yaw', 1],
  ArrowUp: ['pitch', 1],
  ArrowDown: ['pitch', -1],
};

export interface FlyOptions {
  /** Metres a second at the normal pace. */
  speedMps: number;
  /** How much faster with Shift held. Default 5. */
  fastTimes?: number;
  /** Degrees the camera turns per pixel of drag. Default 0.2. */
  degPerPx?: number;
  /** Degrees a second the camera turns while an arrow key is held. Default 60. */
  turnDegPerS?: number;
  /** How far ahead of the eye the aim point is put, metres: it is what a path's `look` records. Default 10 x `speedMps`. */
  aimM?: number;
}

/** The steepest the camera may look up or down, degrees: straight up or down would leave "turn right" without a meaning. */
export const FLY_MAX_PITCH_DEG = 89;
const RAD = Math.PI / 180;

/** A camera flown by hand. `eye` in the engine's metres; yaw 0 looks along -z (north), positive yaw turns towards +x (east). */
export class FlyRig {
  eye: FlightVec3;
  yawDeg: number;
  pitchDeg: number;
  fovDeg: number;
  /** Metres a second at the normal pace; the page may change it between steps (the city's pace follows its nearest surface). */
  speedMps: number;
  readonly fastTimes: number;
  readonly degPerPx: number;
  readonly turnDegPerS: number;
  /** How far ahead the aim point is put; the page may change it between steps, as it may the pace. */
  aimM: number;
  private readonly held = new Set<string>();

  /** Start where a camera is: its eye, the way it looks, its lens. */
  constructor(pose: FlightPose, opts: FlyOptions) {
    this.speedMps = opts.speedMps;
    this.fastTimes = opts.fastTimes ?? 5;
    this.degPerPx = opts.degPerPx ?? 0.2;
    this.turnDegPerS = opts.turnDegPerS ?? 60;
    this.aimM = opts.aimM ?? 10 * opts.speedMps;
    this.eye = [...pose.eye];
    this.fovDeg = pose.fovDeg;
    const d = [pose.look[0] - pose.eye[0], pose.look[1] - pose.eye[1], pose.look[2] - pose.eye[2]] as const;
    const flat = Math.hypot(d[0], d[2]);
    this.yawDeg = flat > 0 ? Math.atan2(d[0], -d[2]) / RAD : 0;
    this.pitchDeg = clampPitch(Math.atan2(d[1], flat) / RAD);
  }

  /** A key went down or up. True when it is one of the flight's keys (the page then keeps it from scrolling or typing). */
  key(code: string, down: boolean): boolean {
    if (!(code in FLY_CODES) && !(code in FLY_LOOK_CODES) && !FLY_FAST_CODES.includes(code)) return false;
    if (down) this.held.add(code);
    else this.held.delete(code);
    return true;
  }

  /** Let go of every key: the page lost the focus, and a key let go elsewhere would never say so. */
  release(): void {
    this.held.clear();
  }

  /** True while a movement or a turning key is held. */
  get moving(): boolean {
    for (const code of this.held) if (code in FLY_CODES || code in FLY_LOOK_CODES) return true;
    return false;
  }

  /** A drag of `dxPx`, `dyPx` pixels (screen y down): right turns right, up looks up. */
  turn(dxPx: number, dyPx: number): void {
    this.yawDeg = (((this.yawDeg + dxPx * this.degPerPx + 180) % 360) + 360) % 360 - 180;
    this.pitchDeg = clampPitch(this.pitchDeg - dyPx * this.degPerPx);
  }

  /** The unit vector the camera looks along. */
  get dir(): FlightVec3 {
    const y = this.yawDeg * RAD;
    const p = this.pitchDeg * RAD;
    return [Math.sin(y) * Math.cos(p), Math.sin(p), -Math.cos(y) * Math.cos(p)];
  }

  /** Turn and move for `dtS` seconds with the keys held now. Two keys at once (forward and right) are no faster than one. */
  step(dtS: number): void {
    const axis = { forward: 0, right: 0, up: 0 };
    const look = { yaw: 0, pitch: 0 };
    let fast = false;
    for (const code of this.held) {
      const k = FLY_CODES[code];
      const l = FLY_LOOK_CODES[code];
      if (k) axis[k[0]] += k[1];
      else if (l) look[l[0]] += l[1];
      else fast = true;
    }
    if (dtS > 0 && (look.yaw || look.pitch)) this.turn((look.yaw * this.turnDegPerS * dtS) / this.degPerPx, (-look.pitch * this.turnDegPerS * dtS) / this.degPerPx);
    const f = this.dir;
    const y = this.yawDeg * RAD;
    const right: FlightVec3 = [Math.cos(y), 0, Math.sin(y)];
    const v: FlightVec3 = [
      f[0] * axis.forward + right[0] * axis.right,
      f[1] * axis.forward + axis.up,
      f[2] * axis.forward + right[2] * axis.right,
    ];
    const n = Math.hypot(...v);
    if (n === 0 || !(dtS > 0)) return;
    const m = (this.speedMps * (fast ? this.fastTimes : 1) * dtS) / n;
    this.eye = [this.eye[0] + v[0] * m, this.eye[1] + v[1] * m, this.eye[2] + v[2] * m];
  }

  /** The camera now: the eye, an aim point `aimM` ahead, the lens. */
  pose(): FlightPose {
    const d = this.dir;
    return { eye: [...this.eye], look: [this.eye[0] + d[0] * this.aimM, this.eye[1] + d[1] * this.aimM, this.eye[2] + d[2] * this.aimM], fovDeg: this.fovDeg };
  }
}

const clampPitch = (deg: number): number => Math.min(FLY_MAX_PITCH_DEG, Math.max(-FLY_MAX_PITCH_DEG, deg));

/** The frames a recording is put on: 30 a second. */
export const RECORD_FPS = 30;

/** A flight being recorded: the camera at each drawn frame, by the page's clock, from the first one added. */
export class FlightRecorder {
  private readonly raw: { t: number; pose: FlightPose }[] = [];
  private t0 = 0;

  readonly scene: FlightScene;
  readonly fps: number;

  constructor(scene: FlightScene, fps: number = RECORD_FPS) {
    this.scene = scene;
    this.fps = fps;
  }

  /** The camera at `clockS` seconds of the page's clock (any origin: the first one added is second 0). Times must not go back. */
  add(clockS: number, pose: FlightPose): void {
    if (this.raw.length === 0) this.t0 = clockS;
    const t = clockS - this.t0;
    const last = this.raw[this.raw.length - 1];
    if (last && t < last.t) throw new Error(`The recorder's clock went back: ${t} s after ${last.t} s.`);
    if (last && t === last.t) this.raw[this.raw.length - 1] = { t, pose };
    else this.raw.push({ t, pose });
  }

  /** Seconds recorded so far. */
  get seconds(): number {
    return this.raw[this.raw.length - 1]?.t ?? 0;
  }

  /** How many cameras were added (frames drawn while recording). */
  get samples(): number {
    return this.raw.length;
  }

  /** The recording as frames, one per `1/fps` from 0 to its last second: each the straight blend of the two cameras around it. */
  frames(): FlightFrames {
    if (this.raw.length === 0) throw new Error('Nothing was recorded.');
    const out: FlightFrame[] = [];
    const n = Math.floor(this.seconds * this.fps + 1e-9);
    let j = 0;
    for (let i = 0; i <= n; i++) {
      const t = i / this.fps;
      while (j + 1 < this.raw.length && this.raw[j + 1]!.t <= t) j++;
      const a = this.raw[j]!;
      const b = this.raw[j + 1];
      const u = b && b.t > a.t ? (t - a.t) / (b.t - a.t) : 0;
      const pose = b ? blend(a.pose, b.pose, Math.min(1, Math.max(0, u))) : a.pose;
      out.push({ t: round(t, 4), eye: pose.eye, look: pose.look, fovDeg: pose.fovDeg });
    }
    return FlightFramesSchema.parse({ version: 1, scene: this.scene, fps: this.fps, frames: out });
  }

  /** The recording as keys, simplified within `tol` (the default: `FLIGHT_TOLERANCE`). */
  keys(tol: FlightTolerance = FLIGHT_TOLERANCE): FlightKeys {
    return simplifyFlight(this.frames(), tol);
  }
}

const round = (v: number, places: number): number => Number(v.toFixed(places));
const mix = (a: FlightVec3, b: FlightVec3, u: number): FlightVec3 => [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u, a[2] + (b[2] - a[2]) * u];
const blend = (a: FlightPose, b: FlightPose, u: number): FlightPose => ({ eye: mix(a.eye, b.eye, u), look: mix(a.look, b.look, u), fovDeg: a.fovDeg + (b.fovDeg - a.fovDeg) * u });

/** Where "save to scene" sends a path: the editor's tool endpoint, and the scene and layer the viewer was opened for. */
export interface FlySaveTarget {
  /** The URL of the editor's `POST /api/tool`. */
  api: string;
  scene: string;
  layer: string;
}

/**
 * The save target of a viewer page, from its own address: a page the editor serves (`/viewers/<package>/`) and opened from a
 * scene (`?scene=<id>&layer=<id>`, as the editor's links are) saves into that layer; any other page (the published copy, a
 * viewer's own dev server, a link without the scene) has none, and its path is downloaded as JSON instead.
 */
export function flySaveTarget(href: string): FlySaveTarget | null {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  // the viewer's folder, or one page in it (index.html, or another page the package builds, such as the island's world.html)
  const at = /^\/viewers\/[a-z][a-z0-9-]*\/([a-z][a-z0-9-]*\.html)?$/.exec(url.pathname);
  const scene = url.searchParams.get('scene');
  const layer = url.searchParams.get('layer');
  if (!at || !scene || !layer) return null;
  return { api: new URL('/api/tool', url).href, scene, layer };
}

/** What a save came to: whether the layer now has the path, and what the editor said (its refusal, word for word). */
export interface FlySaved {
  ok: boolean;
  message: string;
}

type Post = (url: string, init: { method: 'POST'; headers: Record<string, string>; body: string }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

/**
 * Save keys as a layer's camera path through the editor's own tool, `studio_flight_keys_set`: its preview first, then the
 * apply with the preview's plan. The editor checks what it checks for any edit (times, the ground, the draft) and its
 * refusal is the answer. `post` is `fetch` on a page.
 */
export function saveFlightToScene(target: FlySaveTarget, keys: FlightKeys, post: Post): Promise<FlySaved> {
  return previewThenApply(target, 'studio_flight_keys_set', { scene: target.scene, layer: target.layer, keys: keys.keys }, post);
}

/**
 * Save keys in the film world's frame (km, the frame of island/flights/film.json and of the Blender scene) as the camera path of
 * the layer's own Blender viewer, through `studio_viewer_set`: the layer's viewer becomes the Blender scene `keys.scene` flying
 * them (the data artifact `view-<layer>`), and the engine's own path (`params.path`, metres) is not touched. The lens: the first
 * key must carry `fovDeg`; the keys' `shiftY` goes with them.
 */
export function saveViewToScene(target: FlySaveTarget, keys: FlightKeys, post: Post): Promise<FlySaved> {
  const args = {
    scene: target.scene,
    layer: target.layer,
    viewer: { kind: 'blender', scene: keys.scene },
    keys: keys.keys,
    ...(keys.shiftY !== undefined ? { shiftY: keys.shiftY } : {}),
  };
  return previewThenApply(target, 'studio_viewer_set', args, post);
}

/** A write tool through the editor: its preview first, then the apply with the preview's plan and draft version. */
async function previewThenApply(target: FlySaveTarget, tool: string, args: Record<string, unknown>, post: Post): Promise<FlySaved> {
  const call = async (a: Record<string, unknown>): Promise<Record<string, unknown>> => {
    const res = await post(target.api, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: tool, args: a }) });
    const body = (await res.json().catch(() => ({}))) as { result?: Record<string, unknown>; error?: string };
    if (!res.ok || !body.result) throw new Error(body.error ?? `The editor answered ${res.status}.`);
    return body.result;
  };
  try {
    const preview = await call(args);
    if (preview['success'] !== true) return { ok: false, message: String(preview['message'] ?? 'The editor refused the path.') };
    if (typeof preview['planHash'] !== 'string') return { ok: true, message: String(preview['message'] ?? 'The layer already flies this path.') };
    const applied = await call({ ...args, apply: true, planHash: preview['planHash'], expectedDraftVersion: preview['draftVersion'] });
    return { ok: applied['success'] === true, message: String(applied['message'] ?? '') };
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : String(err) };
  }
}

/** The file name a downloaded path gets: the engine and the recording's length. */
export const flightFileName = (keys: FlightKeys): string => `${keys.scene}-path-${(keys.keys[keys.keys.length - 1]?.at ?? 0).toFixed(1)}s.json`;
