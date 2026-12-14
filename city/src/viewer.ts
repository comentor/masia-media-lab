/**
 * Browser entry of the viewer. The city, the flight and the scene are the bake's (`buildStage` in frame.ts); the viewer adds a
 * renderer for the screen and three ways to look:
 *   free    orbit, zoom and pan with mouse or touch (OrbitControls), on requestAnimationFrame
 *   flight  the camera from `flightPath` at t: play (in real time, at the flight's own length), pause, scrub, a marker per beat
 *   exact   frame i drawn by the bake's own `renderFrame`, on a renderer made by the bake's `frameTarget` (fixed size, pixel
 *           ratio 1), with the sha256 of the PNG; on the same GL in the same browser build it is the hash the bake writes for frame i
 *   fly     the camera flown by hand (`@masia-media-lab/spec`, fly.ts): W A S D, E up, Q down, Shift faster, a drag to turn; the
 *           pace is one nearest-surface distance a second, so the same keys cross a street or leave the planet; the arrows turn,
 *           H goes back to the flight's first camera, and the line under the buttons gives the room, the speed and the heading. Record, fly,
 *           Stop: the frames become camera keys; "Save to scene" hands them to the editor's `studio_flight_keys_set` when the
 *           editor opened the page for a scene's city layer (`?scene=&layer=`), and anywhere else they are downloaded as JSON.
 * Free, flight and fly mode read the clock to move; an exact frame is a function of its index alone, as in the bake.
 */
import { FlightRecorder, FlyRig, flightFileName, flySaveTarget, saveFlightToScene, type FlightKeys } from '@masia-media-lab/spec';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { clipPlanes, DEFAULT_FLIGHT, FOV_DEG, viewerFlight, type FlightCamera, type FlightVariant } from './flight';
import { clearanceAt, MIN_CLEARANCE_M, obstaclesOf, type Obstacles } from './clearance';
import { applyTone, buildStage, drawFrame, frameTarget, glRendererName, renderFrame, type FrameTarget, type Stage } from './frame';
import { poseCamera } from './path';
import { frameAtTime, rungAtDistance, rungName, timelineMarkers, type Marker } from './timeline';
import { add, mul, type Vec3 } from './vec3';

type Mode = 'free' | 'flight' | 'exact' | 'fly';
const MODES: readonly Mode[] = ['free', 'flight', 'exact', 'fly'];
/** Exact-frame sizes, the bake's default first. */
const SIZES: Readonly<Record<string, readonly [number, number]>> = { '1280x720': [1280, 720], '640x360': [640, 360] };
const DEFAULT_SIZE = '1280x720';
/**
 * Free mode keeps the eye between about a home's width and a half again of the last rung (the zoom-out spans 57 m to 460 km, the
 * miniature 57 m to 51 km); it never gets less than 110 km room.
 */
const MIN_DISTANCE_M = 25;
const MIN_MAX_DISTANCE_M = 110_000;
/** ...and what it looks at inside the aurora's reach. */
const MAX_TARGET_RADIUS_M = 20_000;
const UP: Vec3 = [0, 1, 0];

const el = <T extends HTMLElement = HTMLElement>(id: string): T => {
  const found = document.getElementById(id);
  if (!found) throw new Error(`viewer: #${id} is missing from the page`);
  return found as T;
};

const app = el('app');
const view = el('view');
const liveCanvas = el<HTMLCanvasElement>('live');
const frameBox = el('frame-box');
const scrub = el<HTMLInputElement>('scrub');
const spansEl = el('spans');
const markersEl = el('markers');
const playBtn = el<HTMLButtonElement>('play');
const frameInput = el<HTMLInputElement>('frame');
const sizeSelect = el<HTMLSelectElement>('size');
const shaEl = el('sha');
const hudToggle = el<HTMLButtonElement>('hud-toggle');
const tabs = [...document.querySelectorAll<HTMLButtonElement>('[role="tab"][data-mode]')];

