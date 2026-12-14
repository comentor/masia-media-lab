/**
 * The island viewer's page: builds the demo's world in a web worker, draws it, and shows the seam meter's numbers for the
 * weld state on screen. The film island is a second subject, downloaded only when chosen.
 *
 * Camera: three orbit views; the Flight, a scripted route over the miniature (`../src/flight.ts`, the route the control pack
 * renders) with play, a scrubber and its six named beats; and Fly, the camera flown by hand (`@masia-media-lab/spec`, fly.ts):
 * W A S D, E up, Q down, Shift faster, the arrows or a drag to turn. Record, fly, Stop: the frames become camera keys; "Save to scene" hands
 * them to the editor's `studio_flight_keys_set` when the editor opened the page for a scene's island layer (`?scene=&layer=`),
 * and anywhere else they are downloaded as JSON. The film island is not flown.
 *
 * Ground: the tint, the seam heat, or the forest field (`../src/field.ts`): the ground coloured by forest mode, with a slider that
 * moves the field so the mode borders slide, and the naive alternative (hard latitude bands) beside it.
 *
 * URL parameters (all optional): subject=mini|film, weld=paste|crossfade|weld, heat=1, forest=field|bands, cold=KM (the forest
 * field's offset along the northing), view=overview|top|seam|flight|fly, t=S (the flight's time in seconds), seed=N, fps=1 (draw
 * every frame and show the frame rate), scene=ID and layer=ID (where "save to scene" saves). The page keeps the URL in step, so
 * a state can be linked to.
 */
import { FlightRecorder, FlyRig, flightFileName, flySaveTarget, saveFlightToScene, type FlightKeys, type FlightVec3 } from "@masia-media-lab/spec";
import * as THREE from "three";
import { FOREST_RGB } from "../src/classes.ts";
import { SEAM_HEAT_MAX, SEAM_HEAT_STOPS } from "../src/colour.ts";
import { FILM_COLD_FIELD as F, FOREST_MODES, FOREST_THRESHOLDS, type ForestView } from "../src/field.ts";
import { FOV_DEG, type FlightGround, type IslandFlight, MIN_CLEARANCE_M, islandFlight } from "../src/flight.ts";
import { poseCamera } from "../src/path.ts";
import { seamCells } from "../src/table.ts";
import { DEFAULT_WORLD, type VariantName } from "../src/world.ts";
import { type ViewResult, computeView } from "./compute.ts";
import { VARIANTS, WELD_STATES } from "./payload.ts";
import { Stage, type Subject, type ViewName } from "./scene.ts";

/** The film island: a lite model baked by the production pipeline (not by this repository), served with CORS. */
export const FILM_ISLAND_URL = "https://media.masia.to/review/2026-11-01-island-k12-v2/island-pkg1-lite.glb";

const SCRIPT_SRC = (document.currentScript as HTMLScriptElement | null)?.src ?? location.href;
const VIEWS: readonly ViewName[] = ["overview", "top", "seam"];
/** The orbit views, the scripted flight or the free flight (either holds the camera until another view is chosen). */
type CameraView = ViewName | "flight" | "fly";
const CAMERA_VIEWS: readonly CameraView[] = [...VIEWS, "flight", "fly"];
const flown = (v: CameraView): boolean => v === "flight" || v === "fly";
const BEAT_TITLE: Record<string, string> = {
  approach: "Approach",
  shore: "Shore",
  forest: "Forest",
  seam: "Seam",
  summit: "Summit",
  pullout: "Pull-out",
};
/** How far the cold offset slider reaches either way, km: with the film's placement the island's northing spans about 23 km, so this slides the borders across most of it. */
const COLD_RANGE_KM = 6;
/** The slider's step, km: an offset from a link is rounded to it, so the number shown is the number applied (and never "-0.0"). */
const COLD_STEP_KM = 0.1;
const coldOf = (km: number): number => Number((Math.round(Math.min(COLD_RANGE_KM, Math.max(-COLD_RANGE_KM, km)) / COLD_STEP_KM) * COLD_STEP_KM).toFixed(1)) + 0;
/** The offset as the page shows it: one decimal, a plus sign only for a positive one. */
const coldText = (km: number): string => `${km > 0 ? "+" : ""}${km.toFixed(1)}`;
type ForestRule = "field" | "bands";
const FOREST_RULES: readonly ForestRule[] = ["field", "bands"];
const VARIANT_TITLE: Record<VariantName, string> = {
  paste: "before weld (hard paste)",
  crossfade: "crossfade (feather only)",
  weld: "after weld (feather + band matching)",
};

const $ = <T extends HTMLElement>(sel: string) => document.querySelector(sel) as T;
const params = new URLSearchParams(location.search);
const pick = <T extends string>(v: string | null, allowed: readonly T[], fallback: T): T => (allowed.includes(v as T) ? (v as T) : fallback);

