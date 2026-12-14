/**
 * The frame of the comic-flip scene as a pure function of its params and the time t (seconds from the start of the layer).
 *
 * The picture, back to front: the base image (the page at frame 0 with each panel's "before" pasted into its window) → in each panel that flips, its pieces:
 * a piece that has not started is the base, a piece that has landed is its "after" picture, a piece in the middle of its turn
 * is a card turning over about an axis (the card's face is "before" until the half turn, its back is "after", the table under
 * it is "after" in the card's shadow, a light rim runs along its edge). A piece draws only inside its own island and the window,
 * so it never touches its neighbours, the frames, or Masia's panel. Dead pieces ("after" equals "before") never move.
 *
 * Everything is integer-free floating point arithmetic on the pixels, written once, so node and a browser draw the same bytes.
 * The steps: `prepareComicFlip` (once per params: pieces, which of them live, the wave) → `comicFlipState` (what moves at t)
 * → `renderComicFlip` (the pixels). `comicFlipFrame` does the three with a cache.
 */
import { blank, crop, sampleInto, type Rgba } from './image.ts';
import { distToPolygon, lattice, windowPieces, type Lattice, type Piece } from './lattice.ts';
import { parseLayout, type Layout, type LayoutRect } from './layout.ts';
import { PANEL_IDS, panelParams, parseComicFlipParams, wordsRef, type ComicFlipParams, type ComicFlipParamsInput, type PanelId } from './params.ts';
import { findWord, parseWordTable, type MatchRule } from './words.ts';

/** What the host resolved the artifacts to: pictures decoded to RGBA, data files parsed from JSON. Keyed by artifact id. */
export interface ComicFlipInputs {
  images: Readonly<Record<string, Rgba>>;
  json: Readonly<Record<string, unknown>>;
}

export interface PlannedPiece extends Piece {
  /** Share of the piece's pixels where "before" and "after" differ by more than `diff.levels`. */
  diff: number;
  alive: boolean;
  /** When the piece starts and ends its turn, ms of the scene; null for a dead piece. */
  startMs: number | null;
  endMs: number | null;
}

export interface PlannedPanel {
  id: PanelId;
  window: LayoutRect;
  /** The word the panel flips on, as heard in the table, and when. */
  word: { want: string; heard: string; atMs: number; endMs: number };
  startMs: number;
  endMs: number;
  /** Axis the cards squeeze along, radians; null = each piece along its own ray from the wave centre (`flip.axis` radial). */
  theta: number | null;
  pieces: PlannedPiece[];
  ids: Int16Array;
  after: Rgba;
}

export interface PreparedComicFlip {
  params: ComicFlipParams;
  layout: Layout;
  lattice: Lattice;
  base: Rgba;
  panels: PlannedPanel[];
}

const clamp01 = (u: number): number => Math.min(1, Math.max(0, u));

function image(inputs: ComicFlipInputs, id: string, what: string): Rgba {
  const img = inputs.images[id];
  if (!img) throw new Error(`comic-flip: ${what} — artifact "${id}" is not among the scene's images`);
  return img;
}

function json(inputs: ComicFlipInputs, id: string, what: string): unknown {
  if (!(id in inputs.json)) throw new Error(`comic-flip: ${what} — artifact "${id}" is not among the scene's data files`);
  return inputs.json[id];
}

