/**
 * The viewer: one canvas, a time slider per page, live motion knobs and the gag list with toggles. Every frame is
 * `pickupFrame(params, t)` drawn by `drawPickup`; the knobs only change params.
 *
 * For scripts (the contact sheet): `window.pickup.ready` resolves when the pictures are loaded, and
 * `window.pickup.drawTo(canvas, page, tMs)` draws one frame with the film's params into any canvas.
 */
import { loadPickupAssets } from './assets.ts';
import { FILM_DATA } from './data.ts';
import { drawPickup, type PickupAssets } from './draw.ts';
import { FILM_PARAMS, pickupParams, type PickupParams } from './params.ts';
import { pageMs, pickupFrame } from './scene.ts';
import { bindTimeline } from './timeline.ts';

/** the knobs on the panel: [param, min, max, step]; the rest stay at the film's values */
const KNOBS: [keyof PickupParams & string, number, number, number][] = [
  ['speedPxS', 0, 800, 1],
  ['roadWavePx', 0, 30, 0.5],
  ['roadWaveLenPx', 120, 1920, 10],
  ['bobSinePx', 0, 8, 0.1],
  ['bobSineHz', 0, 4, 0.05],
  ['bobNoisePx', 0, 6, 0.1],
  ['bumpPx', 0, 30, 0.5],
  ['puppetBobYFrac', 0, 0.08, 0.001],
  ['puppetBobHz', 0, 6, 0.05],
  ['puppetWagDeg', 0, 20, 0.5],
  ['puppetShakeHz', 0, 20, 0.5],
  ['hopYFrac', 0, 0.3, 0.005],
  ['hopMs', 60, 1200, 10],
  ['leanInMs', 0, 1200, 10],
  ['leanOutMs', 0, 1200, 10],
  ['propPopInMs', 40, 1200, 10],
  ['propSpringHz', 0.2, 4, 0.05],
  ['bubbleFlowMs', 0, 2000, 10],
  ['bubbleLeadMs', 0, 1000, 10],
  ['stripEnterMs', 40, 1500, 10],
  ['stripOvershootPx', 0, 60, 1],
  ['stripZoom', 0, 0.2, 0.005],
  ['cabinZoomPerS', 0, 0.01, 0.0005],
  ['leadMs', 0, 800, 10],
];

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const film = FILM_PARAMS as unknown as Record<string, number | string | boolean>;
const over: Record<string, number | string | boolean> = {};
let page: 8 | 9 = 8;
let tMs = 0;
let playing = false;
let params: PickupParams = pickupParams({ page });
let dirty = true;
let assets: PickupAssets | null = null;

function rebuild() {
  params = pickupParams({ ...over, page });
  dirty = true;
}

const offSet = () => new Set(String(over.gagsOff ?? '').split(',').filter(Boolean));

/* ── knobs ──────────────────────────────────────────────────────────────────────────────────────────────────── */

function buildKnobs() {
  const box = $('knobs');
  box.textContent = '';
  const freeze = document.createElement('label');
  freeze.className = 'knob check';
  freeze.innerHTML = '<input type="checkbox" id="k-freeze"><span><code>freeze</code> <span class="muted">stop on the freeze gag</span></span>';
  box.append(freeze);
  const fz = freeze.querySelector('input')!;
  fz.checked = Boolean(over.freeze ?? film.freeze);
  fz.addEventListener('change', () => {
    over.freeze = fz.checked;
    rebuild();
  });
  for (const [name, min, max, step] of KNOBS) {
    if (!(name in film)) continue;
    const row = document.createElement('div');
    row.className = 'knob';
    const id = `k-${name}`;
    row.innerHTML = `<label for="${id}">${name}</label><output></output><input id="${id}" type="range">`;
    const input = row.querySelector('input')!;
    const out = row.querySelector('output')!;
    input.min = String(min);
    input.max = String(max);
    input.step = String(step);
    const show = () => {
      const v = Number(over[name] ?? film[name]);
      input.value = String(v);
      out.textContent = String(Number(v.toFixed(4)));
      row.classList.toggle('changed', name in over);
    };
    input.addEventListener('input', () => {
      const v = Number(input.value);
      if (v === film[name]) delete over[name];
      else over[name] = v;
      show();
      rebuild();
    });
    show();
    box.append(row);
  }
}