const weldParam = params.get("weld");
const state = {
  subject: pick<Subject>(params.get("subject"), ["mini", "film"], "mini"),
  variant: weldParam === "before" ? WELD_STATES.before : weldParam === "after" ? WELD_STATES.after : pick(weldParam, VARIANTS, WELD_STATES.before),
  /** the forest view: how the forest is read, or null when the ground shows its tint (the forest wins over the heat if the link asks for both) */
  forest: pick<ForestRule | "">(params.get("forest"), ["", ...FOREST_RULES], "") || null,
  /** the forest field's offset along the northing, km */
  cold: coldOf(Number(params.get("cold")) || 0),
  heat: params.get("heat") === "1" && !FOREST_RULES.includes(params.get("forest") as ForestRule),
  view: pick<CameraView>(params.get("view"), CAMERA_VIEWS, "overview"),
  /** the orbit view to go back to when the flight is left */
  lastView: "overview" as ViewName,
  seed: Number.isInteger(Number(params.get("seed"))) && params.get("seed") !== null ? Math.max(0, Number(params.get("seed"))) : DEFAULT_WORLD.seed,
  fps: params.get("fps") === "1",
  data: null as ViewResult | null,
  film: "idle" as "idle" | "loading" | "ready" | "error",
  filmProgress: "",
  filmError: "",
};

// the flights are of the miniature: a link to the film island with a flight asked for opens the film island over its orbit view
if (state.subject === "film" && flown(state.view)) state.view = "overview";
/** Where "save to scene" goes, read off the page's own address before the page rewrites it: null for a download. */
const saveTo = flySaveTarget(location.href);
// the World explorer, told the same scene and layer, so its "Save to scene" goes where this page's would
{
  const q = new URLSearchParams([...params].filter(([k]) => k === "scene" || k === "layer"));
  if ([...q].length) $<HTMLAnchorElement>("#world-link").search = q.toString();
}

const forestView = (): ForestView | null => (state.forest ? { coldKm: state.cold, bands: state.forest === "bands" } : null);

const stage = new Stage($<HTMLCanvasElement>("#view"), $("#stage"));
stage.continuous = state.fps;

// ------------------------------------------------------------------ the world, off the page

function buildInWorker(seed: number): Promise<ViewResult> {
  return new Promise((resolve, reject) => {
    const onPage = () => {
      note("Building on the page (no web worker here): it pauses for a few seconds.");
      setTimeout(() => computeView(seed).then(resolve, reject), 50);
    };
    let worker: Worker;
    try {
      worker = new Worker(new URL("worker.js", SCRIPT_SRC));
    } catch {
      onPage();
      return;
    }
    worker.onmessage = (e: MessageEvent<{ ok: true; result: ViewResult } | { ok: false; error: string }>) => {
      worker.terminate();
      if (e.data.ok) resolve(e.data.result);
      else reject(new Error(e.data.error));
    };
    worker.onerror = (e) => {
      e.preventDefault();
      worker.terminate();
      onPage();
    };
    worker.postMessage({ seed });
  });
}

function note(text: string, kind: "" | "bad" = ""): void {
  const el = $("#stage-note");
  el.textContent = text;
  el.className = `stage-note ${kind}`;
  el.hidden = text === "";
}

async function start(): Promise<void> {
  const t0 = performance.now();
  const tick = () => note(`Building the world: ${DEFAULT_WORLD.w} x ${DEFAULT_WORLD.h} cells, seed ${state.seed} (${((performance.now() - t0) / 1000).toFixed(0)} s)`);
  tick();
  const timer = setInterval(tick, 500);
  try {
    state.data = await buildInWorker(state.seed);
    stage.setVariant(state.variant);
    stage.setLook(state.heat, forestView());
    stage.setMiniature(state.data);
    note("");
    if (state.subject === "mini") {
      stage.view(flown(state.view) ? "overview" : (state.view as ViewName), false);
      // a flight that cannot be planned over this world leaves the orbit view and says why (a note, below), not "could not be built"
      if (state.view === "flight") enterFlight();
      else if (state.view === "fly") enterFly();
    }
    document.body.dataset.state = "ready";
  } catch (err) {
    note(`The world could not be built: ${err instanceof Error ? err.message : String(err)}`, "bad");
    document.body.dataset.state = "error";
  } finally {
    clearInterval(timer);
  }
  sync();
  if (state.subject === "film") void chooseSubject("film");
}

// ------------------------------------------------------------------ the flight

/** The flight over the shown weld variant's ground: the route is read off the ground, so each variant has its own. */
const flights = new Map<VariantName, IslandFlight>();
/** Why the flight could not be planned over a variant's ground (an unlucky seed can leave the seam's centre line without land): the orbit views still work. */
const flightWhy = new Map<VariantName, string>();
/** The longest stretch of the flight one animation frame may play, seconds. */
const MAX_STEP_S = 0.25;
const flight = { t: Math.max(0, Number(params.get("t")) || 0), playing: false, last: 0 };

/** The ground of a weld variant as the flights read it, metres. */
function groundFor(variant: VariantName): FlightGround | null {
  const d = state.data;
  return d ? { w: d.w, h: d.h, cellM: d.cellM, height: d.heights[variant], mask: d.mask, centre: d.centre } : null;
}