const params = new URLSearchParams(location.search);
const seedParam = Number(params.get('seed'));
const seed = params.has('seed') && Number.isInteger(seedParam) ? seedParam : 1;
let size = Object.hasOwn(SIZES, params.get('size') ?? '') ? (params.get('size') as string) : DEFAULT_SIZE;
/** The flight by name (?flight=mini); see `viewerFlight`. */
const flight: FlightVariant = viewerFlight(params.get('flight'));
/** Where "save to scene" goes, read off the page's own address before the page rewrites it: null for a download. */
const saveTo = flySaveTarget(location.href);

const maxDistance = (): number => Math.max(MIN_MAX_DISTANCE_M, (stage.path.rungs.at(-1)?.distance ?? 0) * 1.5);

let stage: Stage;
let markers: Marker[];
let mode: Mode = 'flight';
/** Flight time, seconds. */
let t = 0;
let playing = false;
/** Exact-frame index. */
let frame = 0;
/** Shader time in free and fly mode: the flight time the mode started from, plus the wall time since. */
let freeClock = 0;

let live: THREE.WebGLRenderer | null = null;
let liveGl = '';
let orbitCam: THREE.PerspectiveCamera;
let controls: OrbitControls;
const liveSize = { w: 1, h: 1 };
let exact: FrameTarget | null = null;
let exactGl = '';

// -- formatting ------------------------------------------------------------------------------------------------------------

// -- fly -------------------------------------------------------------------------------------------------------------------

/** The pace while flying by hand: one nearest-surface distance a second, never under 2 m/s; the aim point two of them ahead. */
const FLY_MIN_SPEED_MPS = 2;
let obstacles: Obstacles | null = null;
const fly = {
  rig: null as FlyRig | null,
  rec: null as FlightRecorder | null,
  keys: null as FlightKeys | null,
  drag: null as { id: number; x: number; y: number } | null,
  said: '',
  bad: false,
  saving: false,
  /** the eye's distance to the nearest surface, last measured */
  clearanceM: Infinity,
  /** how fast the eye moved over the last frame, metres a second */
  speedMps: 0,
};

const COMPASS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
/** The way the rig looks, as a bearing and a compass word: 0 is -z, which the city calls north, 90 is +x. */
const heading = (yawDeg: number): string => {
  const b = ((Math.round(yawDeg) % 360) + 360) % 360;
  return `heading ${b}° ${COMPASS[Math.round(b / 45) % 8]}`;
};

/** Fit the rig's pace and aim to where the eye is now. */
function paceFly(rig: FlyRig): void {
  obstacles ??= obstaclesOf(stage.city);
  fly.clearanceM = clearanceAt(obstacles, rig.eye);
  const room = Math.max(FLY_MIN_SPEED_MPS, fly.clearanceM);
  rig.speedMps = room;
  rig.aimM = 2 * room;
}

function flyFrom(cam: { position: Vec3; target: Vec3; fovDeg?: number }): void {
  fly.rig = new FlyRig({ eye: [...cam.position], look: [...cam.target], fovDeg: cam.fovDeg ?? FOV_DEG }, { speedMps: FLY_MIN_SPEED_MPS });
  paceFly(fly.rig);
}

/** Start a recording, or stop it and turn its frames into keys. */
function record(on: boolean): void {
  if (on) {
    if (mode !== 'fly' || !fly.rig || fly.rec) return;
    fly.rec = new FlightRecorder('city');
    fly.keys = null;
    fly.said = '';
    delete app.dataset.flyKeys;
    delete app.dataset.flySaved;
    fly.rec.add(performance.now() / 1000, fly.rig.pose());
  } else if (fly.rec) {
    const rec = fly.rec;
    fly.rec = null;
    if (rec.frames().frames.length < 2) {
      fly.said = 'Too short to keep: record for longer than a frame.';
      fly.bad = true;
    } else {
      fly.keys = rec.keys();
      fly.said = `${fly.keys.keys.length} keys from ${rec.frames().frames.length} frames (${rec.seconds.toFixed(2)} s): every frame within 1% of its aim distance and half a degree of aim.`;
      fly.bad = false;
      app.dataset.flyKeys = String(fly.keys.keys.length);
    }
  }
  showFly();
}

