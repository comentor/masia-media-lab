/**
 * Browser entry of the viewer. The city, the flight and the scene are the bake's (`buildStage` in frame.ts); the viewer adds a
 * renderer for the screen and three ways to look:
 *   free    orbit, zoom and pan with mouse or touch (OrbitControls), on requestAnimationFrame
 *   flight  the camera from `flightPath` at t: play, pause, scrub, a marker per beat
 *   exact   frame i drawn by the bake's own `renderFrame`, on a renderer made by the bake's `frameTarget` (fixed size, pixel
 *           ratio 1), with the sha256 of the PNG; on the same GL in the same browser build it is the hash the bake writes for frame i
 * The look (README, "Looks") is a fourth choice that cuts across the three: `?look=vacuum`, or the Look selector. Only beauty changes.
 * Free and flight mode read the clock to move; an exact frame is a function of its index alone, as in the bake.
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { clipPlanes, FOV_DEG, MINI_FLIGHT, type FlightCamera } from './flight';
import { applyLook, buildStage, disposeStage, drawFrame, frameTarget, glRendererName, renderFrame, restyle, type FrameTarget, type Stage } from './frame';
import { DEFAULT_LOOK, isLook, LOOKS, type Look } from './look.mjs';
import { frameAtTime, rungAtDistance, rungName, timelineMarkers, type Marker } from './timeline';
import { add, mul, type Vec3 } from './vec3';

type Mode = 'free' | 'flight' | 'exact';
const MODES: readonly Mode[] = ['free', 'flight', 'exact'];
/** Exact-frame sizes, the bake's default first. */
const SIZES: Readonly<Record<string, readonly [number, number]>> = { '1280x720': [1280, 720], '640x360': [640, 360] };
const DEFAULT_SIZE = '1280x720';
/** Free mode keeps the eye between about a home's width and twice the last rung (the flight spans 57 m to 51 km). */
const MIN_DISTANCE_M = 25;
const MAX_DISTANCE_M = 110_000;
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
const lookSelect = el<HTMLSelectElement>('look');
const shaEl = el('sha');
const hudToggle = el<HTMLButtonElement>('hud-toggle');
const tabs = [...document.querySelectorAll<HTMLButtonElement>('[role="tab"][data-mode]')];

const params = new URLSearchParams(location.search);
const seedParam = Number(params.get('seed'));
const seed = params.has('seed') && Number.isInteger(seedParam) ? seedParam : 1;
let size = Object.hasOwn(SIZES, params.get('size') ?? '') ? (params.get('size') as string) : DEFAULT_SIZE;
const lookParam = params.get('look');
/** How beauty is lit; anything the URL says that is not a look is the default. */
let look: Look = isLook(lookParam) ? lookParam : DEFAULT_LOOK;

let stage: Stage;
let markers: Marker[];
let mode: Mode = 'flight';
/** Flight time, seconds. */
let t = 0;
let playing = false;
/** Exact-frame index. */
let frame = 0;
/** Shader time in free mode: the flight time free mode started from, plus the wall time since. */
let freeClock = 0;

let live: THREE.WebGLRenderer | null = null;
let liveGl = '';
let orbitCam: THREE.PerspectiveCamera;
let controls: OrbitControls;
const liveSize = { w: 1, h: 1 };
let exact: FrameTarget | null = null;
let exactGl = '';