function flightFor(variant: VariantName): IslandFlight | null {
  const ground = groundFor(variant);
  if (!ground) return null;
  let f = flights.get(variant);
  if (!f) {
    if (flightWhy.has(variant)) return null;
    try {
      f = islandFlight(ground);
    } catch (err) {
      flightWhy.set(variant, err instanceof Error ? err.message : String(err));
      return null;
    }
    if (flights.size === 0) markBeats(f);
    flights.set(variant, f);
  }
  return f;
}

/** One button per beat under the scrubber (the beats' times do not depend on the ground, so the first flight's serve for all). */
function markBeats(f: IslandFlight): void {
  const host = $("#flight-beats");
  for (const b of f.beats) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.dataset.beat = b.id;
    btn.innerHTML = `${BEAT_TITLE[b.id]}<small>${b.at.toFixed(1)} s</small>`;
    btn.onclick = () => {
      flight.playing = false;
      flight.t = b.at;
      showFlight();
      sync();
    };
    host.append(btn);
  }
}

/** Put the camera where the flight is at `flight.t`, and the clock, the scrubber and the test hooks with it. */
function showFlight(): void {
  const f = flightFor(state.variant);
  if (!f || state.view !== "flight") return;
  flight.t = Math.min(f.spec.seconds, Math.max(0, flight.t));
  const cam = f.cameraAt(flight.t);
  stage.fly(cam);
  const frame = Math.min(f.frames - 1, Math.round(flight.t * f.spec.fps));
  const beat = f.beats.find((b) => flight.t >= b.start && flight.t <= b.end);
  $<HTMLInputElement>("#flight-scrub").value = String(flight.t);
  $("#flight-clock").textContent = `${flight.t.toFixed(1)} / ${f.spec.seconds} s · frame ${frame} of ${f.frames}${beat ? ` · ${BEAT_TITLE[beat.id]}` : ""}`;
  $("#flight-eye").textContent = `eye ${Math.round(cam.position[1])} m above the datum, ${Math.round(cam.clearanceM)} m clear of the ground around it`;
  const m = (v: readonly number[]) => v.map((x) => x.toFixed(2)).join(",");
  // the time as it is, not rounded: the route moves up to 4.5 km/s, so a time rounded to a millisecond can be half a metre or more off the camera shown
  document.body.dataset.flightT = String(flight.t);
  document.body.dataset.flightFrame = String(frame);
  document.body.dataset.flightEye = m(cam.position);
  document.body.dataset.flightTarget = m(cam.target);
  // what the stage's own camera holds: the eye in metres, and the way it looks (a unit vector), for the tests to compare with the route
  const eye = stage.camera.position;
  const dir = stage.camera.getWorldDirection(new THREE.Vector3());
  document.body.dataset.flightCam = [eye.x * 1000, eye.y * 1000, eye.z * 1000].map((x) => x.toFixed(2)).join(",");
  document.body.dataset.flightDir = [dir.x, dir.y, dir.z].map((x) => x.toFixed(5)).join(",");
}

function stepFlight(now: number): void {
  if (!flight.playing) return;
  const f = flightFor(state.variant);
  if (!f || state.view !== "flight") {
    flight.playing = false;
    return;
  }
  // a step is at most MAX_STEP_S of flight, however long the page was away (a hidden tab draws no frames): the camera does not jump ahead
  flight.t = Math.min(f.spec.seconds, flight.t + Math.min(MAX_STEP_S, Math.max(0, now - flight.last) / 1000));
  flight.last = now;
  if (flight.t >= f.spec.seconds) {
    flight.playing = false;
    showFlight();
    sync();
    return;
  }
  showFlight();
  requestAnimationFrame(stepFlight);
}

function playFlight(on: boolean): void {
  const f = flightFor(state.variant);
  if (on && f && flight.t >= f.spec.seconds) flight.t = 0;
  const was = flight.playing;
  flight.playing = on && state.view === "flight";
  if (flight.playing && !was) {
    flight.last = performance.now();
    requestAnimationFrame(stepFlight);
  }
  showFlight();
  sync();
}

function enterFlight(): void {
  if (!stage.canFly()) return;
  if (!flightFor(state.variant)) {
    // no route over this ground: say so in plain words, and stay in (or go back to) an orbit view
    if (state.view === "flight") state.view = state.lastView;
    note(`The flight cannot be planned over this ground (${flightWhy.get(state.variant) ?? "no world yet"}). The orbit views work.`, "bad");
    sync();
    return;
  }
  note("");
  leaveFly();
  if (!flown(state.view)) state.lastView = state.view as ViewName;
  state.view = "flight";
  showFlight();
  sync();
}

/** Hand the camera back to the orbit controls, at the view that was showing before the flight. */
function leaveFlight(): void {
  if (state.view !== "flight") return;
  flight.playing = false;
  stage.fly(null);
  state.view = state.lastView;
  for (const k of ["flightT", "flightFrame", "flightEye", "flightTarget", "flightCam", "flightDir"]) delete document.body.dataset[k];
}