/** The buttons, the clock and the last word of the fly controls. */
function showFly(): void {
  const recBtn = el<HTMLButtonElement>('fly-record');
  recBtn.textContent = fly.rec ? 'Stop' : 'Record';
  recBtn.setAttribute('aria-pressed', String(!!fly.rec));
  const save = el<HTMLButtonElement>('fly-save');
  save.textContent = saveTo ? 'Save to scene' : 'Download JSON';
  save.title = saveTo ? `Put the keys on scene ${saveTo.scene}, layer ${saveTo.layer}, through the editor` : 'The page was not opened from the editor for a scene: the keys are downloaded as a JSON file';
  save.disabled = !fly.keys || !!fly.rec || fly.saving;
  const low = fly.clearanceM < MIN_CLEARANCE_M;
  const motion = fly.rig ? ` · ${(fly.speedMps * 3.6).toFixed(fly.speedMps < 10 ? 1 : 0)} km/h · ${heading(fly.rig.yawDeg)}` : '';
  el('fly-clock').textContent = `${fly.rec ? `recording ${fly.rec.seconds.toFixed(1)} s` : fly.keys ? `${fly.keys.keys.length} keys over ${(fly.keys.keys.at(-1)?.at ?? 0).toFixed(2)} s` : 'not recording'} · ${metres(Math.max(0, fly.clearanceM))} clear${low ? ` (a saved path keeps ${MIN_CLEARANCE_M} m)` : ''}${motion}`;
  const said = el('fly-said');
  said.textContent = fly.said;
  said.className = `fly-said${fly.bad ? ' bad' : ''}`;
}

/** The last recording's keys: into the scene through the editor, or downloaded. */
async function saveFly(): Promise<void> {
  const keys = fly.keys;
  if (!keys || fly.saving) return;
  if (!saveTo) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([`${JSON.stringify(keys, null, 2)}\n`], { type: 'application/json' }));
    a.download = flightFileName(keys);
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    fly.said = `Downloaded ${a.download}: a camera path for a city layer (its "path" param names a data artifact with this JSON).`;
    fly.bad = false;
    showFly();
    return;
  }
  fly.saving = true;
  fly.said = `Saving to scene ${saveTo.scene}…`;
  showFly();
  const r = await saveFlightToScene(saveTo, keys, (url, init) => fetch(url, init));
  fly.saving = false;
  fly.said = r.ok ? `Saved to scene ${saveTo.scene}, layer ${saveTo.layer}. ${r.message}` : `Not saved: ${r.message}`;
  fly.bad = !r.ok;
  app.dataset.flySaved = r.ok ? '1' : '0';
  showFly();
}

const metres = (d: number): string => (d < 1000 ? `${d.toFixed(d < 100 ? 1 : 0)} m` : `${(d / 1000).toFixed(d < 10_000 ? 2 : 1)} km`);
const count = (n: number): string => n.toLocaleString('en-US');
const seconds = (): number => stage.path.variant.seconds;
const lastFrame = (): number => stage.path.frames - 1;

// -- HUD -------------------------------------------------------------------------------------------------------------------

let hudAt = -Infinity;
function hud(cam: FlightCamera, info: { calls: number; triangles: number }, gl: string, ms: string, force: boolean): void {
  const now = performance.now();
  if (!force && now - hudAt < 200) return;
  hudAt = now;
  const rung = `${rungName(stage.path, cam.rung)} ${cam.rung.toFixed(2)}`;
  el('h-tris').textContent = count(info.triangles);
  el('h-calls').textContent = String(info.calls);
  el('h-ms').textContent = ms;
  el('h-rung').textContent = rung;
  el('h-dist').textContent = metres(cam.distance);
  el('h-gl').textContent = gl;
  el('h-gl').title = gl;
  el('hud-line').textContent = `${rung} · ${metres(cam.distance)} · ${ms}`;
}

