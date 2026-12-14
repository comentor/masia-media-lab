/**
 * The World explorer: the film's world model (blender/assets.json `island-world`, 52.8 MB) flown at full scale, in the frame the
 * film and Blender use (km, +X east, +Y up, -Z north). The rules are in `../src/explore.ts`; the drawing in `world-stage.ts`.
 *
 * - **Where the model comes from.** Served by the editor (the page is under `/viewers/`): `/lab-assets/<package>/<sha12>-<name>`,
 *   which the editor answers from the assets cache (`pnpm assets:fetch` fills it), fetching the file into the cache first when it
 *   is not there (the page shows the editor's progress, then its own). Anywhere else (the published copy, the viewer's own dev
 *   server): straight from media.masia.to, which answers with CORS. No network: the page says so and offers to try again.
 * - **The film's flight.** Play flies `island/flights/film.json` (its 900 frames at 30 fps, its lens and shift); the scrubber and
 *   `?t=` hold any second of it.
 * - **Exploring.** Any flying key or a drag takes the camera from wherever it is: W A S D, E up, Q down, the arrows (or a drag,
 *   a look stick) to turn, Shift the afterburner, Space to brake. The pace is half the height above the ground a second; the eye
 *   never goes under 30 m above the ground or the water. H flies back to the film's start, N and Shift+N to the next and the last
 *   place, a click picks a point on the ground and Enter (or a double click) flies there.
 * - **Record.** R starts and stops; the frames become flight keys in km with the film's lens on the first key and its shift.
 *   Opened by the editor for a layer (`?scene=&layer=`), "Save to scene" gives that layer its own viewer: the Blender scene
 *   `island` flying these keys (`studio_viewer_set`); anywhere else the keys are downloaded as JSON, which
 *   `pnpm --filter @masia-media-lab/blender render -- --path <file>` renders.
 *
 * URL: t=S (the film's flight at S seconds), place=<id>, hud=0 and panel=0 (the picture alone), scene= and layer=.
 */
import { FlightRecorder, flySaveTarget, saveViewToScene, type FlightFrames, type FlightKeys, type FlightPose } from "@masia-media-lab/spec";
import ASSETS from "@masia-media-lab/blender/assets.json";
import FILM from "../flights/film.json";
import {
  AIM_KM,
  Drone,
  type DroneInput,
  type Ground,
  type HeightGrid,
  LOOK_STICK_PX,
  NO_INPUT,
  type Place,
  type V3,
  aimOf,
  compassWord,
  curvedSea,
  filmCameraAt,
  filmSeconds,
  groundAt,
  heightGridOf,
  landAt,
  lookDir,
  pickGround,
  poseLooking,
  withFilmLens,
  worldPlaces,
  yawPitchOf,
} from "../src/explore.ts";
import { WORLD_LOOK, WorldStage } from "./world-stage.ts";

const film = FILM as unknown as FlightFrames;
const LENS = { fovDeg: film.frames[0]!.fovDeg, shiftY: film.frames[0]!.shiftY ?? 0 };
const asset = ASSETS.find((a) => a.id === "island-world")!;
const assetKey = asset.url.slice("https://media.masia.to/lab/".length);
const MB = (n: number): string => (n / 1e6).toFixed(1);

const $ = <T extends HTMLElement>(sel: string): T => document.querySelector(sel) as T;
const params = new URLSearchParams(location.search);
const body = document.body.dataset;
if (params.get("hud") === "0") document.body.classList.add("no-hud");
if (params.get("panel") === "0") document.body.classList.add("no-panel");
const saveTo = flySaveTarget(location.href);
const underEditor = /^\/viewers\//.test(location.pathname);

const stage = new WorldStage($<HTMLCanvasElement>("#view"), $("#stage"));

