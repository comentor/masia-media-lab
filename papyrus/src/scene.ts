/**
 * The frame of the papyrus scene as a pure function of its params and the time t (seconds from the start of the layer).
 *
 * Back to front: the start frame (until its pieces fly off) and the background pieces that sit down in its place → the
 * dandelion's glow → the sheet between the rollers → the fists → the glass puzzle on the sheet, with lit sockets → the letter
 * stones (halo, shadow, the twelve-sided body with its facing letter) → the hallelujah rays, bloom and sparkles.
 * Masia is not drawn here: in the film she is the player's own live layer above the scene.
 *
 * The raster is plain TypeScript on a Uint8ClampedArray, so node and a browser draw the same bytes. The steps:
 * `preparePapyrus` (once per params: tilings, plans, stone layout, glyphs) → `papyrusState` (what moves at t, no pixels) →
 * `renderPapyrus` (the pixels). On t before the first piece flies, the frame is the start frame byte for byte.
 */
import { blank, lattice, windowPieces, type Rgba } from '@masia-media-lab/comic-flip';
import { cross, dot, poseRotate, stoneFromGlb, type StoneShape, type V3 } from './glb.ts';
import {
  dandelionPulse,
  handsAt,
  hallelujahAt,
  mulberry32,
  newPieceAt,
  oldPieceAt,
  papyrusAt,
  phraseLetters,
  puzzlePieceAt,
  puzzlePlan,
  reassemblePlan,
  sheetInner,
  smoothstep,
  stoneAt,
  stoneFaces,
  stoneLayout,
  stonesAppearMs,
  type HandsState,
  type PapyrusState,
  type PieceMove,
  type PuzzlePlan,
  type ReassemblePlan,
  type StoneLayout,
  type StoneState,
} from './motion.ts';
import { parsePapyrusParams, phraseOf, timelineOf, type Lang, type PapyrusParams, type PapyrusParamsInput, type Timeline } from './params.ts';
import { add, edgeDist, glow, grey, hexRgb, hsl, insideConvex, over, pick, ring, type Rgb } from './raster.ts';

/** What the host resolved the artifacts to: pictures decoded to RGBA, data files parsed from JSON, binary files as bytes. */
export interface PapyrusInputs {
  images: Readonly<Record<string, Rgba>>;
  json: Readonly<Record<string, unknown>>;
  bytes: Readonly<Record<string, Uint8Array>>;
}

/** The glyph atlas description (the `glyphs` artifact): a grid of `cell`-px cells, `cols` wide, one character per cell. */
export interface GlyphMap {
  image: string;
  cell: number;
  cols: number;
  chars: string;
  font?: string;
}

/** Letters a stone may show on its other faces, per language. */
export const DECOYS: Readonly<Record<Lang, string>> = {
  en: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ',
  uk: 'АБВГДЕЖЗИКЛМНОПРСТУФХЦЧШЮЯ',
  de: 'ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÜ',
};

/** The sheet picture covers the open sheet plus this much above and below (its glowing torn edges), px. */
export const SHEET_EDGE_PX = 20;
const SPACE: Rgb = [4, 6, 12];
const SEAM_TONE: Rgb = [127, 233, 255];
const GOLD: Rgb = [255, 214, 140];
const WARM: Rgb = [255, 244, 222];

interface Tiling {
  rect: { x: number; y: number; w: number; h: number };
  ids: Int16Array;
  centres: { k: number; cx: number; cy: number }[];
  /** Half the size of a piece's box around its centre, px. */
  reach: number;
}

export interface PreparedPapyrus {
  params: PapyrusParams;
  tl: Timeline;
  start: Rgba;
  background: Rgba;
  sheet: Rgba;
  atlas: Rgba;
  glyphs: GlyphMap;
  shape: StoneShape;
  frame: { w: number; h: number };
  screen: Tiling;
  reassemble: ReassemblePlan[];
  firstPeelMs: number;
  allSeatedMs: number;
  puzzle: Tiling;
  puzzlePlan: PuzzlePlan[];
  layout: StoneLayout;
  /** Each stone's twelve face letters and its light. */
  stones: { faces: string[]; light: Rgb; socket: number }[];
}

