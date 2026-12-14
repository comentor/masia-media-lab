/**
 * How things move in the papyrus scene: pure functions of the params and the time t (ms of the scene) that return positions,
 * turns and strengths, never pixels. `scene.ts` draws what these return; the viewer draws the same state with WebGL-free canvas.
 * Randomness comes from mulberry32 seeded by counts, so one set of params gives one plan on every machine.
 */
import type { PapyrusParams, Timeline } from './params.ts';

export const TAU = Math.PI * 2;
export const clamp01 = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x);
export const lerp = (a: number, b: number, k: number): number => a + (b - a) * k;
export const smoothstep = (a: number, b: number, x: number): number => {
  const u = clamp01((x - a) / (b - a));
  return u * u * (3 - 2 * u);
};
export const easeInCubic = (u: number): number => u * u * u;
export const easeOutCubic = (u: number): number => 1 - (1 - u) ** 3;
export const easeInOutCubic = (u: number): number => (u < 0.5 ? 4 * u * u * u : 1 - (-2 * u + 2) ** 3 / 2);

/** Seeded generator (mulberry32): one seed, one sequence, on any machine. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* ── 1. the old frame comes apart, the background sits down ─────────────────────────────────── */

export interface PieceCentre {
  k: number;
  cx: number;
  cy: number;
}

export interface ReassemblePlan {
  k: number;
  u: number;
  peelAt: number;
  dirX: number;
  dirY: number;
  flyPx: number;
  spin: number;
  landAt: number;
  fromX: number;
  fromY: number;
  landSpin: number;
}

/** When each old piece flies off and where to, when each background piece lands and from where. Nearest the centre first. */
export function reassemblePlan(pieces: readonly PieceCentre[], p: PapyrusParams): ReassemblePlan[] {
  const cx = p['reassemble.cx'];
  const cy = p['reassemble.cy'];
  const rng = mulberry32(pieces.length * 2654435761);
  const ds = pieces.map((q) => Math.hypot(q.cx - cx, q.cy - cy));
  const dmin = Math.min(...ds);
  const dmax = Math.max(...ds);
  return pieces.map((q, i) => {
    const u = dmax > dmin ? ((ds[i] as number) - dmin) / (dmax - dmin) : 0;
    const uj = clamp01(u + (rng() - 0.5) * 0.1);
    const ang = Math.atan2(q.cy - cy, q.cx - cx) + (rng() - 0.5) * 0.9;
    const fa = rng() * TAU;
    const fly = lerp(p['peel.flyMinPx'], p['peel.flyMaxPx'], rng());
    const spin = (rng() * 2 - 1) * p['peel.spinRad'];
    const fromR1 = lerp(p['land.fromMinPx'], p['land.fromMaxPx'], rng());
    const fromR2 = lerp(p['land.fromMinPx'], p['land.fromMaxPx'], rng());
    return {
      k: q.k,
      u,
      peelAt: p['peel.startMs'] + uj * p['peel.waveMs'],
      dirX: Math.cos(ang),
      dirY: Math.sin(ang),
      flyPx: fly,
      spin,
      landAt: p['land.startMs'] + uj * p['land.waveMs'],
      fromX: Math.cos(fa) * fromR1,
      fromY: Math.sin(fa) * fromR2,
      landSpin: (rng() * 2 - 1) * p['land.spinRad'],
    };
  });
}

export interface PieceMove {
  phase: 'rest' | 'fly' | 'gone' | 'wait' | 'seated';
  dx: number;
  dy: number;
  rot: number;
  scale: number;
  alpha: number;
  /** Light rim of a piece that just sat down, 0..1. */
  rim: number;
}

/** An old piece at t: on its place, flying off, or gone. */
export function oldPieceAt(t: number, plan: ReassemblePlan, p: PapyrusParams): PieceMove {
  if (t < plan.peelAt) return { phase: 'rest', dx: 0, dy: 0, rot: 0, scale: 1, alpha: 1, rim: 0 };
  const u = clamp01((t - plan.peelAt) / p['peel.ms']);
  if (u >= 1) return { phase: 'gone', dx: 0, dy: 0, rot: 0, scale: 1, alpha: 0, rim: 0 };
  const e = easeInCubic(u);
  return {
    phase: 'fly',
    dx: plan.dirX * plan.flyPx * e,
    dy: plan.dirY * plan.flyPx * e - 10 * Math.sin(Math.PI * Math.min(1, u * 1.6)),
    rot: plan.spin * e,
    scale: 1 + 0.14 * Math.sin(Math.PI * Math.min(1, u * 1.3)) - 0.35 * e,
    alpha: 1 - smoothstep(0.5, 1, u),
    rim: 0,
  };
}