const state = {
  mode: "film" as "film" | "explore",
  t: Math.min(filmSeconds(film), Math.max(0, Number(params.get("t")) || 0)),
  playing: false,
  ground: null as Ground | null,
  places: [] as Place[],
  place: -1,
  drone: null as Drone | null,
  picked: null as V3 | null,
  rec: null as FlightRecorder | null,
  keys: null as FlightKeys | null,
  said: "",
  bad: false,
  saving: false,
  last: 0,
  speedKms: 0,
  prevEye: null as V3 | null,
};

// ------------------------------------------------------------------------------------------------ loading the model

function status(text: string, kind: "" | "bad" = ""): void {
  const el = $("#status");
  el.textContent = text;
  el.className = `stage-note ${kind}`;
  el.hidden = text === "";
}

/** Read a response's body, saying how far it is. */
async function readAll(res: Response, say: (loaded: number) => void): Promise<ArrayBuffer> {
  if (!res.body) return res.arrayBuffer();
  const reader = res.body.getReader();
  const parts: Uint8Array[] = [];
  let loaded = 0;
  say(0);
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    loaded += value.byteLength;
    say(loaded);
  }
  const out = new Uint8Array(loaded);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.byteLength;
  }
  return out.buffer;
}

const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** The model's bytes: through the editor's asset cache when the editor serves the page, else from media.masia.to. */
async function download(): Promise<ArrayBuffer> {
  if (underEditor) {
    const url = new URL(`/lab-assets/${assetKey}`, location.href).href;
    for (;;) {
      const res = await fetch(url, { cache: "no-store" });
      if (res.status === 202) {
        const p = (await res.json()) as { loaded?: number; total?: number };
        body.source = "editor";
        status(`The editor is fetching the world model into its asset cache: ${MB(p.loaded ?? 0)} of ${MB(p.total ?? asset.bytes)} MB`);
        body.progress = `${p.loaded ?? 0}/${p.total ?? asset.bytes}`;
        await wait(400);
        continue;
      }
      if (res.status === 502) {
        const p = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Offline(`The editor could not fetch the world model (${MB(asset.bytes)} MB) into its cache: ${p.error ?? "no reason given"}. When you are online, press Try again or run pnpm assets:fetch.`);
      }
      if (res.ok) {
        body.source = "editor";
        const total = Number(res.headers.get("content-length")) || asset.bytes;
        return readAll(res, (n) => {
          status(`Reading the world model from the editor's asset cache: ${MB(n)} of ${MB(total)} MB`);
          body.progress = `${n}/${total}`;
        });
      }
      // an editor without the asset route: the public copy, as anywhere else
      break;
    }
  }
  body.source = "public";
  let res: Response;
  try {
    res = await fetch(asset.url);
  } catch (err) {
    throw new Offline(`Offline: the world model (${MB(asset.bytes)} MB) could not be downloaded from media.masia.to (${err instanceof Error ? err.message : String(err)}). Connect to the internet and press Try again.`);
  }
  if (!res.ok) throw new Error(`media.masia.to answered ${res.status} for the world model.`);
  const total = Number(res.headers.get("content-length")) || asset.bytes;
  return readAll(res, (n) => {
    status(`Downloading the world model from media.masia.to: ${MB(n)} of ${MB(total)} MB`);
    body.progress = `${n}/${total}`;
  });
}

class Offline extends Error {}

