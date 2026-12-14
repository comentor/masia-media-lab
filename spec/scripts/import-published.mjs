// Reads the published shots document of the lore film and writes lore-12-published.json: for each of the 12 scenes, the
// layers the film draws as FilmSpec layers on the English cut's clock, and the files they use as artifacts.
//
// Run: node spec/scripts/import-published.mjs [shots.json | https url]   (default: the public document below)
//
// The document is public JSON (https://media.masia.to/landing-video/story/shots.v63.json, 84,390 bytes); every file it names is
// a public https URL, read here with a HEAD request for its size (the highway's pictures also with a GET of their first 64
// bytes, for their width and height) and never stored in this repo. What the film's own player does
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
import { HIGHWAY_BALL, HIGHWAY_MASIA_SCALE, highwayAt, highwayBoltFrom, highwayHeading, highwayTimes, highwayWithStopLine, makeHighway } from '../src/highway.ts';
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
      ...(l.alphaFromLuma ? { key: 'luma' } : {}),
      ...(l.mask?.url ? { mask: { src: l.mask.url } } : {}),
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

// Page 2's highway. The film's painter drives a left-turn jam over a road picture: the law is spec/src/highway.ts (one port, which
// the player's `highway` generator draws from as well). Here it is sampled like the other layers: the road picture with its drift,
// the painted marks and the light of her bolt as two `highway` generator layers, and every ball (hers, `masia-ball`; the others,
// `ship-<lane>-<n>`) as an image layer of its picture with keys, one layer per stretch it is in view. The film sorts the balls by
// depth every frame; a layer stack has one order, so the balls are stacked the way they overlap most of the time.

/** A WebP picture's own size from its first bytes (a ranged GET: the film draws the ships in their pictures' proportions). */
async function webpSize(url) {
  const res = await fetch(url, { headers: { Range: 'bytes=0-63' } });
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  const b = new Uint8Array(await res.arrayBuffer());
  const tag = String.fromCharCode(...b.slice(12, 16));
  if (tag === 'VP8X') return { w: 1 + (b[24] | (b[25] << 8) | (b[26] << 16)), h: 1 + (b[27] | (b[28] << 8) | (b[29] << 16)) };
  if (tag === 'VP8 ') return { w: (b[26] | (b[27] << 8)) & 0x3fff, h: (b[28] | (b[29] << 8)) & 0x3fff };
  if (tag === 'VP8L') { const v = b[21] | (b[22] << 8) | (b[23] << 16) | (b[24] << 24); return { w: 1 + (v & 0x3fff), h: 1 + ((v >>> 14) & 0x3fff) }; }
  throw new Error(`${url}: not a WebP picture (${tag})`);
}

/**
 * Where the film lays the road picture, in frame heights: scaled so view.x0..x1 fills the frame's width (or, when that would push
 * row view.y0 above the frame, so the rows below it fit), its bottom on the frame's bottom, sliding by `parallax` of the camera's way.
 */
function roadOf(f, l) {
  const v = l.view?.wide ?? {};
  const x0 = v.x0 ?? 0, x1 = v.x1 ?? l.size.w;
  const k = v.y0 !== undefined ? Math.min(ASPECT / (x1 - x0), 1 / (l.size.h - v.y0)) : ASPECT / (x1 - x0);
  const shift = (tau) => { const cam = f.camAt(tau); return { x: (cam.x - f.from.x) / cam.w, y: (cam.y - f.from.y) / cam.h }; };
  const left = (tau) => -x0 * k - shift(tau).x * ASPECT * (l.parallax ?? 0);
  const top = (tau) => 1 - l.size.h * k - shift(tau).y * (l.parallax ?? 0);
  return { k, left, top, shift };
}

/** A ball's frame box from its road box (road px): centre and height in frame fractions. */
const ballBox = (r, x, y, hPx, tau) => ({ cx: (r.left(tau) + x * r.k) / ASPECT, cy: r.top(tau) + y * r.k, h: hPx * r.k });

/**
 * Stack the balls' stretches (`runs`, each with samples of its road box per time step) the way the film's painter stacks them,
 * as near as one order can: where two overlap, the one further up the road (smaller y) is under, decided by the moments they
 * overlap; then a topological order, the one higher up the road first when nothing else decides (and to break a cycle).
 */