const RIM_MS = 420;
const RIM_ALPHA = 0.7;
const OVERSHOOT = 0.06;

/** A background piece at t: not there yet, flying in, or seated (with a short light rim). */
export function newPieceAt(t: number, plan: ReassemblePlan, p: PapyrusParams): PieceMove {
  if (t < plan.landAt) return { phase: 'wait', dx: 0, dy: 0, rot: 0, scale: 1, alpha: 0, rim: 0 };
  const u = clamp01((t - plan.landAt) / p['land.ms']);
  if (u >= 1) {
    const since = t - plan.landAt - p['land.ms'];
    return { phase: 'seated', dx: 0, dy: 0, rot: 0, scale: 1, alpha: 1, rim: since < RIM_MS ? RIM_ALPHA * (1 - since / RIM_MS) : 0 };
  }
  const k = 1 - easeOutCubic(u);
  return {
    phase: 'fly',
    dx: plan.fromX * k,
    dy: plan.fromY * k,
    rot: plan.landSpin * k,
    scale: 1 + OVERSHOOT * Math.sin(Math.PI * u) * (1 - u) * 2 - 0.25 * k,
    alpha: smoothstep(0, 0.28, u),
    rim: 0,
  };
}

/** The dandelion's glow on the narration's word: 0..1..0. */
export function dandelionPulse(t: number, tl: Timeline, p: PapyrusParams): number {
  const u = (t - tl.pulseMs) / p['pulse.ms'];
  return u <= 0 || u >= 1 ? 0 : Math.sin(Math.PI * u) ** 2;
}

/* ── 2. rollers, sheet, hands ───────────────────────────────────────────────────────────────── */

export interface PapyrusState {
  /** How far the sheet is open, 0..1. */
  u: number;
  /** Roller axes, px. */
  xL: number;
  xR: number;
  /** Roller radius, px. */
  r: number;
  alpha: number;
}

export function papyrusAt(t: number, tl: Timeline, p: PapyrusParams, frameW: number): PapyrusState {
  const r0 = p['papyrus.r0'];
  const u = easeInOutCubic(clamp01((t - tl.spreadFromMs) / (tl.spreadToMs - tl.spreadFromMs)));
  const cx = frameW / 2;
  return {
    u,
    xL: lerp(cx - r0, p['papyrus.xLeftOpen'], u),
    xR: lerp(cx + r0, p['papyrus.xRightOpen'], u),
    r: lerp(r0, p['papyrus.r1'], u),
    alpha: smoothstep(p['rollers.appearMs'], p['rollers.appearMs'] + p['rollers.appearDurMs'], t),
  };
}

/** The open sheet's inner field (where the puzzle and the stones lie). */
export function sheetInner(p: PapyrusParams): { x0: number; x1: number; y0: number; y1: number } {
  const m = p['papyrus.marginPx'] + p['papyrus.r1'];
  return { x0: p['papyrus.xLeftOpen'] + m, x1: p['papyrus.xRightOpen'] - m, y0: p['papyrus.yTop'] + p['papyrus.marginPx'], y1: p['papyrus.yBottom'] - p['papyrus.marginPx'] };
}

export interface HandsState {
  alpha: number;
  left: { x: number; y: number };
  right: { x: number; y: number };
  bump: { r: number; alpha: number } | null;
}

const BUMP_RING_PX = 150;
const BUMP_MS = 460;