async function start(): Promise<void> {
  body.state = "loading";
  $("#retry").hidden = true;
  showFilm();
  try {
    const bytes = await download();
    status("Reading the model…");
    await wait(0);
    const meshes = await stage.load(bytes);
    status("Measuring the ground…");
    await wait(0);
    const grid = (name: string): HeightGrid | null => {
      const p = meshes.positions.get(name);
      return p ? heightGridOf(p) : null;
    };
    const near = grid("terrain_n");
    const land = [near, grid("terrain_t1"), grid("terrain_t2")].filter((g): g is HeightGrid => g !== null);
    const lakes = grid("lakes");
    const water = [grid("sea"), lakes].filter((g): g is HeightGrid => g !== null);
    state.ground = { land, water };
    state.places = worldPlaces(film, state.ground, near, lakes);
    $("#model-facts").textContent = `${meshes.vertices.toLocaleString("en")} vertices, ${Math.round(meshes.triangles).toLocaleString("en")} triangles in ${meshes.positions.size} meshes (${[...meshes.positions.keys()].join(", ")}).`;
    placeButtons();
    map.hidden = false;
    drawMapBase();
    status("");
    body.state = "ready";
    const asked = state.places.findIndex((p) => p.id === params.get("place"));
    if (asked >= 0) goPlace(asked, false);
    else showFilm();
  } catch (err) {
    const offline = err instanceof Offline;
    status(err instanceof Error ? err.message : String(err), "bad");
    body.state = offline ? "offline" : "error";
    $("#retry").hidden = false;
  }
  sync();
}

// ------------------------------------------------------------------------------------------------ the camera

const groundFn = (x: number, z: number): number => (state.ground ? groundAt(state.ground, x, z) : curvedSea(x, z));

/** Put the stage's camera where the mode says, and keep the readouts with it. */
function show(eye: V3, look: V3): void {
  stage.setCamera(eye, look, LENS.fovDeg, LENS.shiftY);
  if (state.rec) state.rec.add(performance.now() / 1000, { eye: [...eye], look: [...look], fovDeg: LENS.fovDeg });
  if (state.picked) stage.mark(state.picked);
  const g = groundFn(eye[0], eye[2]);
  const { yawDeg, pitchDeg } = yawPitchOf([look[0] - eye[0], look[1] - eye[1], look[2] - eye[2]]);
  const sea = curvedSea(eye[0], eye[2]);
  $("#hud-alt").textContent = `${(eye[1] - sea).toFixed(2)} km above the sea`;
  $("#hud-agl").textContent = `${(eye[1] - g).toFixed(2)} km above the ${state.ground && (landAt(state.ground, eye[0], eye[2]) ?? -Infinity) >= g ? "ground" : "water"}`;
  $("#hud-speed").textContent = `${Math.round(state.speedKms * 3600).toLocaleString("en")} km/h`;
  $("#hud-heading").textContent = `heading ${Math.round(yawDeg) % 360}° ${compassWord(yawDeg)} · pitch ${pitchDeg.toFixed(0)}°`;
  $("#hud-where").textContent = `x ${eye[0].toFixed(2)} km east · z ${eye[2].toFixed(2)} km (north is -z)`;
  body.eye = eye.map((v) => v.toFixed(4)).join(",");
  body.look = look.map((v) => v.toFixed(4)).join(",");
  body.clearance = (eye[1] - g).toFixed(4);
  body.speed = state.speedKms.toFixed(4);
  body.heading = yawDeg.toFixed(2);
  drawMap(eye, yawDeg);
}

function showFilm(): void {
  const c = filmCameraAt(film, state.t);
  state.mode = "film";
  body.mode = "film";
  body.t = state.t.toFixed(4);
  body.frame = String(c.frame);
  $<HTMLInputElement>("#film-scrub").value = String(state.t);
  $("#film-clock").textContent = `${state.t.toFixed(2)} / ${filmSeconds(film).toFixed(2)} s · frame ${c.frame} of ${film.frames.length}`;
  show(c.eye, c.look);
}

/** Take the camera by hand from where it is now. */
function explore(): Drone {
  if (state.mode !== "explore" || !state.drone) {
    state.playing = false;
    const p = stage.camera.position;
    const dir = stage.camera.getWorldDirection(stage.camera.position.clone());
    state.drone = new Drone({ eye: [p.x, p.y, p.z], ...yawPitchOf([dir.x, dir.y, dir.z]) }, groundFn);
    state.mode = "explore";
    body.mode = "explore";
    delete body.frame;
    sync();
  }
  return state.drone;
}