/** Mean time between the last drawn frames, and the rate it makes. */
const intervals: number[] = [];
function frameRate(): string {
  if (intervals.length < 2) return '…';
  const ms = intervals.reduce((a, b) => a + b, 0) / intervals.length;
  return `${ms.toFixed(1)} ms · ${(1000 / ms).toFixed(0)} fps`;
}

// -- live drawing (free and flight) ----------------------------------------------------------------------------------------

function ensureLive(): THREE.WebGLRenderer {
  if (live) return live;
  live = new THREE.WebGLRenderer({ canvas: liveCanvas, antialias: true, powerPreference: 'high-performance' });
  applyTone(live);
  live.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  liveGl = glRendererName(live);
  orbitCam = new THREE.PerspectiveCamera(FOV_DEG, 1, 0.3, maxDistance() * 4);
  controls = new OrbitControls(orbitCam, liveCanvas);
  Object.assign(controls, {
    enableDamping: true, dampingFactor: 0.08, zoomSpeed: 3, enabled: false,
    minDistance: MIN_DISTANCE_M, maxDistance: maxDistance(), maxTargetRadius: MAX_TARGET_RADIUS_M,
  });
  resize();
  return live;
}

function resize(): void {
  liveSize.w = Math.max(1, view.clientWidth);
  liveSize.h = Math.max(1, view.clientHeight);
  if (live) {
    live.setSize(liveSize.w, liveSize.h, false);
    orbitCam.aspect = liveSize.w / liveSize.h;
    orbitCam.updateProjectionMatrix();
  }
  layoutMarkers();
}

/** The free camera as a flight sample, so the scene is placed by the same `update` in every mode. */
function orbitSample(): FlightCamera {
  const p = orbitCam.position;
  const q = controls.target;
  const distance = p.distanceTo(q);
  return { position: [p.x, p.y, p.z], target: [q.x, q.y, q.z], up: UP, fovDeg: FOV_DEG, ...clipPlanes(distance), distance, rung: rungAtDistance(stage.path.rungs, distance, stage.path.variant.law) };
}

function placeOrbit(cam: { position: Vec3; target: Vec3 }): void {
  orbitCam.position.set(...cam.position);
  orbitCam.up.set(...UP);
  controls.target.set(...cam.target);
  controls.update();
}

function drawLive(forceHud = false): void {
  const renderer = ensureLive();
  const cam = mode === 'free' ? orbitSample() : mode === 'fly' && fly.rig ? poseCamera(stage.path, fly.rig.pose()) : stage.path.cameraAt(t);
  stage.view.camera.aspect = liveSize.w / liveSize.h;
  stage.view.update(cam, mode === 'free' || mode === 'fly' ? freeClock : t);
  renderer.render(stage.view.scene, stage.view.camera);
  hud(cam, renderer.info.render, liveGl, frameRate(), forceHud);
}

let raf = 0;
let lastNow = 0;
function tick(now: number): void {
  raf = requestAnimationFrame(tick);
  const dt = lastNow ? Math.min(0.1, (now - lastNow) / 1000) : 0;
  if (lastNow) {
    intervals.push(now - lastNow);
    if (intervals.length > 60) intervals.shift();
  }
  lastNow = now;
  if (mode === 'flight' && playing) {
    t = Math.min(seconds(), t + dt);
    if (t >= seconds()) setPlaying(false);
    showTime();
  }
  if (mode === 'free') {
    freeClock += dt;
    controls.update();
  }
  if (mode === 'fly' && fly.rig) {
    freeClock += dt;
    paceFly(fly.rig);
    const before = fly.rig.eye;
    fly.rig.step(dt);
    fly.speedMps = dt > 0 ? Math.hypot(fly.rig.eye[0] - before[0], fly.rig.eye[1] - before[1], fly.rig.eye[2] - before[2]) / dt : 0;
    if (fly.rec) fly.rec.add(performance.now() / 1000, fly.rig.pose());
    app.dataset.flyEye = fly.rig.eye.map((v) => v.toFixed(2)).join(',');
    if (fly.rec) app.dataset.flyRecS = fly.rec.seconds.toFixed(3);
    showFly();
  }
  drawLive();
}
function startLoop(): void {
  if (raf === 0) { lastNow = 0; intervals.length = 0; raf = requestAnimationFrame(tick); }
}
function stopLoop(): void {
  if (raf !== 0) cancelAnimationFrame(raf);
  raf = 0;
}