// -- formatting ------------------------------------------------------------------------------------------------------------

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
  applyLook(live, look);
  live.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  liveGl = glRendererName(live);
  orbitCam = new THREE.PerspectiveCamera(FOV_DEG, 1, 0.3, MAX_DISTANCE_M * 4);
  controls = new OrbitControls(orbitCam, liveCanvas);
  Object.assign(controls, {
    enableDamping: true, dampingFactor: 0.08, zoomSpeed: 3, enabled: false,
    minDistance: MIN_DISTANCE_M, maxDistance: MAX_DISTANCE_M, maxTargetRadius: MAX_TARGET_RADIUS_M,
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
  return { position: [p.x, p.y, p.z], target: [q.x, q.y, q.z], up: UP, fovDeg: FOV_DEG, ...clipPlanes(distance), distance, rung: rungAtDistance(stage.path.rungs, distance) };
}

function placeOrbit(cam: { position: Vec3; target: Vec3 }): void {
  orbitCam.position.set(...cam.position);
  orbitCam.up.set(...UP);
  controls.target.set(...cam.target);
  controls.update();
}

function drawLive(forceHud = false): void {
  const renderer = ensureLive();
  const cam = mode === 'free' ? orbitSample() : stage.path.cameraAt(t);
  stage.view.camera.aspect = liveSize.w / liveSize.h;
  stage.view.update(cam, mode === 'free' ? freeClock : t);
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
  if (exact && exact.width === w && exact.height === h && exact.look === look) return exact;
  if (exact) {
    exact.renderer.dispose();
    exact.renderer.forceContextLoss();
    exact.renderer.domElement.remove();
  }
  const canvas = document.createElement('canvas');
  canvas.setAttribute('aria-label', `Frame at ${w}x${h}, drawn as the bake draws it`);
  frameBox.append(canvas);
  exact = frameTarget(canvas, w, h, look);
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
  el('exact-what').textContent = `frame ${n} · t ${stage.path.frameTime(n).toFixed(3)} s · ${target.width}×${target.height} · pixel ratio 1${look === DEFAULT_LOOK ? '' : ` · ${look} look`}`;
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
    if (rung) placeOrbit({ position: add(rung.target, mul(rung.dir, rung.distance)), target: rung.target });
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
    b.title = next === 'free' ? `Orbit the ${m.id} rung` : next === 'exact' ? `${m.id}: frame ${m.frame}` : `${m.id}: ${m.at.toFixed(2)} s`;
  }
  liveCanvas.hidden = next === 'exact';
  if (next === 'exact') {
    stopLoop();
    if (prev === 'flight') frame = frameAtTime(stage.path, t);
    configureScrub();
    showExact(frame, true);
  } else {
    ensureLive();
    if (prev === 'exact') t = stage.path.frameTime(frame);
    if (next === 'free' && prev !== 'free') {
      placeOrbit(stage.path.cameraAt(t));
      freeClock = t;
    }
    controls.enabled = next === 'free';
    configureScrub();
    if (next === 'flight') showTime();
    startLoop();
  }
  layoutMarkers();
  writeUrl();
}

/** Light the scene another way: the city, the rungs and the flight are kept, the scene is built again and the old one released. */
function setLook(next: Look): void {
  lookSelect.value = next;
  el('h-look').textContent = next;
  if (next === look) return;
  look = next;
  const old = stage;
  stage = restyle(stage, look);
  disposeStage(old);
  if (live) applyLook(live, look);
  if (mode === 'exact') showExact(frame, true); // a new renderer of the new look (exactTarget), and the hash of that frame
  else writeUrl();
}

function writeUrl(): void {
  const q = new URLSearchParams();
  if (seed !== 1) q.set('seed', String(seed));
  if (look !== DEFAULT_LOOK) q.set('look', look);
  if (mode !== 'flight') q.set('mode', mode);
  if (mode === 'exact') q.set('frame', String(frame));
  if (size !== DEFAULT_SIZE) q.set('size', size);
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
  lookSelect.replaceChildren(...LOOKS.map((name) => new Option(name[0]!.toUpperCase() + name.slice(1), name)));
  lookSelect.value = look;
  lookSelect.addEventListener('change', () => setLook(isLook(lookSelect.value) ? lookSelect.value : DEFAULT_LOOK));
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
  window.addEventListener('keydown', (e) => {
    const tag = (e.target as HTMLElement | null)?.tagName ?? '';
    if (['INPUT', 'SELECT', 'TEXTAREA'].includes(tag)) return; // their own keys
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
  stage = buildStage(seed, MINI_FLIGHT, look);
  markers = timelineMarkers(stage.path);
  el('h-seed').textContent = String(seed);
  el('h-hash').textContent = stage.city.hash;
  el('h-look').textContent = look;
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