function image(inputs: PapyrusInputs, id: string, what: string): Rgba {
  const img = inputs.images[id];
  if (!img) throw new Error(`papyrus: ${what} — artifact "${id}" is not among the scene's images`);
  return img;
}

function tiling(sidePx: number, cx: number, cy: number, rect: Tiling['rect']): Tiling {
  const L = lattice({ sidePx, cx, cy, mirror: false });
  const { pieces, ids } = windowPieces(L, rect);
  return { rect, ids, centres: pieces.map((q) => ({ k: q.k, cx: q.cx, cy: q.cy })), reach: sidePx * 0.62 };
}

/** A lattice whose step by x is `pitch`. */
const sideForPitch = (pitch: number): number => (pitch * 110) / lattice({ sidePx: 110, cx: 0, cy: 0, mirror: false }).stepX;

/** Tilings, plans, stone layout, glyphs; throws with a reason when an artifact is missing or a letter has no glyph. */
export function preparePapyrus(inputs: PapyrusInputs, raw: PapyrusParamsInput | PapyrusParams): PreparedPapyrus {
  const p = parsePapyrusParams(raw);
  const tl = timelineOf(p);
  const start = image(inputs, p.start, 'start frame');
  const frame = { w: start.width, h: start.height };
  const background = image(inputs, p.background, 'background');
  if (background.width !== frame.w || background.height !== frame.h) throw new Error(`papyrus: background is ${background.width}x${background.height}, the start frame ${frame.w}x${frame.h}`);
  const sheet = image(inputs, p.sheet, 'sheet');
  const glyphs = inputs.json[p.glyphs] as GlyphMap | undefined;
  if (!glyphs || typeof glyphs.chars !== 'string' || !(glyphs.cell > 0) || !(glyphs.cols > 0)) throw new Error(`papyrus: glyphs — artifact "${p.glyphs}" is not a glyph map`);
  const atlas = image(inputs, glyphs.image, 'glyph atlas');
  const glb = inputs.bytes[p.stone];
  if (!glb) throw new Error(`papyrus: stone — artifact "${p.stone}" is not among the scene's binary files`);
  const shape = stoneFromGlb(glb);

  const screen = tiling(p['reassemble.sidePx'], p['reassemble.cx'], p['reassemble.cy'], { x: 0, y: 0, w: frame.w, h: frame.h });
  const reassemble = reassemblePlan(screen.centres, p);
  const firstPeelMs = Math.min(...reassemble.map((q) => q.peelAt));
  const allSeatedMs = Math.max(...reassemble.map((q) => Math.max(q.landAt + p['land.ms'] + 420, q.peelAt + p['peel.ms'])));

  const letters = phraseLetters(phraseOf(p), p.lang);
  const missing = [...new Set([...letters.letters, ...DECOYS[p.lang]])].filter((c) => !glyphs.chars.includes(c));
  if (missing.length) throw new Error(`papyrus: the glyph atlas has no ${missing.map((c) => `"${c}"`).join(', ')}`);
  if (letters.letters.length === 0) throw new Error('papyrus: the phrase has no letters');
  const layout = stoneLayout(letters, p, frame);
  const inner = sheetInner(p);
  const rect = { x: Math.floor(inner.x0), y: Math.floor(inner.y0), w: Math.ceil(inner.x1 - inner.x0), h: Math.ceil(inner.y1 - inner.y0) };
  const puzzle = tiling(sideForPitch(layout.pitch), layout.centre.x, layout.centre.y, rect);
  const plan = puzzlePlan(puzzle.centres, tl, p);
  const n = layout.items.length;
  const stones = layout.items.map((it) => {
    const sx = Math.round(it.x - rect.x);
    const sy = Math.round(it.y - rect.y);
    const socket = sx >= 0 && sy >= 0 && sx < rect.w && sy < rect.h ? (puzzle.ids[sy * rect.w + sx] as number) : -1;
    return {
      faces: stoneFaces(it.i, it.ch, letters.letters, DECOYS[p.lang]),
      light: hsl((p['light.hue'] + (n > 1 ? (p['light.span'] * it.i) / (n - 1) : 0)) % 360, p['light.sat'], 0.62),
      socket,
    };
  });
  return { params: p, tl, start, background, sheet, atlas, glyphs, shape, frame, screen, reassemble, firstPeelMs, allSeatedMs, puzzle, puzzlePlan: plan, layout, stones };
}