// -- flight ------------------------------------------------------------------------------------------------------------------

function showTime(): void {
  scrub.value = String(t);
  el('clock').textContent = `${t.toFixed(2)} / ${seconds().toFixed(2)} s · frame ${frameAtTime(stage.path, t)}`;
}

function setPlaying(on: boolean): void {
  playing = on;
  playBtn.classList.toggle('playing', on);
  playBtn.setAttribute('aria-label', on ? 'Pause' : 'Play');
}

function togglePlay(): void {
  if (!playing && t >= seconds() - 1e-9) t = 0;
  setPlaying(!playing);
  showTime();
}

// -- exact frame -----------------------------------------------------------------------------------------------------------

/** The bake's renderer at the chosen size; a new size gets a new canvas and context, made the way the bake makes its own. */
function exactTarget(): FrameTarget {
  const [w, h] = SIZES[size] as readonly [number, number];
  if (exact && exact.width === w && exact.height === h) return exact;
  if (exact) {
    exact.renderer.dispose();
    exact.renderer.forceContextLoss();
    exact.renderer.domElement.remove();
  }
  const canvas = document.createElement('canvas');
  canvas.setAttribute('aria-label', `Frame at ${w}x${h}, drawn as the bake draws it`);
  frameBox.append(canvas);
  exact = frameTarget(canvas, w, h);
  exactGl = glRendererName(exact.renderer);
  el('exact-gl').textContent = /SwiftShader/i.test(exactGl)
    ? `GL: ${exactGl} (software GL, as the bake draws by default)`
    : `GL: ${exactGl}. The bake draws on software GL (SwiftShader) by default; hashes match only on the same GL in the same browser build.`;
  return exact;
}

async function sha256Hex(dataUrl: string): Promise<string> {
  if (!globalThis.crypto?.subtle) throw new Error('the hash needs https or localhost');
  const bytes = Uint8Array.from(atob(dataUrl.slice(dataUrl.indexOf(',') + 1)), (c) => c.charCodeAt(0));
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (b) => b.toString(16).padStart(2, '0')).join('');
}

let exactSeq = 0;
let settleTimer = 0;
/** The frame last drawn by `renderFrame` (and being hashed or hashed), -1 while the scrubber moves. */
let settled = -1;
/**
 * Show frame `i`. While the scrubber moves only the picture is drawn; once it settles (or at once, with `settle`) the frame is
 * drawn by `renderFrame` exactly as the bake's `__mml.frame(i)` does, read back as a PNG and hashed.
 */
function showExact(i: number, settle: boolean): void {
  const n = Math.min(lastFrame(), Math.max(0, Math.round(i)));
  frame = n;
  frameInput.value = String(n);
  scrub.value = String(n);
  const target = exactTarget();
  const seq = ++exactSeq;
  window.clearTimeout(settleTimer);
  shaEl.textContent = '…';
  shaEl.removeAttribute('title');
  delete shaEl.dataset.sha256;
  delete shaEl.dataset.frame;
  el('exact-what').textContent = `frame ${n} · t ${stage.path.frameTime(n).toFixed(3)} s · ${target.width}×${target.height} · pixel ratio 1`;
  settled = settle ? n : -1;
  if (!settle) {
    const { cam } = drawFrame(target, stage, n);
    hud(cam, target.renderer.info.render, exactGl, 'drawing', true);
    settleTimer = window.setTimeout(() => showExact(n, true), 200);
    return;
  }
  const t0 = performance.now();
  const f = renderFrame(target, stage, n);
  const ms = performance.now() - t0;
  const cam = stage.path.cameraAt(f.t);
  hud(cam, { calls: f.drawCalls, triangles: f.triangles }, exactGl, `${ms.toFixed(0)} ms draw + PNG`, true);
  writeUrl();
  sha256Hex(f.png).then(
    (hex) => {
      if (seq !== exactSeq) return;
      shaEl.textContent = hex.slice(0, 16);
      shaEl.title = hex;
      shaEl.dataset.sha256 = hex;
      shaEl.dataset.frame = String(n);
    },
    (err: unknown) => {
      if (seq === exactSeq) shaEl.textContent = err instanceof Error ? err.message : String(err);
    },
  );
}