/** The orbit view to show now: the one chosen, or the one the flight came from. */
const orbitView = (): ViewName => (flown(state.view) ? state.lastView : (state.view as ViewName));

// ------------------------------------------------------------------ the free flight

/** Metres a second at the normal pace: the miniature is about 30 km across, a crossing takes 100 s (20 s with Shift). */
const FLY_SPEED_MPS = 300;
/** How far ahead of the eye the recorded aim point sits, metres. */
const FLY_AIM_M = 3000;
const fly = {
  rig: null as FlyRig | null,
  rec: null as FlightRecorder | null,
  /** the keys of the last recording, until the next one starts */
  keys: null as FlightKeys | null,
  last: 0,
  drag: null as { id: number; x: number; y: number } | null,
  said: "",
  bad: false,
  saving: false,
};

/** Take the camera by hand from where it is now: the flight's camera, or the orbit camera's. */
function enterFly(): void {
  if (!stage.canFly() || !groundFor(state.variant)) return;
  const k = 1000;
  const p = stage.camera.position;
  const dir = stage.camera.getWorldDirection(new THREE.Vector3());
  const eye: FlightVec3 = [p.x * k, p.y * k, p.z * k];
  const look: FlightVec3 = [eye[0] + dir.x * FLY_AIM_M, eye[1] + dir.y * FLY_AIM_M, eye[2] + dir.z * FLY_AIM_M];
  if (state.view === "flight") leaveFlight();
  else if (state.view !== "fly") state.lastView = state.view;
  state.view = "fly";
  note("");
  fly.rig = new FlyRig({ eye, look, fovDeg: FOV_DEG }, { speedMps: FLY_SPEED_MPS, aimM: FLY_AIM_M });
  fly.last = performance.now();
  showFly();
  requestAnimationFrame(stepFly);
  sync();
}

/** Give the camera back to the orbit view it came from; a recording in progress is stopped and kept. */
function leaveFly(): void {
  if (state.view !== "fly") return;
  if (fly.rec) record(false);
  fly.rig = null;
  fly.drag = null;
  stage.fly(null);
  state.view = state.lastView;
  for (const k of ["flyEye", "flyClearance", "flyRecS"]) delete document.body.dataset[k];
}

function stepFly(now: number): void {
  if (state.view !== "fly" || !fly.rig) return;
  fly.rig.step(Math.min(0.1, Math.max(0, now - fly.last) / 1000));
  fly.last = now;
  showFly();
  requestAnimationFrame(stepFly);
}

/** Put the stage's camera where the rig is, add it to a recording, and say where it is. */
function showFly(): void {
  const g = groundFor(state.variant);
  if (!g || !fly.rig) return;
  const pose = fly.rig.pose();
  const cam = poseCamera(g, pose);
  stage.fly(cam);
  if (fly.rec) fly.rec.add(performance.now() / 1000, pose);
  const low = cam.clearanceM < MIN_CLEARANCE_M;
  $("#fly-clock").textContent = fly.rec
    ? `recording ${fly.rec.seconds.toFixed(1)} s · ${fly.rec.samples} frames drawn`
    : fly.keys
      ? `${fly.keys.keys.length} keys over ${(fly.keys.keys.at(-1)?.at ?? 0).toFixed(2)} s`
      : "not recording";
  $("#fly-eye").textContent = `eye ${Math.round(pose.eye[1])} m above the datum, ${Math.round(cam.clearanceM)} m clear of the ground around it${low ? `: under the ${MIN_CLEARANCE_M} m a saved path keeps` : ""}`;
  document.body.dataset.flyEye = pose.eye.map((v) => v.toFixed(2)).join(",");
  document.body.dataset.flyClearance = cam.clearanceM.toFixed(1);
  if (fly.rec) document.body.dataset.flyRecS = fly.rec.seconds.toFixed(3);
}

/** Start a recording, or stop it and turn its frames into keys. */
function record(on: boolean): void {
  if (on) {
    if (state.view !== "fly" || !fly.rig || fly.rec) return;
    fly.rec = new FlightRecorder("island");
    fly.keys = null;
    fly.said = "";
    delete document.body.dataset.flyKeys;
    delete document.body.dataset.flySaved;
    fly.rec.add(performance.now() / 1000, fly.rig.pose());
  } else if (fly.rec) {
    const rec = fly.rec;
    fly.rec = null;
    if (rec.frames().frames.length < 2) {
      fly.said = "Too short to keep: record for longer than a frame.";
      fly.bad = true;
    } else {
      fly.keys = rec.keys();
      fly.said = `${fly.keys.keys.length} keys from ${rec.frames().frames.length} frames (${rec.seconds.toFixed(2)} s): every frame within 1% of its aim distance and half a degree of aim.`;
      fly.bad = false;
      document.body.dataset.flyKeys = String(fly.keys.keys.length);
    }
  }
  showFly();
  sync();
}

