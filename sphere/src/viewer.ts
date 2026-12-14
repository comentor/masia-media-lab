/**
 * Browser entry of the viewer. The scene is the bake's (`buildSphere` through `frame.ts`); the viewer adds a renderer for the
 * screen, the knobs as sliders, and three ways to look:
 *   free    orbit, zoom and pan with the mouse (OrbitControls), the parts posed by the sliders and the time
 *   scene   the camera of the scene's own params at layer second t: play, pause, scrub
 *   exact   layer second t drawn by the bake's own `renderAt` on a renderer made by `frameTarget` (fixed size, pixel ratio 1),
 *           with the sha256 of the PNG; on the same GL in the same browser build it is the hash `pnpm render` writes
 * Free and scene mode read the clock only to play; a frame is a function of the params and t, as in the bake.
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { applyTone, frameTarget, glRendererName, renderAt, skinTexture, type FrameTarget } from './frame';
import { FILM_SCENE_IDS, FILM_SCENES, SKIN_IDS, filmParams, sphereParams, type FilmSceneId, type SphereParams, type SphereParamsInput } from './params';
import { poseAt } from './pose';
import { buildSphere, clearOf, sameBuild, type SphereRig } from './scene';
import filmSkinUrl from '../skins/film.jpg';
import contrastSkinUrl from '../skins/contrast.jpg';

type Mode = 'free' | 'scene' | 'exact';
const FPS = 30;
const SIZES: Readonly<Record<string, readonly [number, number]>> = { '1280x720': [1280, 720], '640x360': [640, 360] };
/** The skins that ship with the package, by artifact id; '' draws the bare colour. */
const SKIN_URLS: Readonly<Record<string, string>> = { [SKIN_IDS.film]: filmSkinUrl, [SKIN_IDS.contrast]: contrastSkinUrl };

/** The knobs a slider moves. A slider of a timed knob also stops its ramp (`openAtS` / `ejectAtS` / `hatchAtS` = -1), so it holds. */
const SLIDERS: readonly { knob: keyof SphereParams; min: number; max: number; step: number; stops?: keyof SphereParams }[] = [
  { knob: 'open', min: 0, max: 1, step: 0.01, stops: 'openAtS' },
  { knob: 'eject', min: 0, max: 1, step: 0.01, stops: 'ejectAtS' },
  { knob: 'hatch', min: 0, max: 1, step: 0.01, stops: 'hatchAtS' },
  { knob: 'roll', min: -Math.PI * 2, max: Math.PI * 2, step: 0.01 },
  { knob: 'rollAxis', min: -Math.PI, max: Math.PI, step: 0.01 },
  { knob: 'heat', min: 0, max: 1, step: 0.01 },
  { knob: 'charge', min: 0, max: 1, step: 0.01 },
  { knob: 'secondDist', min: 20, max: 600, step: 1 },
  { knob: 'secondAz', min: -180, max: 180, step: 1 },
  { knob: 'secondEl', min: -60, max: 60, step: 1 },
  { knob: 'secondScale', min: 0.1, max: 3, step: 0.01 },
  { knob: 'secondSpin', min: -180, max: 180, step: 1 },
  { knob: 'secondOpen', min: 0, max: 1, step: 0.01 },
];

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
const frameInput = el<HTMLInputElement>('frame');
const sizeSelect = el<HTMLSelectElement>('size');
const sceneSelect = el<HTMLSelectElement>('scene');
const subjectSelect = el<HTMLSelectElement>('subject');
const skinSelect = el<HTMLSelectElement>('skin');
const secondBox = el<HTMLInputElement>('second');
const secondNestBox = el<HTMLInputElement>('second-nest');
const playBtn = el<HTMLButtonElement>('play');

let mode: Mode = 'scene';
let sceneId: FilmSceneId = 's04';
/** What the user changed against the scene's params. */
let over: SphereParamsInput = {};
let params: SphereParams = filmParams(sceneId);
let t = 0;
let playing = false;
let rig: SphereRig;
const textures = new Map<string, THREE.Texture | null>();

const renderer = new THREE.WebGLRenderer({ canvas: liveCanvas, antialias: true, alpha: true });
renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
applyTone(renderer);
const orbitCam = new THREE.PerspectiveCamera(35, 1, 0.05, 20_000);
const controls = new OrbitControls(orbitCam, liveCanvas);
controls.enableDamping = true;
controls.enabled = false;

async function loadSkin(id: string): Promise<THREE.Texture | null> {
  if (textures.has(id)) return textures.get(id) ?? null;
  const url = SKIN_URLS[id];
  if (!url) { textures.set(id, null); return null; }
  const img = new Image();
  img.src = url;
  await img.decode();
  const tex = skinTexture(img);
  textures.set(id, tex);
  return tex;
}