/** The two glowing fists: they come towards each other, bump in the middle, then ride the lower ends of the rollers outwards. */
export function handsAt(t: number, tl: Timeline, p: PapyrusParams, frameW: number): HandsState {
  const cx = frameW / 2;
  const r = p['hands.r'];
  const appearMs = tl.bumpMs - p['hands.comeMs'];
  const a = smoothstep(appearMs, appearMs + 420, t) * (1 - smoothstep(tl.spreadToMs, tl.spreadToMs + p['hands.fadeOutMs'], t));
  const come = easeInOutCubic(clamp01((t - appearMs) / (tl.bumpMs - appearMs)));
  const pap = papyrusAt(t, tl, p, frameW);
  const dx = t < tl.bumpMs ? lerp(r + 380, r, come) : t < tl.spreadFromMs ? r : cx - pap.xL;
  const bu = (t - tl.bumpMs) / BUMP_MS;
  return {
    alpha: a,
    left: { x: cx - dx, y: p['hands.y'] },
    right: { x: cx + dx, y: p['hands.y'] },
    bump: bu > 0 && bu < 1 ? { r: BUMP_RING_PX * easeOutCubic(bu), alpha: 1 - bu } : null,
  };
}

/* ── 3. the puzzle on the sheet ─────────────────────────────────────────────────────────────── */

export interface PuzzlePlan {
  k: number;
  landAt: number;
  fromX: number;
  fromY: number;
  spin: number;
}

const PUZZLE_FROM = [260, 560] as const;
const PUZZLE_SPIN = 1.6;

/** Glass islands land on the sheet in a wave from left to right, each from above or below the sheet. */
export function puzzlePlan(pieces: readonly PieceCentre[], tl: Timeline, p: PapyrusParams): PuzzlePlan[] {
  const rng = mulberry32(pieces.length * 40503 + 7);
  const xs = pieces.map((q) => q.cx);
  const xmin = Math.min(...xs);
  const xmax = Math.max(...xs);
  return pieces.map((q) => {
    const u = xmax > xmin ? (q.cx - xmin) / (xmax - xmin) : 0;
    const side = rng() < 0.5 ? -1 : 1;
    const landAt = tl.puzzleStartMs + clamp01(u + (rng() - 0.5) * 0.12) * p['puzzle.waveMs'];
    const fromX = (rng() * 2 - 1) * 120;
    const fromY = side * lerp(PUZZLE_FROM[0], PUZZLE_FROM[1], rng());
    return { k: q.k, landAt, fromX, fromY, spin: (rng() * 2 - 1) * PUZZLE_SPIN };
  });
}

export function puzzlePieceAt(t: number, plan: PuzzlePlan, p: PapyrusParams): PieceMove {
  if (t < plan.landAt) return { phase: 'wait', dx: 0, dy: 0, rot: 0, scale: 1, alpha: 0, rim: 0 };
  const u = clamp01((t - plan.landAt) / p['puzzle.landMs']);
  if (u >= 1) return { phase: 'seated', dx: 0, dy: 0, rot: 0, scale: 1, alpha: 1, rim: 0 };
  const k = 1 - easeOutCubic(u);
  return { phase: 'fly', dx: plan.fromX * k, dy: plan.fromY * k, rot: plan.spin * k, scale: 1 - 0.3 * k + 0.05 * Math.sin(Math.PI * u), alpha: smoothstep(0, 0.3, u), rim: 0 };
}

/* ── 4. the letter stones ───────────────────────────────────────────────────────────────────── */

const LOCALE = { en: 'en', uk: 'uk', de: 'de' } as const;

/** The phrase in upper case, letter by letter, split into words. */
export function phraseLetters(phrase: string, lang: keyof typeof LOCALE): { phrase: string; words: string[][]; letters: string[] } {
  const up = phrase.toLocaleUpperCase(LOCALE[lang]);
  const words = up.split(/\s+/).filter(Boolean).map((w) => [...w]);
  return { phrase: up, words, letters: words.flat() };
}

export interface StoneItem {
  i: number;
  ch: string;
  row: number;
  j: number;
  x: number;
  y: number;
}

export interface StoneLayout {
  pitch: number;
  size: number;
  centre: { x: number; y: number };
  rows: number;
  items: StoneItem[];
}

export const HEX_ROW_RATIO = Math.sqrt(3) / 2;
const rowOffset = (j: number): number => (((j % 2) + 2) % 2) / 2;