function commitFrameInput(): void {
  const n = Number(frameInput.value);
  if (frameInput.value === '' || !Number.isFinite(n)) { frameInput.value = String(frame); return; }
  if (Math.round(n) === settled) return;
  showExact(n, true);
}

// -- timeline ------------------------------------------------------------------------------------------------------------------

/** Where a marker sits on the track: its time in flight mode, its frame in exact-frame mode (the scrubber counts frames there). */
const markerX = (m: Marker): number => (mode === 'exact' ? m.frame / lastFrame() : m.x);

function configureScrub(): void {
  if (mode === 'exact') {
    Object.assign(scrub, { min: '0', max: String(lastFrame()), step: '1' });
    scrub.value = String(frame);
    scrub.setAttribute('aria-label', 'Frame');
  } else {
    Object.assign(scrub, { min: '0', max: String(seconds()), step: 'any' });
    scrub.value = String(t);
    scrub.setAttribute('aria-label', 'Flight time');
  }
  spansEl.replaceChildren(...markers.map((m) => {
    const span = document.createElement('i');
    const [a, b] = mode === 'exact' ? [m.frameStart / lastFrame(), m.frameEnd / lastFrame()] : [m.start / seconds(), m.end / seconds()];
    span.style.left = `${a * 100}%`;
    span.style.width = `${Math.max(0.4, (b - a) * 100)}%`;
    return span;
  }));
}

/** Markers sit over their beat, nudged apart only where two would overlap; a tick keeps pointing at the exact spot. */
function layoutMarkers(): void {
  const buttons = [...markersEl.querySelectorAll<HTMLButtonElement>('.marker')];
  if (mode === 'free' || buttons.length === 0) {
    for (const b of buttons) { b.style.left = ''; b.style.removeProperty('--tick'); }
    return;
  }
  const width = markersEl.clientWidth;
  const xs = markers.map((m) => markerX(m) * width);
  const w = buttons.map((b) => b.offsetWidth);
  const gap = 4;
  const left = xs.map((x, k) => Math.min(Math.max(0, x - (w[k] as number) / 2), width - (w[k] as number)));
  for (let k = 1; k < left.length; k += 1) left[k] = Math.max(left[k] as number, (left[k - 1] as number) + (w[k - 1] as number) + gap);
  for (let k = left.length - 1; k >= 0; k -= 1) {
    const limit = k === left.length - 1 ? width - (w[k] as number) : (left[k + 1] as number) - gap - (w[k] as number);
    left[k] = Math.min(left[k] as number, limit);
  }
  buttons.forEach((b, k) => {
    b.style.left = `${left[k]}px`;
    b.style.setProperty('--tick', `${(xs[k] as number) - (left[k] as number)}px`);
  });
}

function goTo(m: Marker): void {
  if (mode === 'flight') {
    t = m.at;
    showTime();
  } else if (mode === 'exact') {
    showExact(m.frame, true);
  } else {
    const rung = stage.path.rungs.find((r) => r.id === m.id);
    const at = rung && { position: add(rung.target, mul(rung.dir, rung.distance)), target: rung.target };
    if (at && mode === 'fly') flyFrom(at);
    else if (at) placeOrbit(at);
  }
}

// -- modes ---------------------------------------------------------------------------------------------------------------------