/** Rebuild the rig only when what it is built from changes (`BUILD_KNOBS`); otherwise only the params move. */
async function setParams(next: SphereParams): Promise<void> {
  const rebuild = !rig || !sameBuild(rig.built, next);
  if (rebuild) {
    rig?.dispose();
    rig = buildSphere(next);
  }
  rig.setSkin(await loadSkin(next.skin));
  params = next;
  syncControls();
  draw();
}

function duration(): number { return FILM_SCENES[sceneId].durS; }

function syncControls(): void {
  subjectSelect.value = params.subject;
  skinSelect.value = SKIN_URLS[params.skin] ? params.skin : '';
  secondBox.checked = params.second;
  secondNestBox.checked = params.secondNest;
  for (const s of SLIDERS) {
    const input = document.getElementById(`k-${s.knob}`) as HTMLInputElement;
    const out = document.getElementById(`o-${s.knob}`) as HTMLOutputElement;
    const v = params[s.knob] as number;
    input.value = String(v);
    out.value = v.toFixed(2);
  }
  scrub.max = String(duration());
  scrub.value = String(t);
  frameInput.max = String(Math.round(duration() * FPS));
  frameInput.value = String(Math.round(t * FPS));
}

function resize(): void {
  const w = view.clientWidth;
  const h = view.clientHeight;
  renderer.setSize(w, h, false);
  orbitCam.aspect = w / Math.max(1, h);
  orbitCam.updateProjectionMatrix();
}

function hud(calls: number, triangles: number, gl: string): void {
  const pose = poseAt(params, t);
  el('h-t').textContent = `${t.toFixed(3)} s`;
  el('h-w').textContent = pose.w.toFixed(3);
  el('h-hash').textContent = rig.geometryHash();
  el('h-tris').textContent = triangles.toLocaleString('en');
  el('h-calls').textContent = String(calls);
  el('h-gl').textContent = gl;
}

let liveGl = '';
function drawLive(): void {
  const aspect = view.clientWidth / Math.max(1, view.clientHeight);
  rig.apply(poseAt(params, t), aspect);
  const { color, alpha } = clearOf(params.bg);
  renderer.setClearColor(color, alpha);
  renderer.render(rig.scene, mode === 'free' ? orbitCam : rig.camera);
  liveGl ||= glRendererName(renderer);
  hud(renderer.info.render.calls, renderer.info.render.triangles, liveGl);
}

// -- exact frame ---------------------------------------------------------------------------------------------------------------
let exact: FrameTarget | null = null;
let exactSeq = 0;
function exactTarget(): FrameTarget {
  const [w, h] = SIZES[sizeSelect.value] ?? [1280, 720];
  if (exact && exact.width === w && exact.height === h) return exact;
  if (exact) { exact.renderer.dispose(); exact.renderer.forceContextLoss(); exact.renderer.domElement.remove(); }
  const canvas = document.createElement('canvas');
  frameBox.replaceChildren(canvas);
  exact = frameTarget(canvas, w, h);
  const gl = glRendererName(exact.renderer);
  el('exact-gl').textContent = /SwiftShader/i.test(gl) ? `GL: ${gl} (software GL, as the render draws by default)` : `GL: ${gl}; the render draws on software GL by default, so hashes match only on the same GL`;
  return exact;
}

async function sha256Hex(dataUrl: string): Promise<string> {
  if (!globalThis.crypto?.subtle) throw new Error('the hash needs https or localhost');
  const bytes = Uint8Array.from(atob(dataUrl.slice(dataUrl.indexOf(',') + 1)), (c) => c.charCodeAt(0));
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (b) => b.toString(16).padStart(2, '0')).join('');
}

function drawExact(): void {
  const target = exactTarget();
  const seq = ++exactSeq;
  const f = renderAt(target, { params, rig }, t);
  el('exact-what').textContent = `${sceneId} · frame ${Math.round(t * FPS)} · t ${t.toFixed(4)} s · ${target.width}×${target.height}`;
  hud(f.drawCalls, f.triangles, glRendererName(target.renderer));
  const shaEl = el('sha');
  shaEl.textContent = '…';
  shaEl.dataset.ready = 'false';
  void sha256Hex(f.png).then((hex) => {
    if (seq !== exactSeq) return;
    shaEl.textContent = hex;
    shaEl.dataset.ready = 'true';
  }, (err: unknown) => { if (seq === exactSeq) shaEl.textContent = err instanceof Error ? err.message : String(err); });
}

function draw(): void {
  if (!rig) return;
  if (mode === 'exact') drawExact();
  else drawLive();
}