/** Pieces, which ones turn, and when; throws with a reason when a word is missing or a flip does not fit in the scene. */
export function prepareComicFlip(inputs: ComicFlipInputs, raw: ComicFlipParamsInput | ComicFlipParams): PreparedComicFlip {
  const p = parseComicFlipParams(raw);
  const layout = parseLayout(json(inputs, p.layout, 'layout'));
  const page = image(inputs, p.base, 'base page');
  if (page.width !== layout.frame.w || page.height !== layout.frame.h) {
    throw new Error(`comic-flip: base page is ${page.width}x${page.height}, the layout is ${layout.frame.w}x${layout.frame.h}`);
  }
  // the page with every panel's "before" pasted into its window: a "before" is its own artifact, so it can be edited alone
  const base = blank(page.width, page.height);
  base.data.set(page.data);
  for (const [i, id] of PANEL_IDS.entries()) {
    const win = (layout.panels[i] as Layout['panels'][number]).window;
    const before = image(inputs, panelParams(p, id).before, `"before" of ${id}`);
    if (before.width !== win.w || before.height !== win.h) {
      throw new Error(`comic-flip: "before" of ${id} is ${before.width}x${before.height}, its window is ${win.w}x${win.h}`);
    }
    for (let y = 0; y < win.h; y += 1) base.data.set(before.data.subarray(y * win.w * 4, (y + 1) * win.w * 4), ((win.y + y) * base.width + win.x) * 4);
  }
  const words = parseWordTable(json(inputs, wordsRef(p), `words (${p.lang})`), `words ${p.lang}`);
  const rule: MatchRule = { maxEdits: p['match.maxEdits'], editsFromLen: p['match.editsFromLen'] };
  const L = lattice({ sidePx: p['lattice.sidePx'], cx: p['lattice.cx'], cy: p['lattice.cy'], mirror: p['lattice.mirror'] });
  const span = p['wave.ms'] + p['wave.flipMs'];
  const panels: PlannedPanel[] = [];
  for (const [i, id] of PANEL_IDS.entries()) {
    const k = panelParams(p, id);
    if (!k.on) continue;
    const win = (layout.panels[i] as Layout['panels'][number]).window;
    const after = image(inputs, k.after, `"after" of ${id}`);
    if (after.width !== win.w || after.height !== win.h) {
      throw new Error(`comic-flip: "after" of ${id} is ${after.width}x${after.height}, its window is ${win.w}x${win.h} (an "after" is an edit of the same picture)`);
    }
    const hit = findWord(words, k.word, k.nth, rule, `words ${p.lang} (${id})`);
    const startMs = (p['wave.anchor'] === 'start' ? hit.startMs : hit.startMs - span) + p['wave.offsetMs'];
    const endMs = startMs + span;
    if (startMs < 0 || endMs > p.durMs) throw new Error(`comic-flip: the flip of ${id} on "${k.word}" runs ${startMs}..${endMs} ms, outside the scene 0..${p.durMs} ms`);
    const { pieces, ids } = windowPieces(L, win);
    // which pieces live: the share of their pixels that changed
    const n = new Uint32Array(pieces.length);
    const nd = new Uint32Array(pieces.length);
    const bd = base.data;
    const ad = after.data;
    for (let y = 0; y < win.h; y += 1) {
      for (let x = 0; x < win.w; x += 1) {
        const j = y * win.w + x;
        const kk = ids[j] as number;
        n[kk] = (n[kk] as number) + 1;
        const bi = ((win.y + y) * base.width + win.x + x) * 4;
        const ai = j * 4;
        const m = Math.max(Math.abs((bd[bi] as number) - (ad[ai] as number)), Math.abs((bd[bi + 1] as number) - (ad[ai + 1] as number)), Math.abs((bd[bi + 2] as number) - (ad[ai + 2] as number)));
        if (m > p['diff.levels']) nd[kk] = (nd[kk] as number) + 1;
      }
    }
    const diff = pieces.map((pc) => ((n[pc.k] as number) > 0 ? (nd[pc.k] as number) / (n[pc.k] as number) : 0));
    const alive = pieces.map((pc) => (n[pc.k] as number) > 0 && (diff[pc.k] as number) >= p['diff.frac']);
    // the wave: delay by distance from the wave centre, stretched over wave.ms between the nearest and farthest live piece
    const dist = pieces.map((pc) => Math.hypot(pc.cx - p['wave.cx'], pc.cy - p['wave.cy']));
    const live = pieces.filter((pc) => alive[pc.k]).map((pc) => dist[pc.k] as number);
    const dmin = live.length ? Math.min(...live) : 0;
    const dmax = live.length ? Math.max(...live) : 0;
    const planned = pieces.map((pc) => {
      if (!alive[pc.k]) return { ...pc, diff: diff[pc.k] as number, alive: false, startMs: null, endMs: null };
      let u = dmax > dmin ? ((dist[pc.k] as number) - dmin) / (dmax - dmin) : 0;
      if (p['wave.order'] === 'in') u = 1 - u;
      const s = startMs + p['wave.ms'] * u;
      return { ...pc, diff: diff[pc.k] as number, alive: true, startMs: s, endMs: s + p['wave.flipMs'] };
    });
    const dx = win.x + win.w / 2 - p['wave.cx'];
    const dy = win.y + win.h / 2 - p['wave.cy'];
    const theta = p['flip.axis'] === 'dominant' ? (Math.abs(dx) >= Math.abs(dy) ? 0 : Math.PI / 2) : null;
    panels.push({ id, window: win, word: { want: k.word, heard: hit.text, atMs: hit.startMs, endMs: hit.endMs }, startMs, endMs, theta, pieces: planned, ids, after });
  }
  const twice = panels.find((a, j) => panels.findIndex((b) => b.id === a.id) !== j);
  if (twice) throw new Error(`comic-flip: panel ${twice.id} flips twice`);
  return { params: p, layout, lattice: L, base, panels };
}