/* ── gags ───────────────────────────────────────────────────────────────────────────────────────────────────── */

const gagRows = new Map<string, HTMLElement>();

function buildGags() {
  const box = $('gags');
  box.textContent = '';
  gagRows.clear();
  const tl = bindTimeline(FILM_DATA, pickupParams({ page: 8 }));
  const groups: Record<'8' | '9', typeof tl.actions> = { '8': [], '9': [] };
  for (const a of tl.actions) groups[a.fromMs < tl.page9AtMs ? '8' : '9'].push(a);
  for (const pg of ['8', '9'] as const) {
    const h = document.createElement('h3');
    h.textContent = `Scene ${pg}`;
    box.append(h);
    for (const a of groups[pg]) {
      const row = document.createElement('div');
      row.className = 'gag';
      row.dataset.id = a.id;
      const local = a.fromMs - (pg === '9' ? tl.page9AtMs : 0);
      row.innerHTML = `<input type="checkbox" checked aria-label="keep ${a.id}"><button type="button" class="when">${(local / 1000).toFixed(2)}</button><span class="what" title="${a.id} · ${a.kind} · from “${a.fromText ?? a.from}”"></span>`;
      row.querySelector('.what')!.textContent = `${a.id} ${a.label}`;
      const cb = row.querySelector('input')!;
      cb.addEventListener('change', () => {
        const off = offSet();
        if (cb.checked) off.delete(a.id);
        else off.add(a.id);
        if (off.size) over.gagsOff = [...off].join(',');
        else delete over.gagsOff;
        row.classList.toggle('off', !cb.checked);
        $('gag-count').textContent = `${tl.actions.length - off.size} of ${tl.actions.length} on`;
        rebuild();
      });
      row.querySelector('.when')!.addEventListener('click', () => {
        setPage(Number(pg) as 8 | 9);
        seek(local + 1);
      });
      gagRows.set(a.id, row);
      box.append(row);
    }
  }
  $('gag-count').textContent = `${tl.actions.length} of ${tl.actions.length} on`;
}

/* ── time ───────────────────────────────────────────────────────────────────────────────────────────────────── */

function setPage(p: 8 | 9) {
  if (p === page) return;
  page = p;
  for (const b of document.querySelectorAll<HTMLButtonElement>('.pages button')) b.setAttribute('aria-selected', String(Number(b.dataset.page) === p));
  rebuild();
  ($('scrub') as HTMLInputElement).max = String(pageMs(params));
  seek(0);
}

function seek(t: number) {
  tMs = Math.max(0, Math.min(pageMs(params), t));
  dirty = true;
}

function wordAt(t: number): string {
  const w = FILM_DATA.words.pages[page === 9 ? '9' : '8'].words;
  let hit = '';
  for (const x of w) if (x.startMs <= t) hit = x.text;
  return hit;
}

/* ── drawing ────────────────────────────────────────────────────────────────────────────────────────────────── */

const canvas = $('live') as HTMLCanvasElement;
const ctx = canvas.getContext('2d')!;
let lastActive = '';

function fitCanvas() {
  const r = canvas.getBoundingClientRect();
  const w = Math.min(1920, Math.max(320, Math.round(r.width * (window.devicePixelRatio || 1))));
  const h = Math.round((w * 9) / 16);
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
    dirty = true;
  }
}