/** The last recording's keys: into the scene through the editor, or downloaded. */
async function saveFly(): Promise<void> {
  const keys = fly.keys;
  if (!keys || fly.saving) return;
  if (!saveTo) {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([`${JSON.stringify(keys, null, 2)}\n`], { type: "application/json" }));
    a.download = flightFileName(keys);
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    fly.said = `Downloaded ${a.download}: a camera path for an island layer (its "path" param names a data artifact with this JSON).`;
    fly.bad = false;
    sync();
    return;
  }
  fly.saving = true;
  fly.said = `Saving to scene ${saveTo.scene}…`;
  sync();
  const r = await saveFlightToScene(saveTo, keys, (url, init) => fetch(url, init));
  fly.saving = false;
  fly.said = r.ok ? `Saved to scene ${saveTo.scene}, layer ${saveTo.layer}. ${r.message}` : `Not saved: ${r.message}`;
  fly.bad = !r.ok;
  document.body.dataset.flySaved = r.ok ? "1" : "0";
  sync();
}

// ------------------------------------------------------------------ the film island

async function chooseSubject(s: Subject): Promise<void> {
  if (s === "film" && state.film !== "ready") {
    if (state.film === "loading") return;
    state.film = "loading";
    state.filmProgress = "";
    document.body.dataset.film = "loading";
    sync();
    try {
      await stage.loadFilm(FILM_ISLAND_URL, (loaded, total) => {
        state.filmProgress = total > 0 ? `${(loaded / 1e6).toFixed(2)} of ${(total / 1e6).toFixed(2)} MB` : `${(loaded / 1e6).toFixed(2)} MB`;
        sync();
      });
      state.film = "ready";
      document.body.dataset.film = "ready";
    } catch (err) {
      state.film = "error";
      state.filmError = err instanceof Error ? err.message : String(err);
      document.body.dataset.film = "error";
      state.subject = "mini";
      stage.setSubject("mini");
      // back on the miniature as it was: a flight in progress keeps its camera (and its panel), an orbit view gets its own pose
      if (state.view === "flight") showFlight();
      else stage.view(orbitView(), false);
      sync();
      return;
    }
  }
  if (s === "film") {
    leaveFlight();
    leaveFly();
  }
  state.subject = s;
  stage.setSubject(s);
  if (!stage.canView(orbitView())) state.view = "overview";
  stage.view(orbitView(), true);
  sync();
}

// ------------------------------------------------------------------ controls

function setVariant(v: VariantName): void {
  if (state.subject !== "mini") return;
  state.variant = v;
  stage.setVariant(v);
  if (state.view === "flight" && !flightFor(v)) {
    // this ground has no route (the other did): back to the orbit view the flight came from, with the reason
    setView(state.lastView);
    note(`The flight cannot be planned over this ground (${flightWhy.get(v)}). The orbit views work.`, "bad");
    return;
  }
  showFlight();
  sync();
}

function setHeat(on: boolean): void {
  if (state.subject !== "mini") return;
  state.heat = on;
  if (on) state.forest = null;
  stage.setLook(on, forestView());
  sync();
}

/** The forest view on (the rule to read the field by) or off (null); it takes the ground from the seam heat while it is on. */
function setForest(rule: ForestRule | null): void {
  if (state.subject !== "mini") return;
  state.forest = rule;
  if (rule) state.heat = false;
  stage.setLook(state.heat, forestView());
  sync();
}

/** Moves the field; if the forest view is off, moving the slider switches it on, as a click on a rule does. */
function setCold(km: number): void {
  if (state.subject !== "mini") return;
  state.cold = coldOf(km);
  if (!state.forest) state.forest = "field";
  state.heat = false;
  stage.setLook(false, forestView());
  // the link is written when the slider is let go, not on every step of the drag: a browser may refuse a flood of history changes
  sync(false);
}

function setView(v: CameraView): void {
  if (v === "flight") {
    leaveFly();
    if (state.view !== "flight") enterFlight();
    return;
  }
  if (v === "fly") {
    if (state.view !== "fly") enterFly();
    return;
  }
  leaveFly();
  leaveFlight();
  if (!stage.view(v, true)) return;
  state.view = v;
  sync();
}

