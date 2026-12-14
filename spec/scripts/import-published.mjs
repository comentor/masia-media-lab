// Reads the published shots document of the lore film and writes lore-12-published.json: for each of the 12 scenes, the
// layers the film draws as FilmSpec layers on the English cut's clock, and the files they use as artifacts.
//
// Run: node spec/scripts/import-published.mjs [shots.json | https url]   (default: the public document below)
//
// The document is public JSON (https://media.masia.to/landing-video/story/shots.v63.json, 84,390 bytes); every file it names is
// a public https URL, read here with a HEAD request for its size and never stored in this repo. What the film's own player does
// with a scene is re-done here in plain numbers, once, at 30 samples a second, and kept as keys where a straight line between two
// keys would be off by more than about a pixel:
//  - the camera: a window `{ cx, cy, h }` on a wide painted canvas moving `from` -> `to` over the scene's own length, the canvas
//    repeating sideways where it says `wrapX` (one image layer per copy that comes into view);
//  - depth: a layer at depth d sees the camera lag, at the opening window plus (1 - d) of the way the camera has gone;
//  - where a layer sits: `place` in fractions of the opening window, or of the frame (`space: 'screen'`), or in canvas pixels
//    (`space: 'canvas'`); keyed `path`s (with a loop), fades, the book's page states (one layer per page);
//  - time: the English cut plays a scene at max(1, its length / the English page) times its own clock, and a layer with
//    `fit.endMs` runs its own clock faster or slower to end with the page; a clip's rate is the product.
// What it does not do is listed per scene in `gaps` (lore-12-published.json) and in docs/film-parity.md.
import { writeFileSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { LORE_SCENES } from './lore-12-data.mjs';

const DEFAULT_SOURCE = 'https://media.masia.to/landing-video/story/shots.v63.json';
const OUT = new URL('./lore-12-published.json', import.meta.url);
const ASPECT = 16 / 9;
const STEP_MS = 1000 / 30;
const FIT_RATE_MAX = 4;
/** Where a page shows more than one picture, the English cut's ms each starts at (measured on the cut: page 1 turns to the book at 4.77 s, the start of its third sentence plus the frame's 3.1 s offset). */
const FRAME_STARTS = { 1: [0, 4770] };

const round = (x, d) => Math.round(x * 10 ** d) / 10 ** d;
const lerp = (a, b, u) => a + (b - a) * u;
const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
const ease = (kind, p) => (kind === 'inOut' ? 0.5 - 0.5 * Math.cos(Math.PI * p) : kind === 'in' ? 1 - Math.cos((Math.PI / 2) * p) : kind === 'out' ? Math.sin((Math.PI / 2) * p) : p);

async function load(src) {
  if (/^https:\/\//.test(src)) {
    const res = await fetch(src);
    if (!res.ok) throw new Error(`${src}: HTTP ${res.status}`);
    return res.json();
  }
  return JSON.parse(readFileSync(src, 'utf8'));
}

const sizes = new Map();
/** A public file's size from a HEAD request (the document gives it for clips only). */
async function bytesOf(url, known) {
  if (Number.isInteger(known)) return known;
  if (sizes.has(url)) return sizes.get(url);
  const res = await fetch(url, { method: 'HEAD' });
  const n = Number(res.headers.get('content-length'));
  const out = res.ok && Number.isFinite(n) ? n : undefined;
  sizes.set(url, out);
  return out;
}

/** The camera window on the canvas for one key: cover (the default) or contain, clamped to the canvas unless it repeats sideways. */
function cameraRect(k, size, wrapX, fit) {
  const h = Math.min(k.h, size.h);
  if (fit === 'contain') {
    const w = h * ASPECT;
    const lo = Math.min(0, size.w - w), hi = Math.max(0, size.w - w);
    return { x: wrapX ? k.cx - w / 2 : clamp(k.cx - w / 2, lo, hi), y: clamp(k.cy - h / 2, 0, size.h - h), w, h };
  }
  const w = Math.min(h * ASPECT, size.w);
  const hh = w / ASPECT;
  return { x: wrapX ? k.cx - w / 2 : clamp(k.cx - w / 2, 0, size.w - w), y: clamp(k.cy - hh / 2, 0, size.h - hh), w, h: hh };
}

const lerpRect = (a, b, u) => ({ x: lerp(a.x, b.x, u), y: lerp(a.y, b.y, u), w: lerp(a.w, b.w, u), h: lerp(a.h, b.h, u) });

/** One frame of a page resolved on the English clock: its camera, its clock rate and where it starts and ends in the scene. */
function resolveFrame(scene, startMs, endMs) {
  const { canvas } = scene;
  const wrapX = canvas.wrapX === true;
  const from = cameraRect(scene.camera.wide.from, canvas.size, wrapX, scene.camera.fit);
  const to = cameraRect(scene.camera.wide.to, canvas.size, wrapX, scene.camera.fit);
  const life = endMs - startMs;
  const rate = Math.max(1, scene.durationMs / life);
  const sceneEndMs = life * rate;
  const camAt = (tau) => {
    const t = clamp(tau, 0, scene.durationMs);
    const p = scene.durationMs > 0 ? t / scene.durationMs : 1;
    return p >= 1 ? { ...to } : lerpRect(from, to, ease(scene.camera.ease, p));
  };
  return { scene, startMs, endMs, rate, sceneEndMs, from, to, camAt, wrapX, size: canvas.size };
}

const clockRate = (l, f) => (l.fit?.endMs > 0 ? clamp(l.fit.endMs / f.sceneEndMs, 1 / FIT_RATE_MAX, FIT_RATE_MAX) : 1);

function pathAt(path, startMs, t) {
  const k = path.keys;
  if (path.loopMs > 0) t = (((t - startMs) % path.loopMs) + path.loopMs) % path.loopMs;
  const st = (x) => ({ cx: x.cx, cy: x.cy, h: x.h, rot: x.rot ?? 0, alpha: x.alpha ?? 1 });
  if (t <= k[0].ms) return st(k[0]);
  const last = k[k.length - 1];
  if (t >= last.ms) return st(last);
  let i = 0;
  while (k[i + 1].ms < t) i += 1;
  const a = k[i], b = k[i + 1];
  const u = ease(b.ease ?? 'linear', clamp((t - a.ms) / Math.max(1, b.ms - a.ms), 0, 1));
  return { cx: lerp(a.cx, b.cx, u), cy: lerp(a.cy, b.cy, u), h: lerp(a.h, b.h, u), rot: lerp(a.rot ?? 0, b.rot ?? 0, u), alpha: lerp(a.alpha ?? 1, b.alpha ?? 1, u) };
}

/** A piecewise-linear curve through [x, y] points, held at both ends. */
function curve(points, x) {
  if (x <= points[0][0]) return points[0][1];
  for (let i = 1; i < points.length; i += 1) {
    const [x1, y1] = points[i];
    if (x <= x1) {
      const [x0, y0] = points[i - 1];
      return y0 + ((y1 - y0) * (x - x0)) / Math.max(1e-9, x1 - x0);
    }
  }
  return points[points.length - 1][1];
}

// The hologram look of page 6's shards and map: it flickers on, dips and shakes at each glitch, drifts, and flickers off.
const HOLO_IN = [[0, 0], [70, 0.7], [140, 0.15], [230, 0.9], [300, 0.4], [420, 1]];
const HOLO_GLITCH = [[-1, 1], [60, 0.35], [130, 1], [190, 0.6], [260, 1]];
const HOLO_SHAKE = [[-1, 0], [60, 1], [130, -2 / 3], [190, 0], [260, 0]];
const HOLO_OUT = [[0, 1], [80, 0.3], [150, 0.8], [260, 0.15], [340, 0.5], [500, 0]];
function holoAt(fx, l, h, t) {
  if (!fx || fx.preset !== 'holo-flicker') return { dx: 0, dy: 0, scale: 1, alpha: 1 };
  const start = l.startMs ?? 0;
  const end = l.endMs ?? Infinity;
  const outAt = end - 500;
  const glitches = [...(fx.glitchMs ?? [])].sort((a, b) => a - b);
  const driftFrom = glitches.length ? glitches.at(-1) + 260 : start + 420;
  const driftTo = outAt - 100;
  const dy = !Number.isFinite(end) || driftTo <= driftFrom ? 0 : (fx.drift ?? -8 / 470) * h * clamp((t - driftFrom) / (driftTo - driftFrom), 0, 1);
  let alpha = 1, scale = 1, dx = 0;
  if (t - start < 420) { alpha = curve(HOLO_IN, t - start); scale = 0.92 + 0.08 * Math.max(0, (t - start) / 420); }
  for (const g of glitches) {
    const d = t - g;
    if (d >= -1 && d <= 260) { alpha *= curve(HOLO_GLITCH, d); dx += (fx.jitter ?? 6 / 470) * h * curve(HOLO_SHAKE, d); }
  }
  if (Number.isFinite(end) && t >= outAt) { alpha *= curve(HOLO_OUT, t - outAt); scale *= 1 - 0.06 * Math.min(1, (t - outAt) / 500); }
  return { dx, dy, scale, alpha };
}

/**
 * Where a picture layer is at scene-clock ms `tau` (lt = its own clock), as the frame sees it: centre and height in frame
 * fractions, a turn and the opacity its path and fx give it.
 */
function boxAt(f, l, tau, lt) {
  const pl = l.place;
  let h;
  if (l.space === 'canvas') h = pl.h ?? (pl.w ?? 1) / l.aspect;
  else if (l.space === 'screen') h = pl.h ?? ((pl.w ?? 1) * ASPECT) / l.aspect;
  else h = pl.h ?? ((pl.w ?? 1) * f.from.w) / l.aspect / f.from.h;
  let cx = pl.cx, cy = pl.cy, rot = 0, alpha = 1;
  if (l.path) {
    const p = pathAt(l.path, l.startMs ?? 0, lt);
    cx = p.cx; cy = p.cy; h = p.h; rot = p.rot; alpha *= p.alpha;
  }
  const fx = holoAt(l.fx, l, h, lt);
  cx += fx.dx; cy += fx.dy; h *= fx.scale; alpha *= fx.alpha;
  if (l.space === 'screen') return { cx, cy, h, rot, alpha };
  const cam = f.camAt(tau);
  if (l.space === 'canvas') return { cx: (cx - cam.x) / cam.w, cy: (cy - cam.y) / cam.h, h: h / cam.h, rot, alpha };
  // fractions of the opening window -> a rect on the canvas -> seen through a camera that lags by depth
  const win = f.from;
  const rh = h * win.h;
  const rw = rh * l.aspect;
  const rect = { x: win.x + cx * win.w - rw / 2, y: win.y + cy * win.h - rh / 2, w: rw, h: rh };
  const depth = clamp(l.depth ?? 0, 0, 1);
  const lag = depth === 0 ? cam : lerpRect(f.from, cam, 1 - depth);
  return { cx: (rect.x + rect.w / 2 - lag.x) / lag.w, cy: (rect.y + rect.h / 2 - lag.y) / lag.h, h: rect.h / lag.h, rot, alpha };
}

const TOL = { cx: 0.0006, cy: 0.0006, h: 0.0006, rot: 0.25, opacity: 0.02 };
/** Keep a sample only where the straight line between the kept keys around it would miss it by more than TOL. */
function simplify(samples) {
  if (samples.length <= 2) return samples;
  const out = [samples[0]];
  let a = 0;
  for (let b = 2; b < samples.length; b += 1) {
    const A = samples[a], B = samples[b];
    let bad = false;
    for (let i = a + 1; i < b && !bad; i += 1) {
      const S = samples[i];
      const u = (S.tMs - A.tMs) / Math.max(1e-9, B.tMs - A.tMs);
      for (const k of Object.keys(TOL)) if (Math.abs(lerp(A[k], B[k], u) - S[k]) > TOL[k]) { bad = true; break; }
    }
    if (bad) { out.push(samples[b - 1]); a = b - 1; }
  }
  out.push(samples.at(-1));
  return out;
}

/** Place or keys for samples [{ tMs (scene ms), cx, cy, h, rot, opacity }] of a layer that starts at `startMs`. */
function placement(samples, startMs) {
  const keys = simplify(samples).map((s) => ({
    tMs: Math.round(s.tMs - startMs), cx: round(s.cx, 5), cy: round(s.cy, 5), h: round(s.h, 5),
    ...(Math.abs(s.rot) > 0.005 ? { rotDeg: round(s.rot, 2) } : {}), ...(s.opacity < 0.9995 ? { opacity: round(Math.max(0, s.opacity), 3) } : {}),
  }));
  const dedup = keys.filter((k, i) => i === 0 || k.tMs > keys[i - 1].tMs);
  const still = dedup.every((k) => k.cx === dedup[0].cx && k.cy === dedup[0].cy && k.h === dedup[0].h && k.rotDeg === dedup[0].rotDeg && k.opacity === dedup[0].opacity);
  if (still && dedup[0].opacity === undefined) {
    const { cx, cy, h, rotDeg } = dedup[0];
    return { place: { cx, cy, h, ...(rotDeg !== undefined ? { rotDeg } : {}) } };
  }
  return { placeKeys: dedup.length === 1 ? [dedup[0], { ...dedup[0], tMs: 1 }] : dedup };
}

/** Sample a layer over [a, b) scene ms; `at(t)` gives the box or null. Returns the samples where it is on screen. */
function sample(a, b, at) {
  const out = [];
  const n = Math.max(1, Math.ceil((b - a) / STEP_MS));
  for (let i = 0; i <= n; i += 1) {
    const t = i === n ? b - 1 : a + i * STEP_MS;
    if (t < a) continue;
    const box = at(t);
    if (box) out.push({ tMs: t, cx: box.cx, cy: box.cy, h: box.h, rot: box.rot, opacity: box.alpha });
  }
  return out;
}

const onScreen = (box, aspect) => {
  const w = box.h * aspect * (9 / 16);
  return box.cx + w / 2 > 0 && box.cx - w / 2 < 1 && box.cy + box.h / 2 > 0 && box.cy - box.h / 2 < 1;
};

/** The lab layer for one published picture layer of a frame, or several (one per page state), or none when it never shows. */
function pictureLayers(f, l, id, frameIndex) {
  const k = clockRate(l, f);
  const toScene = (lt) => f.startMs + lt / (f.rate * k);
  const a = Math.max(f.startMs, toScene(l.startMs ?? 0));
  const b = Math.min(f.endMs, l.endMs !== undefined ? toScene(l.endMs) : f.endMs);
  if (b - a < 1) return [];
  const tauOf = (t) => (t - f.startMs) * f.rate;
  const states = [{ url: l.url, fromLt: -Infinity }, ...(l.states ?? []).map((s) => ({ url: s.url, fromLt: s.atMs }))];
  const out = [];
  states.forEach((s, i) => {
    const sa = Math.max(a, i === 0 ? a : toScene(s.fromLt));
    const sb = Math.min(b, i + 1 < states.length ? toScene(states[i + 1].fromLt) : b);
    if (sb - sa < 1) return;
    const samples = sample(sa, sb, (t) => boxAt(f, l, tauOf(t), tauOf(t) * k));
    if (samples.length === 0) return;
    const startMs = Math.round(sa);
    const endMs = Math.round(sb);
    const fadeIn = l.fadeInMs ?? l.fadeMs ?? 0;
    const fadeOut = l.endMs !== undefined ? (l.fadeOutMs ?? l.fadeMs ?? 0) : 0;
    out.push({
      id: states.length > 1 ? `${id}.${i + 1}` : id,
      kind: l.kind,
      src: s.url,
      startMs,
      endMs,
      z: 0,
      opacity: l.opacity ?? 1,
      ...(l.alphaFromLuma ? { blend: 'screen' } : {}),
      ...placement(samples, startMs),
      ...(i === 0 && fadeIn > 0 ? { fadeInMs: Math.round(fadeIn / (f.rate * k)) } : {}),
      ...(i === states.length - 1 && fadeOut > 0 ? { fadeOutMs: Math.round(fadeOut / (f.rate * k)) } : {}),
      ...(l.kind === 'video' ? { video: { rate: round((l.rate ?? 1) * f.rate * k, 4) }, audio: { gainDb: 0, muted: true } } : {}),
      frame: frameIndex,
    });
  });
  return out;
}

/** The painted canvas: one image layer per copy that comes into view (a canvas that repeats sideways has several). */
function canvasLayers(f, frameIndex) {
  const { size } = f;
  const tauOf = (t) => (t - f.startMs) * f.rate;
  const copies = f.wrapX ? [-2, -1, 0, 1, 2, 3, 4] : [0];
  const out = [];
  for (const n of copies) {
    const at = (t) => {
      const cam = f.camAt(tauOf(t));
      const box = { cx: (size.w * n + size.w / 2 - cam.x) / cam.w, cy: (size.h / 2 - cam.y) / cam.h, h: size.h / cam.h, rot: 0, alpha: 1 };
      return onScreen(box, size.w / size.h) ? box : null;
    };
    const samples = sample(f.startMs, f.endMs, at);
    if (samples.length === 0) continue;
    const startMs = Math.round(samples[0].tMs);
    const endMs = Math.min(f.endMs, Math.round(samples.at(-1).tMs + STEP_MS));
    out.push({ id: n === 0 ? 'canvas' : n > 0 ? `canvas.r${n}` : `canvas.l${-n}`, kind: 'image', src: f.scene.canvas.url, startMs, endMs, z: 0, opacity: 1, ...placement(samples, startMs), frame: frameIndex });
  }
  return out;
}

// Page 2's highway. The film's painter drives a left-turn jam over it (lane markings, a queue at the stop line, a bolt at the end);
// the lab has no such painter, so the same ships are driven along the same lanes on a plain schedule: a stream down each oncoming
// lane, a queue creeping up to the stop line on each of ours, and at the end our left lane turns off along the exit.
function laneAt(points, u) {
  const segs = [];
  let total = 0;
  for (let i = 1; i < points.length; i += 1) {
    const d = Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]);
    segs.push(d);
    total += d;
  }
  let s = clamp(u, 0, 1) * total;
  for (let i = 0; i < segs.length; i += 1) {
    if (s <= segs[i] || i === segs.length - 1) {
      const v = segs[i] > 0 ? clamp(s / segs[i], 0, 1) : 0;
      const [x0, y0, w0] = points[i], [x1, y1, w1] = points[i + 1];
      return { x: lerp(x0, x1, v), y: lerp(y0, y1, v), w: lerp(w0, w1, v), dx: x1 - x0, dy: y1 - y0 };
    }
    s -= segs[i];
  }
  return null;
}
/** u along a lane where it passes nearest the point (x, y). */
function laneU(points, [x, y]) {
  let best = 0, bestD = Infinity;
  for (let i = 0; i <= 400; i += 1) {
    const p = laneAt(points, i / 400);
    const d = Math.hypot(p.x - x, p.y - y);
    if (d < bestD) { bestD = d; best = i / 400; }
  }
  return best;
}