function stackRuns(runs) {
  const meanY = runs.map((r) => r.samples.reduce((s, x) => s + x.y, 0) / r.samples.length);
  const byStep = new Map();
  runs.forEach((r, i) => r.samples.forEach((s) => { if (!byStep.has(s.step)) byStep.set(s.step, []); byStep.get(s.step).push([i, s]); }));
  const under = new Map(); // "a,b" -> moments a is under b
  for (const here of byStep.values()) {
    for (let p = 0; p < here.length; p += 1) {
      for (let q = p + 1; q < here.length; q += 1) {
        const [i, a] = here[p], [j, b] = here[q];
        if (Math.abs(a.x - b.x) >= (a.w + b.w) / 2 || Math.abs(a.y - b.y) >= (a.hPx + b.hPx) / 2) continue;
        const key = a.y <= b.y ? `${i},${j}` : `${j},${i}`;
        under.set(key, (under.get(key) ?? 0) + 1);
      }
    }
  }
  const after = runs.map(() => new Set());
  const indeg = runs.map(() => 0);
  for (const [key, n] of under) {
    const [i, j] = key.split(',').map(Number);
    if (n > (under.get(`${j},${i}`) ?? 0) && !after[i].has(j)) { after[i].add(j); indeg[j] += 1; }
  }
  const order = [];
  const left = new Set(runs.map((_, i) => i));
  const pick = (cands) => cands.reduce((best, i) => (meanY[i] < meanY[best] ? i : best));
  while (left.size) {
    const ready = [...left].filter((i) => indeg[i] === 0);
    const i = pick(ready.length ? ready : [...left]);
    left.delete(i);
    order.push(runs[i]);
    for (const j of after[i]) indeg[j] -= 1;
  }
  return order;
}

async function highwayLayers(f, l) {
  const play = l.play;
  if (f.rate !== 1 || f.startMs !== 0) throw new Error('page 2: the highway is sampled on its own clock from the page start');
  if (f.endMs > f.scene.durationMs) throw new Error('page 2: the highway runs out before the page ends');
  if (f.from.y !== f.to.y) throw new Error('page 2: the highway expects a camera that moves sideways only');
  const T = f.endMs;
  const r = roadOf(f, l);
  const lanes = highwayWithStopLine(l.lanes, l.markings, play.masiaScale ?? HIGHWAY_MASIA_SCALE);
  const h = makeHighway({ ...play, otherSprites: l.sprites.length - 1 }, lanes);
  const times = highwayTimes(h);
  const from = highwayBoltFrom(h);
  const sprites = await Promise.all(l.sprites.map(async (s) => ({ url: s.url, ...(await webpSize(s.url)) })));
  const oncoming = await Promise.all((l.plain?.oncoming ?? []).map(async (s) => ({ url: s.url, ...(await webpSize(s.url)) })));
  const widthK = l.plain?.width ?? 1;
  const pictureOf = (a) => (a.kind === 'masia' ? sprites[0] : a.lane.startsWith('oncoming') && oncoming.length ? oncoming[Math.min(a.sprite, oncoming.length) - 1] : sprites[a.sprite]);

  // the balls, at the film's 30 frames a second
  const tracks = new Map();
  const n = Math.ceil(T / STEP_MS);
  for (let step = 0; step <= n; step += 1) {
    const t = step === n ? T - 1 : step * STEP_MS;
    for (const a of highwayAt(h, t)) {
      const pic = pictureOf(a);
      const w = a.kind === 'masia' ? a.d : a.d * widthK;
      const hPx = (w * pic.h) / pic.w;
      // the film skips a ball it would draw fainter than 0.02 or smaller than 1.2 px (at a 1080-row frame)
      const seen = a.opacity >= 0.02 && a.d * r.k * 1080 >= 1.2;
      if (!tracks.has(a.id)) tracks.set(a.id, { id: a.id, kind: a.kind, pic, runs: [], open: null });
      const tr = tracks.get(a.id);
      if (!seen) { tr.open = null; continue; }
      if (!tr.open) { tr.open = { id: a.id, src: pic.url, samples: [] }; tr.runs.push(tr.open); }
      const box = ballBox(r, a.x, a.y, hPx, t);
      tr.open.samples.push({ step, tMs: t, x: a.x, y: a.y, w, hPx, ...box, rot: a.kind === 'masia' ? 0 : (highwayHeading(h, a) * 180) / Math.PI, opacity: a.opacity });
    }
  }
  const runs = [];
  for (const tr of tracks.values()) {
    tr.runs.forEach((run, i) => {
      const base = tr.kind === 'masia' ? 'masia-ball' : `ship-${tr.id}`;
      runs.push({ ...run, id: i === 0 ? base : `${base}.${i + 1}` });
    });
  }

  const road = sample(0, T, (t) => ({ cx: (r.left(t) + (l.size.w / 2) * r.k) / ASPECT, cy: r.top(t) + (l.size.h / 2) * r.k, h: l.size.h * r.k, rot: 0, alpha: 1 }));
  const m = l.markings;
  const roadParams = { k: round(r.k, 8), left0: round(r.left(0), 6), left1: round(r.left(T), 6), top: round(r.top(0), 6), spanMs: T };
  const out = [
    { id: 'road', kind: 'image', src: l.road.url, startMs: 0, endMs: T, z: 0, opacity: 1, ...placement(road, 0), frame: 0 },
    {
      id: 'marks', kind: 'procedural', generator: 'highway', startMs: 0, endMs: T, z: 0, opacity: 1, frame: 0,
      params: {
        part: 'marks', ...roadParams, focal: m.focal, vanishY: m.vanishY, laneK: m.laneK, axisX0: m.axis.x0, axisK: m.axis.k, axisY0: m.axis.y0,
        stopY: m.stopMineY, line: m.lineThickness, arrowLength: m.arrowLength, arrowFromLine: m.arrowFromLine, yieldFromLine: m.yieldFromLine,
        yieldW: m.yieldSize.w, yieldL: m.yieldSize.l,
      },
    },
  ];
  for (const run of stackRuns(runs)) {
    const startMs = Math.round(run.samples[0].tMs);
    const endMs = Math.min(T, Math.round(run.samples.at(-1).tMs + STEP_MS));
    if (endMs - startMs < 2) continue;
    out.push({ id: run.id, kind: 'image', src: run.src, startMs, endMs, z: 0, opacity: 1, ...placement(run.samples, startMs), frame: 0 });
  }
  const boltStart = Math.floor(times.boltMs);
  out.push({
    id: 'bolt', kind: 'procedural', generator: 'highway', startMs: boltStart, endMs: T, z: 0, opacity: 1, frame: 0,
    params: {
      part: 'bolt', ...roadParams, timeOffsetMs: boltStart, fromX: round(from.x, 2), fromY: round(from.y, 2), ball: round(HIGHWAY_BALL * h.masiaScale * from.w, 2),
      boltMs: round(times.boltMs, 1), boltEndMs: round(times.boltEndMs, 1), resumeMs: round(times.resumeMs, 1),
    },
  });
  // what it was worked out from, kept with the scene so a test can work it out again
  const inputs = { size: l.size, view: l.view?.wide ?? null, parallax: l.parallax ?? 0, lanes: l.lanes, markings: l.markings, play, plainWidth: widthK, sprites, oncoming };
  return { layers: out, inputs };
}