/**
 * Where the stones sit: one row if the phrase has at most `stones.maxOneRow` letters, else words by rows; slots are cells of
 * the sheet's puzzle lattice, `stones.wordGapSlots` empty cells between words. The pitch is what the sheet allows, at most
 * `stones.maxPitchPx`. Rows sit on lattice rows (one row: j = 0; two: j = -1, +1); the lattice centre moves half a step when
 * the parity of the slots asks for it, so each word stays centred.
 */
export function stoneLayout(letters: { words: string[][] }, p: PapyrusParams, frame: { w: number; h: number }): StoneLayout {
  const { words } = letters;
  const total = words.flat().length;
  let rows: string[][][];
  if (total <= p['stones.maxOneRow']) rows = [words];
  else {
    rows = [];
    for (const w of words) {
      const last = rows[rows.length - 1];
      if (last && last.flat().length + w.length <= p['stones.maxOneRow']) last.push(w);
      else rows.push([w]);
    }
  }
  const gap = p['stones.wordGapSlots'];
  const inner = sheetInner(p);
  const slotsOf = (row: string[][]): number => row.flat().length + (row.length - 1) * gap;
  const maxSlots = Math.max(...rows.map(slotsOf));
  const rowJ = rows.length === 1 ? [0] : rows.map((_, ri) => (ri - (rows.length - 1) / 2) * 2);
  const spanRows = (Math.max(...rowJ) - Math.min(...rowJ)) * HEX_ROW_RATIO + p['stones.sizeFrac'];
  const pitch = Math.min(p['stones.maxPitchPx'], (inner.x1 - inner.x0) / maxSlots, (inner.y1 - inner.y0) / spanRows);
  const size = pitch * p['stones.sizeFrac'];
  const need = rows.map((row, ri) => ((((slotsOf(row) - 1) / 2 - rowOffset(rowJ[ri] as number)) % 1) + 1) % 1);
  const centre = { x: frame.w / 2 - (need[0] as number) * pitch, y: frame.h / 2 };
  const items: StoneItem[] = [];
  rows.forEach((row, ri) => {
    const j = rowJ[ri] as number;
    const y = centre.y + j * pitch * HEX_ROW_RATIO;
    const n = slotsOf(row);
    let s = 0;
    row.forEach((w, wi) => {
      if (wi > 0) s += gap;
      for (const ch of w) {
        items.push({ i: items.length, ch, row: ri, j, x: frame.w / 2 + (s - (n - 1) / 2) * pitch, y });
        s += 1;
      }
    });
  });
  return { pitch, size, centre, rows: rows.length, items };
}

/** The face that looks at the camera at rest: it carries the true letter. */
export const FRONT_FACE = 0;

/** Letters of the 12 faces of stone `i`: the true one on the front face, decoys from the phrase and `alphabet` elsewhere. */
export function stoneFaces(i: number, ch: string, letters: readonly string[], alphabet: string, faces = 12): string[] {
  const rng = mulberry32(11 * 7919 + i * 104729);
  const pool = [...new Set([...letters, ...alphabet])].filter((c) => c !== ch);
  const out: string[] = [];
  const used = new Set([ch]);
  for (let f = 0; f < faces; f += 1) {
    if (f === FRONT_FACE) {
      out.push(ch);
      continue;
    }
    let c = pool[Math.floor(rng() * pool.length)] as string;
    for (let tries = 0; tries < 12 && used.has(c); tries += 1) c = pool[Math.floor(rng() * pool.length)] as string;
    used.add(c);
    out.push(c);
  }
  return out;
}

export const stonesAppearMs = (tl: Timeline, p: PapyrusParams): number => tl.puzzleStartMs + p['puzzle.waveMs'] * p['stones.appearAfterWave'];

/** When stone `i` of `count` starts settling: the last one lands exactly on `settle.lastEndMs`, the rest `everyMs` apart. */
export function stoneSettleAt(i: number, count: number, p: PapyrusParams): number {
  const every = count > 1 ? Math.min(p['settle.everyMs'], (p['settle.lastEndMs'] - p['settle.durMs'] - p['settle.startMs']) / (count - 1)) : 0;
  return p['settle.lastEndMs'] - p['settle.durMs'] - (count - 1 - i) * every;
}