function goPlace(i: number, fly = true): void {
  const n = state.places.length;
  if (!n) return;
  state.place = ((i % n) + n) % n;
  const p = state.places[state.place]!;
  body.place = p.id;
  const d = explore();
  if (fly) d.jumpTo(p.pose);
  else {
    d.place(p.pose);
    show(d.pose.eye, aimOf(d.pose, AIM_KM));
  }
  sync();
}

function home(): void {
  const f = film.frames[0]!;
  explore().jumpTo(poseLooking(f.eye, f.look));
  state.place = state.places.findIndex((p) => p.id === "film-start");
  body.place = "film-start";
  sync();
}

/** Fly to the picked point: from the side the camera looks from, a little above it. */
function flyToPicked(): void {
  const p = state.picked;
  if (!p) return;
  const d = explore();
  const dir = lookDir(d.pose.yawDeg, 0);
  const dist = Math.hypot(p[0] - d.pose.eye[0], p[1] - d.pose.eye[1], p[2] - d.pose.eye[2]);
  const back = Math.min(15, Math.max(1, 0.3 * dist));
  const eye: V3 = [p[0] - dir[0] * back, p[1] + back * Math.tan((20 * Math.PI) / 180), p[2] - dir[2] * back];
  d.jumpTo(poseLooking(eye, p));
}

// ------------------------------------------------------------------------------------------------ the hands

const held = new Set<string>();
const stick = { id: -1, x0: 0, y0: 0, x: 0, y: 0, moved: false, t0: 0 };
const axis = (plus: string, minus: string): number => (held.has(plus) ? 1 : 0) - (held.has(minus) ? 1 : 0);

function input(): DroneInput {
  const s = stick.id >= 0 && stick.moved ? stick : null;
  const clamp = (v: number): number => Math.max(-1, Math.min(1, v));
  return {
    forward: axis("KeyW", "KeyS"),
    right: axis("KeyD", "KeyA"),
    up: axis("KeyE", "KeyQ"),
    yaw: clamp(axis("ArrowRight", "ArrowLeft") + (s ? (s.x - s.x0) / LOOK_STICK_PX : 0)),
    pitch: clamp(axis("ArrowUp", "ArrowDown") - (s ? (s.y - s.y0) / LOOK_STICK_PX : 0)),
    boost: held.has("ShiftLeft") || held.has("ShiftRight"),
    brake: held.has("Space"),
  };
}