for (const b of document.querySelectorAll<HTMLButtonElement>("[data-subject]")) b.onclick = () => void chooseSubject(b.dataset.subject as Subject);
for (const b of document.querySelectorAll<HTMLButtonElement>("[data-variant]")) b.onclick = () => setVariant(b.dataset.variant as VariantName);
for (const b of document.querySelectorAll<HTMLButtonElement>("[data-view]")) b.onclick = () => setView(b.dataset.view as CameraView);
$<HTMLButtonElement>("#flight-play").onclick = () => playFlight(!flight.playing);
$<HTMLButtonElement>("#fly-record").onclick = () => record(!fly.rec);
$<HTMLButtonElement>("#fly-save").onclick = () => void saveFly();
// a drag with the primary button (one finger on a trackpad) turns the camera while flying by hand; the orbit controls are off then
const canvas = $<HTMLCanvasElement>("#view");
canvas.addEventListener("pointerdown", (e) => {
  if (state.view !== "fly" || e.button !== 0) return;
  fly.drag = { id: e.pointerId, x: e.clientX, y: e.clientY };
  canvas.setPointerCapture(e.pointerId);
  e.preventDefault();
});
canvas.addEventListener("pointermove", (e) => {
  const d = fly.drag;
  if (!d || d.id !== e.pointerId || !fly.rig) return;
  fly.rig.turn(e.clientX - d.x, e.clientY - d.y);
  d.x = e.clientX;
  d.y = e.clientY;
});
const endDrag = (e: PointerEvent): void => {
  if (fly.drag?.id === e.pointerId) fly.drag = null;
};
canvas.addEventListener("pointerup", endDrag);
canvas.addEventListener("pointercancel", endDrag);
window.addEventListener("keyup", (e) => {
  if (fly.rig?.key(e.code, false)) e.preventDefault();
});
window.addEventListener("blur", () => fly.rig?.release());
const scrub = $<HTMLInputElement>("#flight-scrub");
scrub.oninput = () => {
  flight.playing = false;
  flight.t = Number(scrub.value);
  showFlight();
};
scrub.onchange = () => sync();
$<HTMLInputElement>("#heat").onchange = (e) => setHeat((e.target as HTMLInputElement).checked);
$<HTMLInputElement>("#forest").onchange = (e) => setForest((e.target as HTMLInputElement).checked ? "field" : null);
for (const b of document.querySelectorAll<HTMLButtonElement>("[data-forest-rule]")) b.onclick = () => setForest(b.dataset.forestRule as ForestRule);
const coldSlider = $<HTMLInputElement>("#forest-cold");
coldSlider.min = String(-COLD_RANGE_KM);
coldSlider.max = String(COLD_RANGE_KM);
coldSlider.oninput = () => setCold(Number(coldSlider.value));
coldSlider.onchange = () => writeUrl();

window.addEventListener("keydown", (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey || (e.target instanceof HTMLElement && e.target.matches("input[type=text], textarea"))) return;
  // flying by hand, the flight's keys move the camera and nothing else
  if (state.view === "fly" && fly.rig?.key(e.code, true)) {
    e.preventDefault();
    return;
  }
  const k = e.key.toLowerCase();
  if (k === "b") setVariant(state.variant === WELD_STATES.before ? WELD_STATES.after : WELD_STATES.before);
  else if (k === "c") setVariant("crossfade");
  else if (k === "h") setHeat(!state.heat);
  else if (k === "f") setForest(state.forest ? null : "field");
  else if (k === "1" || k === "2" || k === "3") setView(VIEWS[Number(k) - 1]!);
  else if (k === "4") setView("flight");
  else if (k === "p" && state.view === "flight") playFlight(!flight.playing);
  else if (k === "5") setView("fly");
  else if (k === "r" && state.view === "fly" && !e.repeat) record(!fly.rec);
  else return;
  e.preventDefault();
});

// ------------------------------------------------------------------ the page in step with the state

const legendGradient = SEAM_HEAT_STOPS.map(([t, [r, g, b]]) => `rgb(${r} ${g} ${b}) ${(t * 100).toFixed(0)}%`).join(", ");
$("#legend-bar").style.background = `linear-gradient(to right, ${legendGradient})`;
$("#legend-max").textContent = `${SEAM_HEAT_MAX}+`;

/** The forest legend: a swatch, the mode and the slice of S it covers, and (filled in by `sync`) its share of the land. */
const SLICES = [`S < ${FOREST_THRESHOLDS[0]}`, `${FOREST_THRESHOLDS[0]} to ${FOREST_THRESHOLDS[1]}`, `${FOREST_THRESHOLDS[1]} to ${FOREST_THRESHOLDS[2]}`, `S \u2265 ${FOREST_THRESHOLDS[2]}`];
FOREST_MODES.forEach((mode, k) => {
  const [r, g, b] = FOREST_RGB[k]!;
  const li = document.createElement("li");
  li.dataset.mode = mode;
  li.innerHTML = `<i style="background: rgb(${r} ${g} ${b})"></i><div>${mode} <span>${SLICES[k]}</span></div><b></b>`;
  $("#forest-legend").append(li);
});

const FOREST_NOTE: Record<ForestRule, string> = {
  field:
    `Every mode is a slice of one cold field, S = smoothstep(${F.y0}, ${F.y1}, y + ${F.nAmp} n + ${F.hSlope} (h - ${F.hRef})): y the northing in km, h the height in km, n a noise locked to the world. ` +
    "Borders follow the noise and the relief, and slide as the offset moves. The modes keep the field's order: broadleaf meets conifer through mixed, except across the hard paste's cliff at the seam.",
  bands: "The naive alternative: the same slices of S, but from the northing alone. The borders are straight lines, blind to the relief, and slide as the offset moves.",
};