function draw() {
  if (!assets) return;
  const f = pickupFrame(params, tMs);
  drawPickup(ctx, f, assets, { wheel: { spokes: params.wheelSpokes, inkPx: params.wheelInkPx, lightDeg: params.wheelLightDeg } });
  ($('scrub') as HTMLInputElement).value = String(Math.round(tMs));
  $('clock').textContent = `${(tMs / 1000).toFixed(2)} / ${(pageMs(params) / 1000).toFixed(2)} s`;
  $('word').textContent = wordAt(tMs);
  const act = f.active.join(',');
  if (act !== lastActive) {
    const on = new Set(f.active);
    for (const [id, row] of gagRows) row.classList.toggle('on', on.has(id));
    lastActive = act;
  }
}

let prev = 0;
function loop(now: number) {
  const dt = prev ? now - prev : 0;
  prev = now;
  if (playing) {
    tMs += dt;
    if (tMs > pageMs(params)) tMs = 0;
    dirty = true;
  }
  if (dirty) {
    dirty = false;
    draw();
  }
  requestAnimationFrame(loop);
}

function setPlaying(v: boolean) {
  playing = v;
  $('play').setAttribute('aria-pressed', String(v));
  $('play').setAttribute('aria-label', v ? 'Pause' : 'Play');
}

/* ── wiring ─────────────────────────────────────────────────────────────────────────────────────────────────── */

const ready = (async () => {
  assets = await loadPickupAssets(FILM_PARAMS);
  $('boot').hidden = true;
})();

declare global {
  interface Window {
    pickup: {
      ready: Promise<void>;
      drawTo: (c: HTMLCanvasElement, page: 8 | 9, tMs: number) => Promise<void>;
      /** page and layer time of a gag (by id) or a strip landing (`strip-<n>`), plus `plusMs` */
      at: (id: string, plusMs?: number) => { page: 8 | 9; tMs: number; label: string };
    };
  }
}
window.pickup = {
  ready,
  async drawTo(c, pg, t) {
    await ready;
    drawPickup(c.getContext('2d')!, pickupFrame(pickupParams({ page: pg }), t), assets!);
  },
  at(id, plusMs = 0) {
    const tl = bindTimeline(FILM_DATA, FILM_PARAMS);
    const g = tl.actions.find((a) => a.id === id);
    const s = tl.strips.find((q) => q.id === id);
    if (!g && !s) throw new Error(`no gag or strip "${id}"`);
    const T = (g ? g.fromMs : s!.atMs) + plusMs;
    const pg = T < tl.page9AtMs ? 8 : 9;
    return { page: pg, tMs: T - (pg === 9 ? tl.page9AtMs : 0), label: g ? g.label : `${id} lands` };
  },
};

if (!new URLSearchParams(location.search).has('headless')) {
  buildKnobs();
  buildGags();
  ($('scrub') as HTMLInputElement).max = String(pageMs(params));
  $('scrub').addEventListener('input', (e) => {
    setPlaying(false);
    seek(Number((e.target as HTMLInputElement).value));
  });
  $('play').addEventListener('click', () => setPlaying(!playing));
  $('reset').addEventListener('click', () => {
    for (const k of Object.keys(over)) if (k !== 'gagsOff') delete over[k];
    buildKnobs();
    rebuild();
  });
  for (const b of document.querySelectorAll<HTMLButtonElement>('.pages button')) b.addEventListener('click', () => setPage(Number(b.dataset.page) as 8 | 9));
  window.addEventListener('keydown', (e) => {
    if ((e.target as HTMLElement).tagName === 'INPUT' && (e.target as HTMLInputElement).type !== 'range') return;
    if (e.key === ' ') {
      e.preventDefault();
      setPlaying(!playing);
    } else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      e.preventDefault();
      setPlaying(false);
      seek(tMs + (e.key === 'ArrowRight' ? 1 : -1) * (e.shiftKey ? 1000 : 1000 / 24));
    }
  });
  new ResizeObserver(fitCanvas).observe(canvas);
  ready.then(() => {
    fitCanvas();
    dirty = true;
    requestAnimationFrame(loop);
  }, (err: unknown) => {
    $('boot').textContent = `Could not load the pictures: ${String(err)}`;
  });
}