export interface PapyrusFrameState {
  tMs: number;
  phase: 'start' | 'reassemble' | 'background' | 'rollers' | 'sheet' | 'puzzle' | 'stones' | 'settled';
  pulse: number;
  papyrus: PapyrusState;
  hands: HandsState;
  stones: StoneState[];
  /** Which face of each stone looks at the camera most, and how much of its letter shows (0..1). */
  facing: { face: number; share: number }[];
  hallelujah: number;
}

const pose = (s: StoneState): ((v: V3) => V3) => (v) => poseRotate(v, s.yaw, s.pitch, s.roll);

function facingOf(prep: PreparedPapyrus, s: StoneState): { face: number; share: number } {
  if (!s.visible) return { face: -1, share: 0 };
  const p = prep.params;
  const R = pose(s);
  const shares = prep.shape.faces.map((f) => {
    const z = Math.max(-1, Math.min(1, R(f.n)[2]));
    const deg = (Math.acos(z) * 180) / Math.PI;
    return 1 - smoothstep(p['letter.fullDeg'], p['letter.goneDeg'], deg);
  });
  let best = 0;
  for (let i = 1; i < shares.length; i += 1) if ((shares[i] as number) > (shares[best] as number)) best = i;
  const second = Math.max(...shares.filter((_, i) => i !== best));
  return { face: best, share: Math.max(0, (shares[best] as number) - second) };
}

/** What moves at t (seconds). No pixels. */
export function papyrusState(prep: PreparedPapyrus, tSec: number): PapyrusFrameState {
  const t = tSec * 1000;
  const p = prep.params;
  const tl = prep.tl;
  const pap = papyrusAt(t, tl, p, prep.frame.w);
  const stones = prep.layout.items.map((it) => stoneAt(t, it, prep.layout.items.length, tl, prep.layout.size, p));
  const phase: PapyrusFrameState['phase'] =
    t < prep.firstPeelMs ? 'start'
    : t < prep.allSeatedMs ? 'reassemble'
    : stones.length > 0 && stones.every((s) => s.rest) ? 'settled'
    : t >= stonesAppearMs(tl, p) ? 'stones'
    : t >= tl.puzzleStartMs ? 'puzzle'
    : pap.u > 0 ? 'sheet'
    : pap.alpha > 0 ? 'rollers'
    : 'background';
  return { tMs: t, phase, pulse: dandelionPulse(t, tl, p), papyrus: pap, hands: handsAt(t, tl, p, prep.frame.w), stones, facing: stones.map((s) => facingOf(prep, s)), hallelujah: hallelujahAt(t, p) };
}

/** Draw a moving piece of a tiling: every output pixel maps back through the piece's turn and scale to its source pixel. */
function drawPiece(img: Rgba, T: Tiling, k: number, m: PieceMove, src: Rgba | null, tone: { c: Rgb; a: number; seam: number } | null): void {
  if (m.alpha <= 0 || m.scale <= 0) return;
  const c = T.centres[k] as Tiling['centres'][number];
  const d = img.data as Uint8ClampedArray;
  const ox = c.cx + m.dx;
  const oy = c.cy + m.dy;
  const R = T.reach * m.scale + 2;
  const cs = Math.cos(-m.rot);
  const sn = Math.sin(-m.rot);
  const { x: rx, y: ry, w: rw, h: rh } = T.rect;
  const idAt = (x: number, y: number): number => {
    const xi = Math.floor(x - rx);
    const yi = Math.floor(y - ry);
    return xi < 0 || yi < 0 || xi >= rw || yi >= rh ? -1 : (T.ids[yi * rw + xi] as number);
  };
  for (let y = Math.max(0, Math.floor(oy - R)); y <= Math.min(img.height - 1, Math.ceil(oy + R)); y += 1) {
    for (let x = Math.max(0, Math.floor(ox - R)); x <= Math.min(img.width - 1, Math.ceil(ox + R)); x += 1) {
      const ux = (x + 0.5 - ox) / m.scale;
      const uy = (y + 0.5 - oy) / m.scale;
      const sx = c.cx + ux * cs - uy * sn;
      const sy = c.cy + ux * sn + uy * cs;
      if (idAt(sx, sy) !== k) continue;
      const o = (y * img.width + x) * 4;
      if (src) {
        const s = pick(src, sx, sy);
        if (s >= 0) over(d, o, src.data[s] as number, src.data[s + 1] as number, src.data[s + 2] as number, m.alpha);
      }
      if (tone) {
        over(d, o, tone.c[0], tone.c[1], tone.c[2], tone.a * m.alpha);
        const edge = idAt(sx + 1.5, sy) !== k || idAt(sx - 1.5, sy) !== k || idAt(sx, sy + 1.5) !== k || idAt(sx, sy - 1.5) !== k;
        if (edge) add(d, o, tone.c[0], tone.c[1], tone.c[2], tone.seam * m.alpha);
      }
    }
  }
}