const FLY_CODES = new Set(["KeyW", "KeyA", "KeyS", "KeyD", "KeyE", "KeyQ", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "ShiftLeft", "ShiftRight", "Space"]);
const MOVE_CODES = new Set(["KeyW", "KeyA", "KeyS", "KeyD", "KeyE", "KeyQ", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"]);

window.addEventListener("keydown", (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey || (e.target instanceof HTMLElement && e.target.matches("input[type=text], textarea"))) return;
  if (body.state !== "ready") return;
  if (FLY_CODES.has(e.code)) {
    held.add(e.code);
    if (MOVE_CODES.has(e.code)) explore();
    e.preventDefault();
    return;
  }
  if (e.repeat) return;
  if (e.code === "KeyH") home();
  else if (e.code === "KeyN") goPlace(state.place + (e.shiftKey ? -1 : 1));
  else if (e.code === "KeyP") play(!state.playing);
  else if (e.code === "KeyR") record(!state.rec);
  else if (e.code === "Enter") flyToPicked();
  else return;
  e.preventDefault();
});
window.addEventListener("keyup", (e) => held.delete(e.code));
window.addEventListener("blur", () => held.clear());

const canvas = $<HTMLCanvasElement>("#view");
canvas.addEventListener("pointerdown", (e) => {
  if (body.state !== "ready" || (e.pointerType === "mouse" && e.button !== 0)) return;
  Object.assign(stick, { id: e.pointerId, x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY, moved: false, t0: performance.now() });
  canvas.setPointerCapture(e.pointerId);
  e.preventDefault();
});
canvas.addEventListener("pointermove", (e) => {
  if (e.pointerId !== stick.id) return;
  stick.x = e.clientX;
  stick.y = e.clientY;
  if (!stick.moved && Math.hypot(stick.x - stick.x0, stick.y - stick.y0) > 6) {
    stick.moved = true;
    explore();
  }
});
const endStick = (e: PointerEvent): void => {
  if (e.pointerId !== stick.id) return;
  const tap = !stick.moved && performance.now() - stick.t0 < 400;
  stick.id = -1;
  if (tap && state.ground) {
    const r = canvas.getBoundingClientRect();
    const dir = stage.rayAt(e.clientX - r.left, e.clientY - r.top);
    const p = stage.camera.position;
    state.picked = pickGround(state.ground, [p.x, p.y, p.z], dir);
    stage.mark(state.picked);
    body.picked = state.picked ? state.picked.map((v) => v.toFixed(3)).join(",") : "";
    sync();
  }
};
canvas.addEventListener("pointerup", endStick);
canvas.addEventListener("pointercancel", endStick);
canvas.addEventListener("dblclick", () => flyToPicked());

// ------------------------------------------------------------------------------------------------ the clock

function frame(now: number): void {
  requestAnimationFrame(frame);
  const dt = Math.min(0.1, Math.max(0, (now - state.last) / 1000));
  state.last = now;
  if (body.state !== "ready") return;
  if (state.mode === "film") {
    if (!state.playing) return;
    state.t = Math.min(filmSeconds(film), state.t + dt);
    const a = filmCameraAt(film, Math.max(0, state.t - 1 / film.fps));
    const b = filmCameraAt(film, state.t);
    state.speedKms = Math.hypot(b.eye[0] - a.eye[0], b.eye[1] - a.eye[1], b.eye[2] - a.eye[2]) * film.fps;
    if (state.t >= filmSeconds(film)) {
      state.playing = false;
      sync();
    }
    showFilm();
    return;
  }
  const d = state.drone;
  if (!d) return;
  const before = [...d.pose.eye];
  const was = d.jumping;
  const i = input();
  const busy = d.jumping || d.speed > 1e-5 || i !== NO_INPUT && Object.values(i).some((v) => v !== 0 && v !== false);
  if (!busy && !state.rec) return;
  d.step(dt, i);
  state.speedKms = dt > 0 ? Math.hypot(d.pose.eye[0] - before[0]!, d.pose.eye[1] - before[1]!, d.pose.eye[2] - before[2]!) / dt : 0;
  body.jumping = d.jumping ? "1" : "0";
  show(d.pose.eye, aimOf(d.pose, AIM_KM));
  if (was && !d.jumping) sync();
}

function play(on: boolean): void {
  if (body.state !== "ready") return;
  if (on && state.t >= filmSeconds(film)) state.t = 0;
  state.playing = on;
  if (on) {
    state.drone = null;
    state.mode = "film";
  }
  showFilm();
  sync();
}

// ------------------------------------------------------------------------------------------------ record and save

function record(on: boolean): void {
  if (body.state !== "ready") return;
  if (on) {
    if (state.rec) return;
    state.rec = new FlightRecorder("island");
    state.keys = null;
    state.said = "";
    delete body.keys;
    delete body.saved;
    const p = stage.camera.position;
    const dir = stage.camera.getWorldDirection(p.clone());
    const pose: FlightPose = { eye: [p.x, p.y, p.z], look: [p.x + dir.x * AIM_KM, p.y + dir.y * AIM_KM, p.z + dir.z * AIM_KM], fovDeg: LENS.fovDeg };
    state.rec.add(performance.now() / 1000, pose);
  } else if (state.rec) {
    const rec = state.rec;
    state.rec = null;
    if (rec.frames().frames.length < 2) {
      state.said = "Too short to keep: record for longer than a frame.";
      state.bad = true;
    } else {
      state.keys = withFilmLens(rec.keys(), LENS.fovDeg, LENS.shiftY);
      state.said = `${state.keys.keys.length} keys from ${rec.frames().frames.length} frames (${rec.seconds.toFixed(2)} s), km in the film world's frame, the film's lens on the first key.`;
      state.bad = false;
      body.keys = String(state.keys.keys.length);
    }
  }
  sync();
}

async function save(): Promise<void> {
  const keys = state.keys;
  if (!keys || state.saving) return;
  if (!saveTo) {
    const a = document.createElement("a");
    const json = `${JSON.stringify(keys, null, 2)}\n`;
    a.href = URL.createObjectURL(new Blob([json], { type: "application/json" }));
    a.download = `island-world-path-${(keys.keys.at(-1)?.at ?? 0).toFixed(1)}s.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    body.download = json;
    state.said = `Downloaded ${a.download}: flight keys in km. Render them in Blender with pnpm --filter @masia-media-lab/blender render -- --path ${a.download} --out out/`;
    state.bad = false;
    sync();
    return;
  }
  state.saving = true;
  state.said = `Saving to scene ${saveTo.scene}…`;
  sync();
  const r = await saveViewToScene(saveTo, keys, (url, init) => fetch(url, init));
  state.saving = false;
  state.said = r.ok ? `Saved: layer ${saveTo.layer} of scene ${saveTo.scene} now has the Blender view of the island flying these keys. ${r.message}` : `Not saved: ${r.message}`;
  state.bad = !r.ok;
  body.saved = r.ok ? "1" : "0";
  sync();
}

// ------------------------------------------------------------------------------------------------ the map

const map = $<HTMLCanvasElement>("#map");
const mapCtx = map.getContext("2d")!;
let mapBase: ImageBitmap | HTMLCanvasElement | null = null;
/** The map's window: the film's flight and every place, with a margin, north up. */
let mapBox = { x0: -1, x1: 1, z0: -1, z1: 1 };

function drawMapBase(): void {
  const g = state.ground;
  if (!g) return;
  const pts: V3[] = [film.frames[0]!.eye, film.frames.at(-1)!.eye, ...state.places.map((p) => p.at)];
  let x0 = Math.min(...pts.map((p) => p[0]));
  let x1 = Math.max(...pts.map((p) => p[0]));
  let z0 = Math.min(...pts.map((p) => p[2]));
  let z1 = Math.max(...pts.map((p) => p[2]));
  const pad = 0.12 * Math.max(x1 - x0, z1 - z0, 10);
  [x0, x1, z0, z1] = [x0 - pad, x1 + pad, z0 - pad, z1 + pad];
  // the window keeps the canvas's shape: widen the short side
  const want = map.width / map.height;
  if ((x1 - x0) / (z1 - z0) < want) {
    const c = (x0 + x1) / 2;
    const h = ((z1 - z0) * want) / 2;
    [x0, x1] = [c - h, c + h];
  } else {
    const c = (z0 + z1) / 2;
    const h = (x1 - x0) / want / 2;
    [z0, z1] = [c - h, c + h];
  }
  mapBox = { x0, x1, z0, z1 };
  const w = map.width;
  const h = map.height;
  const off = document.createElement("canvas");
  off.width = w;
  off.height = h;
  const ctx = off.getContext("2d")!;
  const img = ctx.createImageData(w, h);
  const kx = (x1 - x0) / w;
  const kz = (z1 - z0) / h;
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      const x = x0 + (i + 0.5) * kx;
      const z = z0 + (j + 0.5) * kz;
      const y = groundAt(g, x, z);
      const land = landAt(g, x, z);
      const k = 4 * (j * w + i);
      if (land === null || land < y) {
        img.data.set([18, 34, 58, 255], k);
        continue;
      }
      // height in grey-green, lit from the north-west by the slope
      const sx = groundAt(g, x + kx, z) - groundAt(g, x - kx, z);
      const sz = groundAt(g, x, z + kz) - groundAt(g, x, z - kz);
      const shade = Math.max(0.45, Math.min(1.35, 1 + (0.7 * (-sx - sz)) / (2 * kx)));
      const u = Math.max(0, Math.min(1, y / 4));
      const r = (70 + 120 * u) * shade;
      const gg = (96 + 90 * u) * shade;
      const b = (66 + 120 * u) * shade;
      img.data.set([Math.min(255, r), Math.min(255, gg), Math.min(255, b), 255], k);
    }
  }
  ctx.putImageData(img, 0, 0);
  // the film's flight, and the places
  ctx.strokeStyle = "#ffd36bcc";
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  film.frames.forEach((f, n) => {
    const [px, py] = toMap(f.eye);
    if (n === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  });
  ctx.stroke();
  ctx.font = "10px system-ui, sans-serif";
  for (const p of state.places) {
    const [px, py] = toMap(p.at);
    ctx.fillStyle = "#fff";
    ctx.beginPath();
    ctx.arc(px, py, 2.5, 0, 2 * Math.PI);
    ctx.fill();
    ctx.fillStyle = "#e8eefc";
    ctx.fillText(p.title, Math.min(w - 60, px + 4), Math.max(10, py - 3));
  }
  mapBase = off;
}

function toMap(p: readonly number[]): [number, number] {
  return [((p[0]! - mapBox.x0) / (mapBox.x1 - mapBox.x0)) * map.width, ((p[2]! - mapBox.z0) / (mapBox.z1 - mapBox.z0)) * map.height];
}

function drawMap(eye: V3, yawDeg: number): void {
  if (!mapBase) return;
  const w = map.width;
  const h = map.height;
  mapCtx.clearRect(0, 0, w, h);
  mapCtx.drawImage(mapBase, 0, 0);
  // the camera: inside the window, or held at its edge when it is outside
  let [px, py] = toMap(eye);
  const outside = px < 0 || py < 0 || px > w || py > h;
  px = Math.min(w - 4, Math.max(4, px));
  py = Math.min(h - 4, Math.max(4, py));
  mapCtx.save();
  mapCtx.translate(px, py);
  mapCtx.rotate((yawDeg * Math.PI) / 180);
  mapCtx.fillStyle = outside ? "#ff9b7a" : "#7aa2ff";
  mapCtx.strokeStyle = "#000";
  mapCtx.beginPath();
  mapCtx.moveTo(0, -9);
  mapCtx.lineTo(6, 7);
  mapCtx.lineTo(0, 3);
  mapCtx.lineTo(-6, 7);
  mapCtx.closePath();
  mapCtx.fill();
  mapCtx.stroke();
  mapCtx.restore();
  // the compass: north is up on the map
  mapCtx.fillStyle = "#e8eefc";
  mapCtx.font = "bold 11px system-ui, sans-serif";
  mapCtx.fillText("N", w - 14, 14);
  mapCtx.beginPath();
  mapCtx.moveTo(w - 10, 18);
  mapCtx.lineTo(w - 13, 26);
  mapCtx.lineTo(w - 7, 26);
  mapCtx.closePath();
  mapCtx.fill();
  const km = (mapBox.x1 - mapBox.x0) / w;
  const bar = 10 / km;
  mapCtx.fillRect(6, h - 8, bar, 2);
  mapCtx.font = "10px system-ui, sans-serif";
  mapCtx.fillText("10 km", 6, h - 11);
}

// ------------------------------------------------------------------------------------------------ the panel

function placeButtons(): void {
  const host = $("#places");
  host.textContent = "";
  state.places.forEach((p, i) => {
    const b = document.createElement("button");
    b.type = "button";
    b.dataset.place = p.id;
    b.title = p.note;
    b.innerHTML = `${p.title}<small>${p.at[1].toFixed(2)} km</small>`;
    b.onclick = () => goPlace(i);
    host.append(b);
  });
}

function sync(): void {
  const ready = body.state === "ready";
  const play = $<HTMLButtonElement>("#film-play");
  play.textContent = state.playing ? "Pause" : state.mode === "film" && state.t >= filmSeconds(film) ? "Replay" : "Play flight";
  play.disabled = !ready;
  $<HTMLInputElement>("#film-scrub").disabled = !ready;
  for (const b of document.querySelectorAll<HTMLButtonElement>("[data-place]")) b.setAttribute("aria-pressed", String(b.dataset.place === body.place && state.mode === "explore"));
  const rec = $<HTMLButtonElement>("#record");
  rec.textContent = state.rec ? "Stop" : "Record";
  rec.setAttribute("aria-pressed", String(!!state.rec));
  rec.disabled = !ready;
  const save = $<HTMLButtonElement>("#save");
  save.textContent = saveTo ? "Save to scene" : "Download JSON";
  save.title = saveTo
    ? `Give layer ${saveTo.layer} of scene ${saveTo.scene} its own viewer: the Blender island flying these keys (km)`
    : "The page was not opened from the editor for a layer: the keys are downloaded as a JSON file";
  save.disabled = !state.keys || !!state.rec || state.saving;
  const said = $("#said");
  said.textContent = state.said;
  said.className = `note${state.bad ? " bad" : ""}`;
  $("#hud-mode").textContent =
    state.mode === "film" ? (state.playing ? "the film's flight · playing" : "the film's flight") : `exploring${state.drone?.jumping ? " · flying to a place" : ""}`;
  $("#hud-rec").hidden = !state.rec;
  $("#picked").textContent = state.picked ? `Picked ${state.picked.map((v) => v.toFixed(2)).join(", ")} km: Enter or a double click flies there.` : "";
}

$<HTMLButtonElement>("#film-play").onclick = () => play(!state.playing);
const scrub = $<HTMLInputElement>("#film-scrub");
scrub.max = String(filmSeconds(film));
scrub.oninput = () => {
  state.playing = false;
  state.drone = null;
  state.t = Number(scrub.value);
  showFilm();
  sync();
};
$<HTMLButtonElement>("#home").onclick = () => home();
$<HTMLButtonElement>("#record").onclick = () => record(!state.rec);
$<HTMLButtonElement>("#save").onclick = () => void save();
$<HTMLButtonElement>("#retry").onclick = () => void start();
$("#look-facts").textContent =
  `Moon ${WORLD_LOOK.moon.el_deg}° up at azimuth ${WORLD_LOOK.moon.az_deg}°, energy ${WORLD_LOOK.moon.energy}; the dome's sky at ${WORLD_LOOK.skyStrength}, seen at ${WORLD_LOOK.cameraSkyStrength}; ` +
  `air ${WORLD_LOOK.airBeta}/km over a ${WORLD_LOOK.airH} km scale height; land albedo x${WORLD_LOOK.albedoScale}; exposure +${WORLD_LOOK.exposure}.`;
$("#asset-facts").textContent = `${asset.id}, ${asset.bytes.toLocaleString("en")} bytes, sha256 ${asset.sha256.slice(0, 12)}…`;

// test hooks: where a world point lands on the picture, and the camera's lens, as the stage holds them
Object.assign(window, {
  __world: {
    project: (p: number[]) => stage.project(p),
    lens: () => ({ fov: stage.camera.fov, near: stage.camera.near, far: stage.camera.far, view: stage.camera.view ? { offsetY: stage.camera.view.offsetY, fullHeight: stage.camera.view.fullHeight } : null }),
    places: () => state.places.map((p) => ({ id: p.id, at: p.at, pose: p.pose })),
  },
});

sync();
requestAnimationFrame((now) => {
  state.last = now;
  frame(now);
});
void start();