// Masia. The film draws her live over a page: her glyph (on pages 9 to 11 her sphere), her face, her lips on the voice and her
// moods, with a renderer that is not public. How she looks on screen is in the published cut, so the lab shows her as a window
// onto the cut: one video layer a page she is on (`masia`), the cut at the page's own moment, seen through a soft disc around her
// seat. Her span is the page's live slices from the first start to the last end (between slices she stays in her porthole), within
// the page; the live slices' times are the page's ms in the cut (checked on the cut: she appears on page 5 at 12.87 s, on page 9
// at 11.2 s and leaves page 11 at 6.86 s, as the slices say).
/** The published English cut at the rung the editor's film file names (editor/src/footage.ts `cutUrl`; a test holds them equal). */
const CUT_URL = 'https://media.masia.to/landing-video/story/cut-en.2026-11-21c.540p.mp4';
/**
 * How far her disc reaches, in her seat's widths (the seat's `w`, a fraction of the frame's width): out to `r` she is drawn from
 * the cut whole, then fades over `feather`. Measured on the cut: the glyph's half-diagonal is 0.53 of the seat's width (page 1:
 * 0.32 of the frame's height; page 5: 0.15), the sphere's rim 0.54 (pages 9 to 11: 0.18).
 */
const MASIA_DISC = { glyph: { r: 0.53, feather: 0.08 }, sphere: { r: 0.54, feather: 0.06 } };