function drawStone(img: Rgba, prep: PreparedPapyrus, i: number, s: StoneState, facing: { face: number; share: number }, hall: number): void {
  if (!s.visible || s.alpha <= 0) return;
  const p = prep.params;
  const d = img.data as Uint8ClampedArray;
  const st = prep.stones[i] as PreparedPapyrus['stones'][number];
  const R = pose(s);
  const body = hexRgb(p['light.body']);
  const L0: V3 = [p['light.dirX'], -p['light.dirY'], 0.75];
  const ll = Math.hypot(L0[0], L0[1], L0[2]);
  const light: V3 = [L0[0] / ll, L0[1] / ll, L0[2] / ll];
  const glowK = p['light.glow'] * (1 + 0.35 * hall);
  const G = prep.glyphs;
  const faces = prep.shape.faces
    .map((f, fi) => {
      const n = R(f.n);
      if (n[2] <= 1e-4) return null;
      const pts = f.pts.map(R);
      const centre = R(f.centre);
      const up = R(f.up);
      const right = cross(up, n);
      const xs = pts.map((q) => s.x + q[0] * s.size);
      const ys = pts.map((q) => s.y - q[1] * s.size);
      const shade = p['light.ambient'] + (1 - p['light.ambient']) * Math.max(0, dot(n, light));
      const ch = fi === facing.face && facing.share > 0 ? (st.faces[fi] as string) : null;
      const gi = ch === null ? -1 : G.chars.indexOf(ch);
      return { n, xs, ys, centre, up, right, shade, inR: f.inR, gi, share: fi === facing.face ? facing.share : 0 };
    })
    .filter((f): f is NonNullable<typeof f> => f !== null);
  const half = s.size / 2 + 1;
  for (let y = Math.max(0, Math.floor(s.y - half)); y <= Math.min(img.height - 1, Math.ceil(s.y + half)); y += 1) {
    for (let x = Math.max(0, Math.floor(s.x - half)); x <= Math.min(img.width - 1, Math.ceil(s.x + half)); x += 1) {
      const X = x + 0.5;
      const Y = y + 0.5;
      const f = faces.find((q) => insideConvex(q.xs, q.ys, X, Y));
      if (!f) continue;
      let r = body[0] * f.shade + st.light[0] * (0.1 + 0.18 * f.share) * glowK;
      let g = body[1] * f.shade + st.light[1] * (0.1 + 0.18 * f.share) * glowK;
      let b = body[2] * f.shade + st.light[2] * (0.1 + 0.18 * f.share) * glowK;
      if (f.gi >= 0) {
        const px = (X - s.x) / s.size;
        const py = -(Y - s.y) / s.size;
        const pz = (dot(f.n, f.centre) - f.n[0] * px - f.n[1] * py) / f.n[2];
        const w: V3 = [px - f.centre[0], py - f.centre[1], pz - f.centre[2]];
        const box = f.inR * p['letter.size'];
        const gu = dot(w, f.right) / box;
        const gv = dot(w, f.up) / box;
        if (Math.abs(gu) < 1 && Math.abs(gv) < 1) {
          const cx0 = (f.gi % G.cols) * G.cell;
          const cy0 = Math.floor(f.gi / G.cols) * G.cell;
          const a = grey(prep.atlas, cx0 + (gu * 0.5 + 0.5) * G.cell, cy0 + (0.5 - gv * 0.5) * G.cell) * f.share * Math.min(1, glowK + 0.1);
          const lr = Math.min(255, st.light[0] * 1.25 + 40);
          const lg = Math.min(255, st.light[1] * 1.25 + 40);
          const lb = Math.min(255, st.light[2] * 1.25 + 40);
          r = r * (1 - a) + lr * a;
          g = g * (1 - a) + lg * a;
          b = b * (1 - a) + lb * a;
        }
      }
      const e = edgeDist(f.xs, f.ys, X, Y);
      if (e < 1.4) {
        const k = 0.55 + 0.45 * (e / 1.4);
        r *= k;
        g *= k;
        b *= k;
      }
      over(d, (y * img.width + x) * 4, r, g, b, s.alpha);
    }
  }
}