function highwayLayers(f, l) {
  const road = { w: l.size.w, h: l.size.h };
  const box = (p, turn) => ({ cx: p.x / road.w, cy: p.y / road.h, h: (0.5 * p.w) / road.h, rot: turn, alpha: 1 });
  const out = [{ id: 'road', kind: 'image', src: l.road.url, startMs: f.startMs, endMs: f.endMs, z: 0, opacity: 1, place: { cx: 0.5, cy: 0.5, h: 1 }, frame: 0 }];
  const d = f.endMs - f.startMs;
  const ships = [];
  const lanes = l.lanes;
  // oncoming: far -> near in 6 s each, a ship every 2.6 s, the two lanes out of step
  for (const [lane, phase] of [['oncomingInner', 0], ['oncomingOuter', 1300]]) {
    for (let i = 0; ; i += 1) {
      const t0 = -5200 + phase + i * 2600;
      if (t0 >= d) break;
      ships.push({ lane, at: (t) => ((t - t0) / 6000), from: t0, to: t0 + 6000, oncoming: true });
    }
  }
  // ours: a queue of four a lane creeps up to the stop line by the end of the first sentence; at the last sentence the left lane turns off
  const span = l.play?.spanMs ?? [d / 3, d / 3, d / 3];
  const queueAt = span[0] / f.rate;
  const turnAt = (span[0] + span[1]) / f.rate;
  for (const lane of ['mineLeft', 'mineRight']) {
    const pts = lanes[lane].points;
    const stopU = laneU(pts, lanes[lane].stop);
    for (let q = 0; q < 4; q += 1) {
      const slotU = Math.max(0, stopU - q * 0.085);
      const startU = Math.max(0, slotU - 0.32);
      const go = turnAt + q * 1100;
      ships.push({
        lane, from: 0, to: d, q,
        at: (t) => {
          if (t < queueAt) return lerp(startU, slotU, ease('out', clamp(t / queueAt, 0, 1)));
          if (t < go) return slotU;
          if (lane === 'mineRight') return lerp(slotU, 1, clamp((t - go) / 4200, 0, 1));
          return { exit: clamp((t - go) / 3600, 0, 1), from: slotU, stopU };
        },
      });
    }
  }
  const sprites = l.sprites.map((s) => s.url);
  const facing = (l.plain?.oncoming ?? []).map((s) => s.url);
  let n = 0;
  for (const s of ships) {
    const lanePts = lanes[s.lane].points;
    const src = s.oncoming ? facing[n % facing.length] : sprites[n % sprites.length];
    n += 1;
    const at = (t) => {
      const u = s.at(t);
      if (typeof u === 'number') {
        if (s.oncoming && (u < 0 || u > 1)) return null;
        const p = laneAt(lanePts, u);
        return box(p, 0);
      }
      // a left turn: up to the stop line, then along the exit
      if (u.exit <= 0.25) {
        const p = laneAt(lanePts, lerp(u.from, u.stopU + 0.02, u.exit / 0.25));
        return box(p, -40 * (u.exit / 0.25));
      }
      const p = laneAt(lanes.exit.points, (u.exit - 0.25) / 0.75);
      return box(p, -75);
    };
    const a = Math.max(0, s.from), b = Math.min(d, s.to);
    const samples = sample(f.startMs + a, f.startMs + b, (t) => at(t - f.startMs));
    if (samples.length === 0) continue;
    const startMs = Math.round(samples[0].tMs);
    const endMs = Math.min(f.endMs, Math.round(samples.at(-1).tMs + STEP_MS));
    if (endMs - startMs < 2) continue;
    out.push({ id: `ship-${String(n).padStart(2, '0')}`, kind: 'image', src, startMs, endMs, z: 0, opacity: 1, ...placement(samples, startMs), frame: 0 });
  }
  return out;
}