const YAW_RATES = [2.6, 3.4, 4.1, 3.0, 3.7, 2.8, 4.4, 3.2];
const PITCH_AMP = 0.9;
const PITCH_HZ = 0.45;
const ROLL_AMP = 0.35;
const ROLL_HZ = 0.31;
const YAW0 = 0.37;
const EXTRA_RAD = 2.5;
const POP_SCALE = 0.06;
const POP_MS = 380;

function freeSpin(i: number, tauMs: number, spin: number): { yaw: number; pitch: number; roll: number; rate: number } {
  const s = tauMs / 1000;
  const rate = (YAW_RATES[i % YAW_RATES.length] as number) * (i % 2 ? -1 : 1) * spin;
  return { yaw: YAW0 * i + rate * s, pitch: PITCH_AMP * Math.sin(TAU * PITCH_HZ * spin * s + i), roll: ROLL_AMP * Math.sin(TAU * ROLL_HZ * spin * s + 2 * i), rate };
}

export interface StoneState {
  visible: boolean;
  x: number;
  y: number;
  size: number;
  alpha: number;
  yaw: number;
  pitch: number;
  roll: number;
  /** Standing on its letter. */
  rest: boolean;
  settleAt: number;
}

/**
 * Stone `item` at t: all stones appear together in their sockets (fade and grow), spin in place like dice, then settle one by
 * one: the yaw runs on to a whole turn in its own direction (at least 2.5 rad further), braking from the current speed by a
 * cubic Hermite curve, so there is no jerk; pitch goes to `settle.pitch`, roll to 0.
 */
export function stoneAt(t: number, item: StoneItem, count: number, tl: Timeline, size: number, p: PapyrusParams): StoneState {
  const appearAt = stonesAppearMs(tl, p);
  const tS = stoneSettleAt(item.i, count, p);
  if (t < appearAt) return { visible: false, x: item.x, y: item.y, size: 0, alpha: 0, yaw: 0, pitch: 0, roll: 0, rest: false, settleAt: tS };
  const ap = easeOutCubic(clamp01((t - appearAt) / p['stones.appearMs']));
  const spin = p['stones.spin'];
  let pose: { yaw: number; pitch: number; roll: number };
  let rest = false;
  let pop = 0;
  if (t < tS || spin === 0) pose = spin === 0 ? { yaw: 0, pitch: 0, roll: 0 } : freeSpin(item.i, t - appearAt, spin);
  else {
    const p0 = freeSpin(item.i, tS - appearAt, spin);
    const dir = p0.rate < 0 ? -1 : 1;
    const needYaw = p0.yaw + dir * EXTRA_RAD;
    const Y = dir > 0 ? TAU * Math.ceil(needYaw / TAU) : TAU * Math.floor(needYaw / TAU);
    const u = clamp01((t - tS) / p['settle.durMs']);
    const e = easeOutCubic(u);
    const m0 = (p0.rate * (p['settle.durMs'] / 1000)) / (Y - p0.yaw);
    const f = (3 - 2 * u) * u * u + m0 * (u - 2 * u * u + u * u * u);
    pose = { yaw: p0.yaw + (Y - p0.yaw) * f, pitch: lerp(p0.pitch, p['settle.pitch'], e), roll: lerp(p0.roll, 0, e) };
    rest = u >= 1;
    const pu = (t - tS - p['settle.durMs']) / POP_MS;
    pop = pu > 0 && pu < 1 ? POP_SCALE * Math.sin(Math.PI * pu) : 0;
  }
  return { visible: true, x: item.x, y: item.y, size: size * lerp(p['stones.appearFromScale'], 1, ap) * (1 + pop), alpha: ap, ...pose, rest, settleAt: tS };
}

/* ── 5. hallelujah ──────────────────────────────────────────────────────────────────────────── */

/** Strength 0..1: rise, peak, fall to the calm level, stay. */
export function hallelujahAt(t: number, p: PapyrusParams): number {
  const since = t - p['settle.lastEndMs'];
  const rise = p['hallelujah.riseMs'];
  const peak = p['hallelujah.peakMs'];
  if (since <= 0) return 0;
  if (since < rise) return smoothstep(0, rise, since);
  if (since < rise + peak) return 1;
  return lerp(1, p['hallelujah.calm'], smoothstep(rise + peak, rise + peak + p['hallelujah.calmMs'], since));
}