/** Draw the frame at t (seconds) into `out` (or a new image of the frame's size). Returns it. */
export function renderPapyrus(prep: PreparedPapyrus, tSec: number, out?: Rgba): Rgba {
  const p = prep.params;
  const { w: W, h: H } = prep.frame;
  const img = out ?? blank(W, H);
  if (img.width !== W || img.height !== H) throw new Error('papyrus: output size differs from the start frame');
  if (!(img.data instanceof Uint8ClampedArray)) throw new Error('papyrus: the output must be a Uint8ClampedArray');
  const d = img.data;
  const t = tSec * 1000;
  const st = papyrusState(prep, tSec);

  // 1. the old frame and the background
  if (t < prep.firstPeelMs) d.set(prep.start.data);
  else if (t >= prep.allSeatedMs) d.set(prep.background.data);
  else {
    const S = prep.screen;
    const olds = prep.reassemble.map((q) => oldPieceAt(t, q, p));
    const news = prep.reassemble.map((q) => newPieceAt(t, q, p));
    const ghost = p['reassemble.ghostAlpha'];
    const sd = prep.start.data;
    const bd = prep.background.data;
    for (let i = 0, n = W * H; i < n; i += 1) {
      const k = S.ids[i] as number;
      const o = i * 4;
      const om = olds[k] as PieceMove;
      const nm = news[k] as PieceMove;
      if (om.phase === 'rest') {
        d[o] = sd[o] as number; d[o + 1] = sd[o + 1] as number; d[o + 2] = sd[o + 2] as number;
      } else if (nm.phase === 'seated') {
        d[o] = bd[o] as number; d[o + 1] = bd[o + 1] as number; d[o + 2] = bd[o + 2] as number;
        if (nm.rim > 0) {
          const x = i % W;
          const y = (i - x) / W;
          const edge = (x > 1 && S.ids[i - 2] !== k) || (x < W - 2 && S.ids[i + 2] !== k) || (y > 1 && S.ids[i - 2 * W] !== k) || (y < H - 2 && S.ids[i + 2 * W] !== k);
          if (edge) add(d, o, 255, 250, 236, nm.rim);
        }
      } else {
        d[o] = SPACE[0] * (1 - ghost) + (bd[o] as number) * ghost;
        d[o + 1] = SPACE[1] * (1 - ghost) + (bd[o + 1] as number) * ghost;
        d[o + 2] = SPACE[2] * (1 - ghost) + (bd[o + 2] as number) * ghost;
      }
    }
    for (const [k, m] of news.entries()) if (m.phase === 'fly') drawPiece(img, S, k, m, prep.background, null);
    for (const [k, m] of olds.entries()) if (m.phase === 'fly') drawPiece(img, S, k, m, prep.start, null);
  }
  if (t >= prep.firstPeelMs) for (let i = 3; i < d.length; i += 4) d[i] = 255;

  // 2. the dandelion's glow
  if (st.pulse > 0) glow(img, p['pulse.cx'], p['pulse.cy'], p['pulse.r'], GOLD, p['pulse.alpha'] * st.pulse);

  // 3. the sheet and the rollers
  const pap = st.papyrus;
  const yT = p['papyrus.yTop'];
  const yB = p['papyrus.yBottom'];
  if (pap.alpha > 0 && pap.u > 0) {
    const sx0 = p['papyrus.xLeftOpen'];
    const sw = p['papyrus.xRightOpen'] - sx0;
    const sy0 = yT - SHEET_EDGE_PX;
    const sh = yB - yT + 2 * SHEET_EDGE_PX;
    const sheet = prep.sheet;
    for (let y = Math.max(0, Math.floor(sy0)); y < Math.min(H, Math.ceil(sy0 + sh)); y += 1) {
      for (let x = Math.max(0, Math.floor(pap.xL)); x < Math.min(W, Math.ceil(pap.xR)); x += 1) {
        const s = pick(sheet, ((x + 0.5 - sx0) / sw) * sheet.width, ((y + 0.5 - sy0) / sh) * sheet.height);
        if (s >= 0) over(d, (y * W + x) * 4, sheet.data[s] as number, sheet.data[s + 1] as number, sheet.data[s + 2] as number, pap.alpha);
      }
    }
  }
  if (pap.alpha > 0) {
    const rc = hexRgb(p['rollers.color']);
    const over0 = p['papyrus.spindleOverPx'];
    for (const ax of [pap.xL, pap.xR]) {
      for (let y = Math.max(0, Math.floor(yT - over0)); y < Math.min(H, Math.ceil(yB + over0)); y += 1) {
        const spindle = y < yT || y >= yB;
        const r = spindle ? Math.max(4, pap.r * 0.28) : pap.r;
        for (let x = Math.max(0, Math.floor(ax - r)); x < Math.min(W, Math.ceil(ax + r)); x += 1) {
          const u = (x + 0.5 - ax) / r;
          if (Math.abs(u) >= 1) continue;
          const shade = 0.35 + 0.65 * Math.sqrt(1 - u * u) + 0.25 * Math.max(0, 1 - Math.abs(u + 0.35) * 4);
          over(d, (y * W + x) * 4, rc[0] * shade, rc[1] * shade, rc[2] * shade, pap.alpha * Math.min(1, (1 - Math.abs(u)) * r));
        }
      }
    }
  }

  // 4. the fists
  const hd = st.hands;
  if (hd.alpha > 0) {
    for (const o of [hd.left, hd.right]) {
      glow(img, o.x, o.y, p['hands.r'] * 1.8, SEAM_TONE, 0.55 * hd.alpha);
      glow(img, o.x, o.y, p['hands.r'] * 0.7, [255, 255, 255], 0.95 * hd.alpha, 'over');
    }
    if (hd.bump) ring(img, (hd.left.x + hd.right.x) / 2, hd.left.y, hd.bump.r, 4, SEAM_TONE, hd.bump.alpha * hd.alpha);
  }

  // 5. the glass puzzle and its sockets
  if (t >= prep.tl.puzzleStartMs) {
    const P = prep.puzzle;
    const moves = prep.puzzlePlan.map((q) => puzzlePieceAt(t, q, p));
    const tone = { c: SEAM_TONE, a: p['puzzle.glass'], seam: p['puzzle.seamAlpha'] };
    const { x: rx, y: ry, w: rw, h: rh } = P.rect;
    for (let y = 0; y < rh; y += 1) {
      for (let x = 0; x < rw; x += 1) {
        const k = P.ids[y * rw + x] as number;
        if ((moves[k] as PieceMove).phase !== 'seated') continue;
        const o = ((ry + y) * W + rx + x) * 4;
        over(d, o, tone.c[0], tone.c[1], tone.c[2], tone.a);
        const i = y * rw + x;
        const edge = (x > 0 && P.ids[i - 1] !== k) || (x < rw - 1 && P.ids[i + 1] !== k) || (y > 0 && P.ids[i - rw] !== k) || (y < rh - 1 && P.ids[i + rw] !== k);
        if (edge) add(d, o, tone.c[0], tone.c[1], tone.c[2], tone.seam);
      }
    }
    for (const [k, m] of moves.entries()) if (m.phase === 'fly') drawPiece(img, P, k, m, null, tone);
    const appear = stonesAppearMs(prep.tl, p);
    const sockA = smoothstep(appear, prep.tl.puzzleStartMs + p['puzzle.waveMs'] + p['puzzle.landMs'], t);
    if (sockA > 0) {
      const pulse = 1 + 0.12 * Math.sin((2 * Math.PI * 0.5 * t) / 1000);
      for (const [i, it] of prep.layout.items.entries()) glow(img, it.x, it.y, prep.layout.pitch * 0.62, (prep.stones[i] as PreparedPapyrus['stones'][number]).light, 0.4 * sockA * pulse);
    }
  }

  // 6. the stones
  const hall = st.hallelujah;
  for (const [i, s] of st.stones.entries()) {
    if (!s.visible) continue;
    const light = (prep.stones[i] as PreparedPapyrus['stones'][number]).light;
    glow(img, s.x, s.y, s.size * 0.85, light, (0.22 + 0.28 * hall) * s.alpha);
    for (let y = Math.floor(s.y + s.size * 0.42 - 15); y <= Math.ceil(s.y + s.size * 0.42 + 15); y += 1) {
      for (let x = Math.floor(s.x - s.size * 0.5); x <= Math.ceil(s.x + s.size * 0.5); x += 1) {
        if (x < 0 || y < 0 || x >= W || y >= H) continue;
        const q = ((x + 0.5 - s.x) / (s.size * 0.5)) ** 2 + ((y + 0.5 - s.y - s.size * 0.42) / 15) ** 2;
        if (q < 1) over(d, (y * W + x) * 4, 0, 0, 0, 0.4 * (1 - q) * s.alpha);
      }
    }
  }
  if (hall > 0) {
    // rays from above the text, under the stones
    const cx = prep.layout.centre.x;
    const fromY = -260;
    const toY = prep.layout.centre.y;
    const n = p['hallelujah.rays'];
    for (let y = 0; y < Math.min(H, toY + prep.layout.size); y += 1) {
      const depth = (y - fromY) / (toY - fromY);
      for (let k = 0; k < n; k += 1) {
        const ang = (n > 1 ? (k / (n - 1) - 0.5) * 0.9 : 0) + 0.05 * Math.sin(t / 1000 + k);
        const xc = cx + Math.tan(ang) * (y - fromY);
        const wR = 18 + 60 * depth;
        for (let x = Math.max(0, Math.floor(xc - wR)); x < Math.min(W, Math.ceil(xc + wR)); x += 1) {
          const u = Math.abs(x + 0.5 - xc) / wR;
          add(d, (y * W + x) * 4, WARM[0], WARM[1], WARM[2], p['hallelujah.rayAlpha'] * hall * (1 - u) * Math.min(1, depth * 1.5));
        }
      }
    }
    glow(img, cx, toY, (p['papyrus.xRightOpen'] - p['papyrus.xLeftOpen']) * 0.31, WARM, 0.09 * hall);
  }
  for (const [i, s] of st.stones.entries()) drawStone(img, prep, i, s, st.facing[i] as { face: number; share: number }, hall);
  if (hall > 0) {
    const rng = mulberry32(404);
    const since = (t - p['settle.lastEndMs']) / 1000;
    for (let k = 0; k < p['hallelujah.sparkles']; k += 1) {
      const x = p['papyrus.xLeftOpen'] + rng() * (p['papyrus.xRightOpen'] - p['papyrus.xLeftOpen']);
      const y0 = yT - 120 + rng() * (yB - yT + 120);
      const r = 0.8 + rng() * 1.6;
      const tw = 0.5 + 0.5 * Math.sin(since * (2 + rng() * 3) + k);
      const y = y0 + since * 55;
      if (y > yB + 40) continue;
      glow(img, x, y, r * 3, WARM, 0.9 * hall * tw);
    }
  }
  return img;
}

/** The last frame of the scene (t = durMs - 1 ms). */
export const lastFrameSec = (prep: PreparedPapyrus): number => (prep.params.durMs - 1) / 1000;

const cache = new WeakMap<PapyrusInputs, Map<string, PreparedPapyrus>>();

/** The frame at t (seconds) for these params: prepared once per (inputs, params), drawn every call. */
export function papyrusFrame(inputs: PapyrusInputs, raw: PapyrusParamsInput, tSec: number, out?: Rgba): Rgba {
  let byParams = cache.get(inputs);
  if (!byParams) { byParams = new Map(); cache.set(inputs, byParams); }
  const p = parsePapyrusParams(raw);
  const key = JSON.stringify(p);
  let prep = byParams.get(key);
  if (!prep) { prep = preparePapyrus(inputs, p); byParams.set(key, prep); }
  return renderPapyrus(prep, tSec, out);
}