function setMode(next: Mode): void {
  const prev = mode;
  mode = next;
  app.dataset.mode = next;
  for (const tab of tabs) tab.setAttribute('aria-selected', String(tab.dataset.mode === next));
  for (const node of document.querySelectorAll<HTMLElement>('[data-show]')) node.hidden = !(node.dataset.show ?? '').split(' ').includes(next);
  if (next !== 'flight') setPlaying(false);
  for (const b of markersEl.querySelectorAll<HTMLButtonElement>('.marker')) {
    const m = markers.find((x) => x.id === b.dataset.id) as Marker;
    b.title = next === 'free' ? `Orbit the ${m.id} rung` : next === 'fly' ? `Fly from the ${m.id} rung` : next === 'exact' ? `${m.id}: frame ${m.frame}` : `${m.id}: ${m.at.toFixed(2)} s`;
  }
  liveCanvas.hidden = next === 'exact';
  /** where the hand-flown camera was, for the orbit to start from */
  const flown = fly.rig ? { position: fly.rig.eye, target: fly.rig.pose().look } : null;
  if (prev === 'fly' && next !== 'fly') {
    if (fly.rec) record(false);
    fly.rig = null;
    fly.drag = null;
    delete app.dataset.flyEye;
    delete app.dataset.flyRecS;
  }
  if (next === 'exact') {
    stopLoop();
    if (prev === 'flight') frame = frameAtTime(stage.path, t);
    configureScrub();
    showExact(frame, true);
  } else {
    ensureLive();
    if (prev === 'exact') t = stage.path.frameTime(frame);
    if (next === 'free' && prev !== 'free') {
      placeOrbit(prev === 'fly' && flown ? flown : stage.path.cameraAt(t));
      freeClock = t;
    }
    if (next === 'fly' && prev !== 'fly') {
      // from where the camera is: the orbit's eye in free mode, the flight's anywhere else
      flyFrom(prev === 'free' ? orbitSample() : stage.path.cameraAt(t));
      freeClock = t;
      showFly();
    }
    controls.enabled = next === 'free';
    configureScrub();
    if (next === 'flight') showTime();
    startLoop();
  }
  layoutMarkers();
  writeUrl();
}

function writeUrl(): void {
  const q = new URLSearchParams();
  if (seed !== 1) q.set('seed', String(seed));
  if (mode !== 'flight') q.set('mode', mode);
  if (mode === 'exact') q.set('frame', String(frame));
  if (size !== DEFAULT_SIZE) q.set('size', size);
  if (flight !== DEFAULT_FLIGHT) q.set('flight', flight.id);
  // the scene and layer the editor opened the page for stay in the link, so a reload still saves there
  if (saveTo) {
    q.set('scene', saveTo.scene);
    q.set('layer', saveTo.layer);
  }
  const s = q.toString();
  history.replaceState(null, '', s ? `?${s}` : location.pathname);
}

// -- start ---------------------------------------------------------------------------------------------------------------------