/** The `masia` layer of a page, or null when she is not on it. `pageStartMs`: where the page starts in the cut. */
function masiaLayer(page, pageStartMs, pageMs) {
  const live = page.live ?? [];
  if (live.length === 0) return null;
  const startMs = Math.max(0, Math.round(Math.min(...live.map((s) => s.fromMs))));
  const endMs = Math.min(pageMs, Math.round(Math.max(...live.map((s) => s.toMs))));
  if (endMs - startMs < 1) return null;
  // the page's own seat for her wins over the slice's
  const seat = page.frames.find((fr) => fr.scene?.enabled && fr.scene.masia?.place)?.scene.masia.place ?? live[0].place;
  const disc = MASIA_DISC[live[0].form === 'sphere' ? 'sphere' : 'glyph'];
  const inHeights = seat.w * ASPECT;
  return {
    id: 'masia', kind: 'video', src: CUT_URL, startMs, endMs, z: 0, opacity: 1, fit: 'cover',
    video: { rate: 1, inMs: pageStartMs + startMs }, audio: { gainDb: 0, muted: true },
    mask: { circle: { cx: round(seat.cx, 4), cy: round(seat.cy, 4), r: round(disc.r * inHeights, 4), feather: round(disc.feather * inHeights, 4) } },
    frame: 0,
  };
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
    let highway = null;
    for (const [i, fr] of frames.entries()) {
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
          const hw = await highwayLayers(f, l);
          layers.push(...hw.layers);
          highway = hw.inputs;
          gaps.add('the highway: the balls are not shaded (the film draws a shadow under the others, a brake glow, a slight motion blur at speed, her settle squash and the queue\'s shrug) and keep one stacking order each (the film re-sorts them by depth every frame); the painted marks are clean (the film wears and softens them)');
          continue;
        }
        if (l.kind !== 'image' && l.kind !== 'video') { gaps.add(`a ${l.kind} layer (${l.id})`); continue; }
        if (l.lang && l.lang !== 'en') continue; // the English cut shows the English papyrus; the others are listed as artifacts
        layers.push(...pictureLayers(f, l, `${l.id}${suffix}`, i));
        if (l.mask) masks.push({ url: l.mask.url, of: l.id });
        if (l.life) gaps.add(`${l.id}: its breathing (life)`);
      }
    }
    const pageStartMs = LORE_SCENES.slice(0, k).reduce((sum, s) => sum + s.pageMs, 0);
    const masia = masiaLayer(page, pageStartMs, pageMs);
    if (masia) {
      layers.push(masia);
      gaps.add("Masia is the published cut seen through a disc around her seat (the film draws her live: her glyph or sphere, face, lips and moods); what the cut shows behind her inside the disc's soft edge comes with her");
    }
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
    if (masia) await add('video', CUT_URL, 'Masia: the published cut', `The film's English cut at 540p. The masia layer shows it through a disc around her seat, from ${masia.video.inMs} ms of the cut; the film draws her live there.`, undefined, 'pub.cut');
    for (const l of layers) {
      if (!l.src) continue; // a generator layer draws without a file
      const pub = docLayers.find((x) => x.url === l.src);
      const what = l.id.startsWith('canvas') ? 'The painted canvas' : l.id === 'road' ? 'The road' : l.id.startsWith('masia-ball') ? 'Masia on the highway (her ball)' : l.id.startsWith('ship') ? 'A ship of the highway' : `${TITLE[l.kind]}: ${l.id.replace(/\.f\d$/, '')}`;
      await add(l.kind, l.src, what, undefined, pub?.bytes);
    }
    for (const t of textures) await add('texture', t, 'Star map of the canvas', 'The film twinkles the canvas stars through it; the lab does not.');
    for (const m of masks) await add('image', m.url, `Mask of ${m.of}`, 'The layer is drawn through it (its brightness is where the layer shows), in the film and in the lab.');
    for (const l of docLayers) if (l.lang && l.lang !== 'en') await add('video', l.url, `Clip: ${l.id} (${l.lang === 'ua' ? 'uk' : l.lang})`, `The ${l.lang === 'de' ? 'German' : 'Ukrainian'} papyrus; the English cut shows the English one.`, l.bytes);
    for (const [i, live] of (page.live ?? []).entries()) {
      for (const [voice, take] of Object.entries(live.lips?.takes ?? {})) {
        const code = voice.match(/\/landing-audio\/([a-z]+)\//)?.[1] ?? 'xx';
        const lang = { en: 'English', ua: 'Ukrainian', de: 'German' }[code] ?? 'one';
        await add('data', take.url, `Masia's lip timing (${lang}, span ${i + 1})`, `Mouth shapes for the ${lang} voice while Masia's ${live.form} is on screen (${Math.round(live.fromMs)}-${Math.round(live.toMs)} ms of the page). The film's renderer draws her from it; the lab shows her from the published cut, mouth and all.`, undefined, `lips.${code === 'ua' ? 'uk' : code}.${i + 1}`);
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
      ...(highway ? { highway } : {}),
    });
    console.log(`${id}: ${layers.length} layers, ${artifacts.length} artifacts, ${sfx.length} sfx`);
  }
  const out = { source: source === DEFAULT_SOURCE ? source : DEFAULT_SOURCE, scenes };
  writeFileSync(fileURLToPath(OUT), `${JSON.stringify(out, null, 1)}\n`);
  console.log(`-> ${fileURLToPath(OUT)}`);
}

await main();