export interface PanelState {
  id: PanelId;
  phase: 'before' | 'wave' | 'after';
  /** Turn of every piece, 0..1; null for a dead piece. */
  turn: (number | null)[];
  live: number;
  started: number;
  done: number;
}

export interface ComicFlipState {
  tMs: number;
  panels: PanelState[];
}

/** What moves at t (seconds). No pixels. */
export function comicFlipState(prep: PreparedComicFlip, tSec: number): ComicFlipState {
  const tMs = tSec * 1000;
  const flipMs = prep.params['wave.flipMs'];
  return {
    tMs,
    panels: prep.panels.map((P) => {
      const turn = P.pieces.map((pc) => (pc.startMs === null ? null : clamp01((tMs - pc.startMs) / flipMs)));
      const live = turn.filter((u): u is number => u !== null);
      return {
        id: P.id,
        phase: tMs < P.startMs ? 'before' : tMs >= P.endMs ? 'after' : 'wave',
        turn,
        live: live.length,
        started: live.filter((u) => u > 0).length,
        done: live.filter((u) => u >= 1).length,
      };
    }),
  };
}

function hexRgb(hex: string): [number, number, number] {
  return [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
}

/** Draw the frame at t (seconds) into `out` (or a new image of the frame's size). Returns it. */
export function renderComicFlip(prep: PreparedComicFlip, tSec: number, out?: Rgba): Rgba {
  const { base, params: p } = prep;
  const img = out ?? blank(base.width, base.height);
  if (img.width !== base.width || img.height !== base.height) throw new Error('comic-flip: output size differs from the base page');
  img.data.set(base.data);
  const st = comicFlipState(prep, tSec);
  const od = img.data;
  const W = base.width;
  const edge = hexRgb(p['flip.edgeColor']);
  const half = p['flip.edgeWidthPx'] / 2;
  const s3 = new Float64Array(3);
  for (const [j, P] of prep.panels.entries()) {
    const S = st.panels[j] as PanelState;
    if (S.started === 0) continue;
    const win = P.window;
    const ad = P.after.data;
    // per piece: its turn geometry, worked out once
    const geo = P.pieces.map((pc) => {
      const u = S.turn[pc.k];
      if (u === null || u === undefined || u <= 0 || u >= 1) return null;
      const phi = u * Math.PI;
      const c = Math.cos(phi);
      const s = Math.sin(phi);
      const lift = 1 + p['flip.lift'] * s;
      const th = P.theta ?? Math.atan2(pc.cy - p['wave.cy'], pc.cx - p['wave.cx']);
      return { c, s, sx: Math.max(1e-3, Math.abs(c)) * lift, sy: lift, cos: Math.cos(th), sin: Math.sin(th), edgeA: p['flip.edgeAlpha'] * (1 - Math.abs(c)) ** 3 };
    });
    for (let y = 0; y < win.h; y += 1) {
      for (let x = 0; x < win.w; x += 1) {
        const wi = y * win.w + x;
        const k = P.ids[wi] as number;
        const u = S.turn[k];
        if (u === null || u === undefined || u <= 0) continue;
        const oi = ((win.y + y) * W + win.x + x) * 4;
        const ai = wi * 4;
        if (u >= 1) {
          od[oi] = ad[ai] as number;
          od[oi + 1] = ad[ai + 1] as number;
          od[oi + 2] = ad[ai + 2] as number;
          continue;
        }
        const g = geo[k]!;
        const pc = P.pieces[k] as PlannedPiece;
        const X = win.x + x + 0.5;
        const Y = win.y + y + 0.5;
        // the point of the flat card that lands here: undo rotate(th) scale(sx, sy) rotate(-th) about the piece centre
        const ux = X - pc.cx;
        const uy = Y - pc.cy;
        const a = (ux * g.cos + uy * g.sin) / g.sx;
        const b = (-ux * g.sin + uy * g.cos) / g.sy;
        const qx = pc.cx + a * g.cos - b * g.sin;
        const qy = pc.cy + a * g.sin + b * g.cos;
        let r: number;
        let gg: number;
        let bb: number;
        if (qx >= win.x && qx < win.x + win.w && qy >= win.y && qy < win.y + win.h) {
          if (g.c >= 0) sampleInto(base, qx, qy, s3);
          else sampleInto(P.after, qx - win.x, qy - win.y, s3);
          r = s3[0] as number;
          gg = s3[1] as number;
          bb = s3[2] as number;
          if (g.c < 0) {
            const l = p['flip.backLight'] * g.s;
            r = r * (1 - l) + 255 * l;
            gg = gg * (1 - l) + 255 * l;
            bb = bb * (1 - l) + 255 * l;
          }
        } else {
          // the table: "after" in the card's shadow
          const sh = 1 - p['flip.shadowAlpha'] * g.s;
          r = (ad[ai] as number) * sh;
          gg = (ad[ai + 1] as number) * sh;
          bb = (ad[ai + 2] as number) * sh;
        }
        if (g.edgeA > 0.004 && half > 0) {
          const d = distToPolygon(pc.pts, qx, qy);
          const cover = clamp01(half + 0.5 - d);
          if (cover > 0) {
            const e = g.edgeA * cover;
            r = r * (1 - e) + (edge[0] as number) * e;
            gg = gg * (1 - e) + (edge[1] as number) * e;
            bb = bb * (1 - e) + (edge[2] as number) * e;
          }
        }
        od[oi] = Math.round(r);
        od[oi + 1] = Math.round(gg);
        od[oi + 2] = Math.round(bb);
      }
    }
  }
  // the base is opaque; keep alpha whole even if a host hands in an output with garbage in it
  for (let i = 3; i < od.length; i += 4) od[i] = 255;
  return img;
}

/** The last frame of the scene (t = durMs - 1 ms): every enabled flip done. The next scene starts from it. */
export const lastFrameSec = (prep: PreparedComicFlip): number => (prep.params.durMs - 1) / 1000;

const cache = new WeakMap<ComicFlipInputs, Map<string, PreparedComicFlip>>();

/** The frame at t (seconds) for these params: prepared once per (inputs, params), drawn every call. */
export function comicFlipFrame(inputs: ComicFlipInputs, raw: ComicFlipParamsInput, tSec: number, out?: Rgba): Rgba {
  let byParams = cache.get(inputs);
  if (!byParams) { byParams = new Map(); cache.set(inputs, byParams); }
  const p = parseComicFlipParams(raw);
  const key = JSON.stringify(p);
  let prep = byParams.get(key);
  if (!prep) { prep = prepareComicFlip(inputs, p); byParams.set(key, prep); }
  return renderComicFlip(prep, tSec, out);
}

/**
 * The pieces as a picture (the `pieces` artifact): black outside the panel windows; inside, every piece in its own colour, a
 * piece that never turns at a third of it. A function of the layout, the lattice and the diff knobs, so the engine never reads
 * the file: it is there to look at, and a test checks the file against what the defaults give.
 */
export function piecesMask(prep: PreparedComicFlip): Rgba {
  const out = blank(prep.base.width, prep.base.height);
  const d = out.data;
  for (let i = 3; i < d.length; i += 4) d[i] = 255;
  for (const [j, P] of prep.panels.entries()) {
    const win = P.window;
    for (let y = 0; y < win.h; y += 1) {
      for (let x = 0; x < win.w; x += 1) {
        const pc = P.pieces[P.ids[y * win.w + x] as number] as PlannedPiece;
        // a colour per piece: golden-angle hue, two lightness steps so neighbours differ
        const h = ((pc.k * 137.508 + j * 51) % 360) / 60;
        const l = pc.k % 2 ? 0.62 : 0.85;
        const f = (n: number): number => {
          const k = (n + h) % 6;
          return l * (1 - 0.6 * Math.max(0, Math.min(k, 4 - k, 1)));
        };
        const dim = pc.alive ? 1 : 1 / 3;
        const o = ((win.y + y) * out.width + win.x + x) * 4;
        d[o] = Math.round(255 * f(5) * dim);
        d[o + 1] = Math.round(255 * f(3) * dim);
        d[o + 2] = Math.round(255 * f(1) * dim);
      }
    }
  }
  return out;
}

/** The window of a panel cut out of a frame (contact sheets, tests). */
export const panelCrop = (frame: Rgba, r: LayoutRect): Rgba => crop(frame, r.x, r.y, r.w, r.h);