/** The page in step with the state; the link too, unless the caller writes it later (a slider that is still being dragged). */
function sync(url = true): void {
  const mini = state.subject === "mini";
  const data = state.data;
  for (const b of document.querySelectorAll<HTMLButtonElement>("[data-subject]")) b.setAttribute("aria-pressed", String(b.dataset.subject === state.subject));
  for (const b of document.querySelectorAll<HTMLButtonElement>("[data-variant]")) {
    b.setAttribute("aria-pressed", String(b.dataset.variant === state.variant));
    b.disabled = !mini || !data;
  }
  for (const b of document.querySelectorAll<HTMLButtonElement>("[data-view]")) {
    b.setAttribute("aria-pressed", String(b.dataset.view === state.view));
    b.disabled =
      b.dataset.view === "flight" ? !stage.canFly() || flightWhy.has(state.variant) : b.dataset.view === "fly" ? !stage.canFly() : !stage.canView(b.dataset.view as ViewName);
  }
  const flying = state.view === "flight";
  $("#flight").hidden = !flying;
  const byHand = state.view === "fly";
  $("#fly").hidden = !byHand;
  const rec = $<HTMLButtonElement>("#fly-record");
  rec.textContent = fly.rec ? "Stop" : "Record";
  rec.setAttribute("aria-pressed", String(!!fly.rec));
  const save = $<HTMLButtonElement>("#fly-save");
  save.textContent = saveTo ? "Save to scene" : "Download JSON";
  save.title = saveTo ? `Put the keys on scene ${saveTo.scene}, layer ${saveTo.layer}, through the editor` : "The page was not opened from the editor for a scene: the keys are downloaded as a JSON file";
  save.disabled = !fly.keys || !!fly.rec || fly.saving;
  const said = $("#fly-said");
  said.textContent = fly.said;
  said.className = `note${fly.bad ? " bad" : ""}`;
  const f = flights.get(state.variant);
  for (const b of document.querySelectorAll<HTMLButtonElement>("[data-beat]")) {
    const beat = f?.beats.find((x) => x.id === b.dataset.beat);
    b.setAttribute("aria-pressed", String(!!beat && Math.abs(flight.t - beat.at) < 0.05));
  }
  $("#flight-play").textContent = flight.playing ? "Pause" : f && flight.t >= f.spec.seconds ? "Replay" : "Play";
  $("#hint").textContent = flying
    ? "flight: the camera follows the route · choose another view to orbit again"
    : byHand
      ? "fly: W A S D move · E up · Q down · Shift faster · arrows or drag: turn · R record"
      : "drag: orbit · right-drag or two fingers: pan · wheel or pinch: zoom";
  const heat = $<HTMLInputElement>("#heat");
  heat.checked = state.heat;
  heat.disabled = !mini || !data;
  $("#legend").classList.toggle("off", !mini || !state.heat);

  const forestOn = mini && state.forest !== null;
  const forest = $<HTMLInputElement>("#forest");
  forest.checked = state.forest !== null;
  forest.disabled = !mini || !data;
  $("#forest-controls").classList.toggle("off", !forestOn);
  for (const b of document.querySelectorAll<HTMLButtonElement>("[data-forest-rule]")) {
    b.setAttribute("aria-pressed", String(b.dataset.forestRule === state.forest));
    b.disabled = !mini || !data;
  }
  coldSlider.value = String(state.cold);
  coldSlider.disabled = !mini || !data;
  $("#forest-cold-out").textContent = `${coldText(state.cold)} km`;
  $("#forest-note").textContent = FOREST_NOTE[state.forest ?? "field"];
  const cells = forestOn ? stage.forestCells : null;
  const land = cells ? cells.reduce((a, b) => a + b, 0) : 0;
  FOREST_MODES.forEach((mode, k) => {
    $(`#forest-legend [data-mode=${mode}] b`).textContent = cells && land > 0 ? `${((100 * cells[k]!) / land).toFixed(1)} %` : "";
  });
  if (forestOn) {
    document.body.dataset.forest = state.forest!;
    document.body.dataset.forestCold = state.cold.toFixed(1);
    document.body.dataset.forestCells = cells ? cells.join(",") : "";
  } else {
    for (const k of ["forest", "forestCold", "forestCells"]) delete document.body.dataset[k];
  }

  const film = $("[data-subject=film] small");
  film.textContent =
    state.film === "loading" ? `downloading ${state.filmProgress}` : state.film === "error" ? "could not load: try again" : "baked model, 2.65 MB download";
  $("#film-error").hidden = state.film !== "error";
  $("#film-error").textContent = `The film island could not be loaded (${state.filmError}). The miniature is unaffected.`;
  $("#about-mini").hidden = !mini;
  $("#about-film").hidden = mini;
  $("#mini-only").hidden = mini;
  const info = stage.filmInfo;
  if (info) {
    const size = info.sizeKm ? `${info.sizeKm[0].toFixed(0)} x ${info.sizeKm[1].toFixed(0)} km window` : "a window of the island";
    $("#film-facts").textContent = `${size}${info.gridM ? `, ${info.gridM} m grid` : ""}, ${info.triangles.toLocaleString("en")} triangles, true vertical scale (from the model's own metadata).`;
  }

  $("#hud-title").textContent = mini
    ? `Miniature · ${VARIANT_TITLE[state.variant]}${state.heat ? " · seam heat" : ""}${state.forest ? ` · forest ${state.forest}` : ""}${flying ? " · flight" : ""}${byHand ? ` · fly${fly.rec ? " · recording" : ""}` : ""}`
    : "Film island · baked model (not built here)";
  const tris = stage.triangles;
  $("#hud-foot").textContent = mini
    ? `${DEFAULT_WORLD.w} x ${DEFAULT_WORLD.h} cells at ${DEFAULT_WORLD.cellM} m · seed ${state.seed} · true vertical scale${tris ? ` · ${tris.toLocaleString("en")} triangles` : ""}`
    : `downloaded from media.masia.to · true vertical scale${tris ? ` · ${tris.toLocaleString("en")} triangles` : ""}`;

  const readout = $("#readout");
  if (!mini) readout.textContent = "Miniature only: the film island is a finished model with no before and after in this viewer.";
  else if (data) {
    const row = data.rows.find((r) => r.key === state.variant)!;
    const c = seamCells(row);
    const [a, b] = data.rows.filter((r) => r.control).map((r) => seamCells(r).p99);
    readout.innerHTML = `Seam zone <b>p99 ${c.p99}</b> · max ${c.max} deg per 100 m <span class="muted">(each source alone: p99 ${a} and ${b})</span>`;
    const marker = $("#legend-p99");
    marker.style.left = `${Math.min(100, (row.p99 / SEAM_HEAT_MAX) * 100)}%`;
    marker.dataset.label = `p99 ${c.p99}`;
  } else readout.textContent = "Building the world…";

  const body = $("#rows");
  if (data && body.childElementCount === 0) {
    for (const r of data.rows) {
      const c = seamCells(r);
      const tr = document.createElement("tr");
      tr.dataset.key = r.key;
      if (r.control) tr.className = "control";
      tr.innerHTML = `<th scope="row">${r.label}</th><td>${c.max}</td><td>${c.p99}</td><td>${c.mean}</td><td>${c.texture}</td>`;
      body.append(tr);
    }
    const hash = data.weldHash ? `weld hash <code>${data.weldHash}</code>${state.seed === DEFAULT_WORLD.seed ? ", the one the demo prints" : ""}. ` : "";
    $("#table-note").innerHTML =
      `Slope break over the seam zone (${data.zoneCells.toLocaleString("en")} cells), deg per 100 m; texture = matched-band roughness over the parents' (1.00 = matched). ` +
      `The rows <code>pnpm --filter @masia-media-lab/island demo</code> prints, from the same function. ${hash}Built in ${(data.buildMs / 1000).toFixed(1)} s in this browser.`;
  }
  for (const tr of body.querySelectorAll<HTMLTableRowElement>("tr")) tr.classList.toggle("on", mini && tr.dataset.key === state.variant);
  $("#numbers").classList.toggle("off", !mini);

  if (url) writeUrl();
}