function wire(): void {
  for (const tab of tabs) tab.addEventListener('click', () => setMode(tab.dataset.mode as Mode));
  playBtn.addEventListener('click', togglePlay);
  scrub.addEventListener('input', () => {
    const v = Number(scrub.value);
    if (mode === 'flight') {
      setPlaying(false);
      t = v;
      showTime();
    } else if (mode === 'exact') {
      showExact(v, false);
    }
  });
  scrub.addEventListener('change', () => { if (mode === 'exact') showExact(Number(scrub.value), true); });
  el('prev').addEventListener('click', () => showExact(frame - 1, true));
  el('next').addEventListener('click', () => showExact(frame + 1, true));
  frameInput.max = String(lastFrame());
  frameInput.addEventListener('change', commitFrameInput);
  frameInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') commitFrameInput(); });
  sizeSelect.value = size;
  sizeSelect.addEventListener('change', () => {
    size = Object.hasOwn(SIZES, sizeSelect.value) ? sizeSelect.value : DEFAULT_SIZE;
    showExact(frame, true);
  });
  for (const m of markers) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'marker';
    b.dataset.id = m.id;
    b.textContent = m.id;
    b.addEventListener('click', () => goTo(m));
    markersEl.append(b);
  }
  const setHud = (open: boolean): void => {
    hudToggle.setAttribute('aria-expanded', String(open));
    el('hud-body').hidden = !open;
  };
  setHud(window.matchMedia('(min-width: 721px)').matches);
  hudToggle.addEventListener('click', () => setHud(hudToggle.getAttribute('aria-expanded') !== 'true'));
  el('fly-record').addEventListener('click', () => record(!fly.rec));
  el('fly-save').addEventListener('click', () => void saveFly());
  // a drag with the primary button (one finger on a trackpad) turns the camera while flying by hand; the orbit controls are off then
  liveCanvas.addEventListener('pointerdown', (e) => {
    if (mode !== 'fly' || e.button !== 0) return;
    fly.drag = { id: e.pointerId, x: e.clientX, y: e.clientY };
    liveCanvas.setPointerCapture(e.pointerId);
    e.preventDefault();
  });
  liveCanvas.addEventListener('pointermove', (e) => {
    const d = fly.drag;
    if (!d || d.id !== e.pointerId || !fly.rig) return;
    fly.rig.turn(e.clientX - d.x, e.clientY - d.y);
    d.x = e.clientX;
    d.y = e.clientY;
  });
  const endDrag = (e: PointerEvent): void => {
    if (fly.drag?.id === e.pointerId) fly.drag = null;
  };
  liveCanvas.addEventListener('pointerup', endDrag);
  liveCanvas.addEventListener('pointercancel', endDrag);
  window.addEventListener('keyup', (e) => {
    if (fly.rig?.key(e.code, false)) e.preventDefault();
  });
  window.addEventListener('blur', () => fly.rig?.release());
  window.addEventListener('keydown', (e) => {
    const tag = (e.target as HTMLElement | null)?.tagName ?? '';
    if (['INPUT', 'SELECT', 'TEXTAREA'].includes(tag)) return; // their own keys
    if (mode === 'fly' && !e.ctrlKey && !e.metaKey && !e.altKey) {
      // flying by hand, the flight's keys move the camera and R starts or stops a recording
      if (fly.rig?.key(e.code, true)) {
        e.preventDefault();
        return;
      }
      if (e.code === 'KeyR' && !e.repeat) {
        e.preventDefault();
        record(!fly.rec);
        return;
      }
      if (e.code === 'KeyH' && !e.repeat) {
        // back to the flight's first camera, still flying (a recording goes on: the path jumps there)
        e.preventDefault();
        flyFrom(stage.path.cameraAt(0));
        return;
      }
    }
    if (e.key === ' ' && mode === 'flight' && tag !== 'BUTTON') { // on a button, Space presses it
      e.preventDefault();
      togglePlay();
    } else if (mode === 'exact' && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
      e.preventDefault();
      showExact(frame + (e.key === 'ArrowLeft' ? -1 : 1), true);
    }
  });
  new ResizeObserver(resize).observe(view);
  new ResizeObserver(layoutMarkers).observe(markersEl);
}

function start(): void {
  stage = buildStage(seed, flight);
  markers = timelineMarkers(stage.path);
  el('h-seed').textContent = String(seed);
  el('h-hash').textContent = stage.city.hash;
  wire();
  const asked = params.get('mode') as Mode | null;
  const first: Mode = asked && MODES.includes(asked) ? asked : 'flight';
  const askedFrame = Number(params.get('frame'));
  if (params.has('frame') && Number.isInteger(askedFrame)) frame = Math.min(lastFrame(), Math.max(0, askedFrame));
  t = stage.path.frameTime(frame); // so that entering exact-frame mode from the flight lands on the asked frame
  setMode(first);
  if (first === 'flight' && !asked) togglePlay(); // the first visit plays the flight once
  el('boot').hidden = true;
  app.dataset.ready = '1';
}

// Let the "building" note paint before the city is built (a fraction of a second on a laptop).
requestAnimationFrame(() => setTimeout(() => {
  try {
    start();
  } catch (err) {
    const boot = el('boot');
    boot.hidden = false;
    boot.textContent = `The viewer could not start: ${err instanceof Error ? err.message : String(err)}`;
    throw err;
  }
}, 0));