// -- controls ------------------------------------------------------------------------------------------------------------------
function setMode(next: Mode): void {
  if (next === 'free' && mode !== 'free') {
    const cam = poseAt(params, t).camera;
    orbitCam.position.set(...cam.position);
    orbitCam.up.set(...cam.up);
    orbitCam.fov = cam.fovDeg;
    controls.target.set(...cam.target);
    orbitCam.updateProjectionMatrix();
    controls.update();
  }
  mode = next;
  app.dataset.mode = mode;
  controls.enabled = mode === 'free';
  liveCanvas.hidden = mode === 'exact';
  frameBox.hidden = mode !== 'exact';
  if (mode === 'exact') playing = false;
  playBtn.textContent = playing ? 'Pause' : 'Play';
  for (const b of document.querySelectorAll<HTMLButtonElement>('.modes [data-mode]')) b.setAttribute('aria-selected', String(b.dataset.mode === mode));
  for (const n of document.querySelectorAll<HTMLElement>('[data-show]')) n.hidden = !(n.dataset.show ?? '').split(' ').includes(mode);
  draw();
}

function setT(next: number): void {
  t = Math.min(duration(), Math.max(0, next));
  scrub.value = String(t);
  frameInput.value = String(Math.round(t * FPS));
  draw();
}

function knob(patch: SphereParamsInput): void {
  over = { ...over, ...patch };
  void setParams(sphereParams({ ...FILM_SCENES[sceneId].params, ...over }));
}

function buildDock(): void {
  for (const id of FILM_SCENE_IDS) sceneSelect.add(new Option(`${id} · ${FILM_SCENES[id].title}`, id));
  sceneSelect.value = sceneId;
  for (const [label, id] of [['film', SKIN_IDS.film], ['contrast', SKIN_IDS.contrast], ['none', '']] as const) skinSelect.add(new Option(label, id));
  const box = el('sliders');
  for (const s of SLIDERS) {
    const label = document.createElement('label');
    label.className = 'field';
    label.innerHTML = `<span class="muted">${s.knob}</span><input id="k-${s.knob}" type="range" min="${s.min}" max="${s.max}" step="${s.step}"><output id="o-${s.knob}"></output>`;
    box.append(label);
    (label.querySelector('input') as HTMLInputElement).addEventListener('input', (e) => {
      const v = Number((e.target as HTMLInputElement).value);
      knob({ [s.knob]: v, ...(s.stops ? { [s.stops]: -1 } : {}) });
    });
  }
  sceneSelect.addEventListener('change', () => {
    sceneId = sceneSelect.value as FilmSceneId;
    over = {};
    t = Math.min(t, duration());
    void setParams(filmParams(sceneId));
  });
  subjectSelect.addEventListener('change', () => knob({ subject: subjectSelect.value as SphereParams['subject'] }));
  skinSelect.addEventListener('change', () => knob({ skin: skinSelect.value || 'none' }));
  secondBox.addEventListener('change', () => knob({ second: secondBox.checked }));
  secondNestBox.addEventListener('change', () => knob({ secondNest: secondNestBox.checked }));
  el('reset').addEventListener('click', () => { over = {}; void setParams(filmParams(sceneId)); });
  scrub.addEventListener('input', () => setT(Number(scrub.value)));
  frameInput.addEventListener('change', () => setT(Number(frameInput.value) / FPS));
  sizeSelect.addEventListener('change', draw);
  playBtn.addEventListener('click', () => {
    if (mode === 'exact') setMode('scene');
    playing = !playing;
    playBtn.textContent = playing ? 'Pause' : 'Play';
  });
  for (const b of document.querySelectorAll<HTMLButtonElement>('.modes [data-mode]')) b.addEventListener('click', () => setMode(b.dataset.mode as Mode));
}

let last = 0;
function tick(now: number): void {
  const dt = last ? (now - last) / 1000 : 0;
  last = now;
  if (playing && mode !== 'exact') {
    t += dt;
    if (t > duration()) t = 0;
    scrub.value = String(t);
    frameInput.value = String(Math.round(t * FPS));
  }
  if (mode === 'free') controls.update();
  if (mode !== 'exact' && rig) drawLive();
  requestAnimationFrame(tick);
}

async function main(): Promise<void> {
  buildDock();
  new ResizeObserver(() => { resize(); draw(); }).observe(view);
  resize();
  await setParams(params);
  setMode('scene');
  el('boot').hidden = true;
  requestAnimationFrame(tick);
}

main().catch((err: unknown) => {
  el('boot').textContent = `The viewer could not start: ${err instanceof Error ? err.message : String(err)}`;
  console.error(err);
});