/** The link to the state the page is in: what is not the default, as parameters. */
function writeUrl(): void {
  const flying = state.view === "flight";
  const q = new URLSearchParams();
  if (state.subject !== "mini") q.set("subject", state.subject);
  if (state.variant !== WELD_STATES.before) q.set("weld", state.variant);
  if (state.heat) q.set("heat", "1");
  if (state.forest) {
    q.set("forest", state.forest);
    if (state.cold !== 0) q.set("cold", state.cold.toFixed(1));
  }
  if (state.view !== "overview") q.set("view", state.view);
  if (flying && flight.t > 0.005) q.set("t", flight.t.toFixed(2));
  if (state.seed !== DEFAULT_WORLD.seed) q.set("seed", String(state.seed));
  if (state.fps) q.set("fps", "1");
  // the scene and layer the editor opened the page for stay in the link, so a reload still saves there
  if (saveTo) {
    q.set("scene", saveTo.scene);
    q.set("layer", saveTo.layer);
  }
  const s = q.toString();
  history.replaceState(null, "", s ? `?${s}` : location.pathname);
}

// ------------------------------------------------------------------ frame rate (fps=1)

if (state.fps) {
  const el = $("#hud-fps");
  el.hidden = false;
  stage.controls.autoRotate = true;
  stage.controls.autoRotateSpeed = 1.5;
  let last = performance.now();
  let frames = stage.frames;
  setInterval(() => {
    const now = performance.now();
    const fps = ((stage.frames - frames) * 1000) / (now - last);
    last = now;
    frames = stage.frames;
    el.textContent = `${fps.toFixed(0)} fps · ${stage.gpu}`;
    document.body.dataset.fps = fps.toFixed(1);
  }, 2000);
}

sync();
void start();