const TITLE = { image: 'Picture', video: 'Clip' };
const fileId = (url) => url.split('/').pop().replace(/\.[a-z0-9]+$/, '').slice(0, 12);

async function main() {
  const source = process.argv[2] ?? DEFAULT_SOURCE;
  const doc = await load(source);
  if (!Array.isArray(doc.pages) || doc.pages.length !== 12) throw new Error('expected the 12 pages of the lore film');
  const scenes = [];
  for (const [k, page] of doc.pages.entries()) {
    const n = k + 1;
    const id = `s${String(n).padStart(2, '0')}`;
    const pageMs = LORE_SCENES[k].pageMs;
    const frames = page.frames.filter((fr) => fr.scene?.enabled);
    const starts = FRAME_STARTS[n] ?? [0];
    if (starts.length !== frames.length) throw new Error(`page ${n}: ${frames.length} pictures, ${starts.length} start(s) known`);
    const layers = [];
    const gaps = new Set();
    const masks = [];
    const textures = [];
    frames.forEach((fr, i) => {
      const f = resolveFrame(fr.scene, starts[i], i + 1 < starts.length ? starts[i + 1] : pageMs);
      const suffix = frames.length > 1 ? `.f${i + 1}` : '';
      layers.push(...canvasLayers(f, i).map((x) => ({ ...x, id: `${x.id}${suffix}` })));
      if (fr.scene.canvas.stars) textures.push(fr.scene.canvas.stars.url);
      const fx = fr.scene.fx ?? {};
      if (fx.twinkle > 0) gaps.add('the canvas stars twinkle (a shader over the canvas reads a star map)');
      if (fx.drift > 0) gaps.add('the camera wanders a little (fx.drift)');
      if (fx.grain > 0) gaps.add('film grain');
      if (fx.motes) gaps.add('drifting motes of light');
      for (const l of fr.scene.layers ?? []) {
        if (l.kind === 'traffic') {
          layers.push(...highwayLayers(f, l));
          gaps.add('the highway is driven on a plain schedule: the film paints lane markings, arrows and a left-turn jam with Masia at the stop line');
          continue;
        }
        if (l.kind !== 'image' && l.kind !== 'video') { gaps.add(`a ${l.kind} layer (${l.id})`); continue; }
        if (l.lang && l.lang !== 'en') continue; // the English cut shows the English papyrus; the others are listed as artifacts
        layers.push(...pictureLayers(f, l, `${l.id}${suffix}`, i));
        if (l.mask) { masks.push({ url: l.mask.url, of: l.id }); gaps.add(`${l.id}: its mask (the lab draws the whole picture)`); }
        if (l.life) gaps.add(`${l.id}: its breathing (life)`);
        if (l.alphaFromLuma) gaps.add(`${l.id}: black made see-through by a "screen" blend, not by alpha from luma`);
      }
      if (page.live?.length || fr.scene.masia) gaps.add("Masia's live glyph and her stone (the lab has no renderer for them)");
    });
    // the artifacts: every file a layer of this scene draws, the masks and maps the lab does not apply, other languages' clips,
    // Masia's lip timings and the sound effects
    const artifacts = [];
    const seen = new Set();
    const add = async (kind, url, title, note, bytesKnown, artifactId) => {
      if (seen.has(url)) return;
      seen.add(url);
      const bytes = await bytesOf(url, bytesKnown);
      artifacts.push({ id: artifactId ?? `pub.${fileId(url)}`, kind, title, src: url, ...(bytes !== undefined ? { bytes } : {}), note: note ?? 'Published file of the film, read from its public URL (not stored in this repo).' });
    };
    const docLayers = frames.flatMap((fr) => fr.scene.layers ?? []);
    for (const l of layers) {
      const pub = docLayers.find((x) => x.url === l.src);
      const what = l.id.startsWith('canvas') ? 'The painted canvas' : l.id === 'road' ? 'The road' : l.id.startsWith('ship') ? 'A ship of the highway' : `${TITLE[l.kind]}: ${l.id.replace(/\.f\d$/, '')}`;
      await add(l.kind, l.src, what, undefined, pub?.bytes);
    }
    for (const t of textures) await add('texture', t, 'Star map of the canvas', 'The film twinkles the canvas stars through it; the lab does not.');
    for (const m of masks) await add('image', m.url, `Mask of ${m.of}`, 'The film draws the layer through it; the lab draws the whole picture.');
    for (const l of docLayers) if (l.lang && l.lang !== 'en') await add('video', l.url, `Clip: ${l.id} (${l.lang === 'ua' ? 'uk' : l.lang})`, `The ${l.lang === 'de' ? 'German' : 'Ukrainian'} papyrus; the English cut shows the English one.`, l.bytes);
    for (const [i, live] of (page.live ?? []).entries()) {
      for (const [voice, take] of Object.entries(live.lips?.takes ?? {})) {
        const code = voice.match(/\/landing-audio\/([a-z]+)\//)?.[1] ?? 'xx';
        const lang = { en: 'English', ua: 'Ukrainian', de: 'German' }[code] ?? 'one';
        await add('data', take.url, `Masia's lip timing (${lang}, span ${i + 1})`, `Mouth shapes for the ${lang} voice while Masia's ${live.form} is on screen (${Math.round(live.fromMs)}-${Math.round(live.toMs)} ms of the page). The film's renderer draws her from it; the lab has no renderer for her.`, undefined, `lips.${code === 'ua' ? 'uk' : code}.${i + 1}`);
      }
    }
    const sfx = [];
    for (const [i, s] of (page.sfx ?? []).entries()) {
      await add('audio', s.url, `Sound effect ${i + 1}`, 'Published sound effect of the page.');
      sfx.push({ id: `fx${i + 1}`, artifact: `pub.${fileId(s.url)}`, startMs: Math.max(0, Math.round(s.atMs)), gainDb: 0, durMs: s.durMs });
    }
    const transition = frames[0]?.transition;
    scenes.push({
      id, page: n,
      transitionIn: transition === 'dissolve' ? { kind: 'crossfade', ms: 800 } : transition === 'fadeblack' ? { kind: 'dip', ms: 800 } : { kind: 'cut', ms: 0 },
      layers: layers.map(({ frame, ...l }) => l),
      artifacts,
      sfx,
      gaps: [...gaps],
    });
    console.log(`${id}: ${layers.length} layers, ${artifacts.length} artifacts, ${sfx.length} sfx`);
  }
  const out = { source: source === DEFAULT_SOURCE ? source : DEFAULT_SOURCE, scenes };
  writeFileSync(fileURLToPath(OUT), `${JSON.stringify(out, null, 1)}\n`);
  console.log(`-> ${fileURLToPath(OUT)}`);
}

await main();
