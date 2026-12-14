/**
 * Binds the gag schedule and the strips to the words of the narration. Nothing here carries a time of its own: every
 * moment is a word of `words.json` (its start minus `leadMs`, or its end), so a new cut of the voice moves every gag
 * with it. The scene clock runs page 8 and then page 9; page 9 starts at the length of page 8.
 */
import type { GagAction, PickupData, WordsData } from './data.ts';
import type { PickupParams } from './params.ts';

export interface BoundAction extends GagAction {
  fromMs: number;
  toMs: number;
}

export interface Timeline {
  /** length of page 8 = where page 9 starts on the scene clock */
  page9AtMs: number;
  totalMs: number;
  freeze: { fromMs: number; toMs: number; durMs: number; id: string } | null;
  /** enabled actions, ordered by start */
  actions: BoundAction[];
  bumpsMs: number[];
  bubbleUntilMs: number;
  strips: { id: string; atMs: number }[];
  fillFromMs: number;
}

const REF = /^([89]):(\d+)(:end)?([+-]\d+(?:\.\d+)?)?$/;

/** start of page `p` on the scene clock */
export function pageOffsetMs(words: WordsData, page: 8 | 9): number {
  return page === 8 ? 0 : words.pages['8'].pageMs;
}

/**
 * A ref of the schedule → ms of the scene clock. `"9:5"` = start of word 5 of page 9 minus `leadMs`; `"9:5:end"` = end of
 * that word; `"+500"` adds 500 ms; `"8:end"` = end of page 8; `"start"` / `"end"` = ends of the scene.
 */
export function resolveRef(ref: string, words: WordsData, leadMs: number): number {
  const total = words.pages['8'].pageMs + words.pages['9'].pageMs;
  if (ref === 'start') return 0;
  if (ref === 'end') return total;
  if (ref === '8:end') return words.pages['8'].pageMs;
  if (ref === '9:end') return total;
  const m = REF.exec(ref);
  if (!m) throw new Error(`schedule: cannot read the time "${ref}"`);
  const page = m[1] === '8' ? 8 : 9;
  const w = words.pages[m[1] as '8' | '9'].words[Number(m[2])];
  if (!w) throw new Error(`schedule: word ${m[2]} of page ${page} does not exist ("${ref}")`);
  const base = pageOffsetMs(words, page) + (m[3] ? w.endMs : w.startMs - leadMs);
  return Math.max(0, base + (m[4] ? Number(m[4]) : 0));
}

/** start of a word with no lead: where a strip lands */
export function wordStartMs(ref: string, words: WordsData): number {
  return resolveRef(ref, words, 0);
}

const cache = new WeakMap<PickupData, Map<string, Timeline>>();

/** The schedule in ms for these params (cached per data object and the params it reads). */
export function bindTimeline(data: PickupData, p: PickupParams): Timeline {
  const key = [p.leadMs, p.gagsOff, p.freeze, p.stripEnterMs].join('|');
  let byKey = cache.get(data);
  if (!byKey) {
    byKey = new Map();
    cache.set(data, byKey);
  }
  const hit = byKey.get(key);
  if (hit) return hit;
  const { words, gags, strips } = data;
  const off = new Set(p.gagsOff.split(',').map((s) => s.trim()).filter(Boolean));
  const at = (ref: string) => resolveRef(ref, words, p.leadMs);
  const totalMs = words.pages['8'].pageMs + words.pages['9'].pageMs;
  const actions = gags.actions
    .filter((a) => !off.has(a.id))
    .map((a) => {
      const fromMs = at(a.from);
      const toMs = a.to ? Math.max(fromMs + 1, at(a.to)) : totalMs;
      return { ...a, fromMs, toMs };
    })
    .sort((x, y) => x.fromMs - y.fromMs);
  const fz = actions.find((a) => a.id === gags.freeze);
  const freeze = p.freeze && fz ? { fromMs: fz.fromMs, toMs: fz.toMs, durMs: fz.toMs - fz.fromMs, id: fz.id } : null;
  const stripTimes = strips.panels.map((q) => ({ id: q.id, atMs: wordStartMs(q.word, words) }));
  const fill = stripTimes.find((q) => q.id === strips.masia.fillPanel);
  const tl: Timeline = {
    page9AtMs: words.pages['8'].pageMs,
    totalMs,
    freeze,
    actions,
    bumpsMs: gags.bumps.map((b) => at(b.at)),
    bubbleUntilMs: at(gags.bubbleUntil),
    strips: stripTimes,
    fillFromMs: fill ? fill.atMs : totalMs,
  };
  byKey.set(key, tl);
  return tl;
}

/** τ, the clock of motion: stops on the freeze, then runs on from the same place (t − freeze length) */
export function sceneTime(tl: Timeline, t: number): number {
  const F = tl.freeze;
  if (!F || t <= F.fromMs) return t;
  if (t < F.toMs) return F.fromMs;
  return t - F.durMs;
}

/** th, the clock of actions: holds on the freeze, then equals t again (actions follow the voice, which does not stop) */
export function heldTime(tl: Timeline, t: number): number {
  const F = tl.freeze;
  return F && t > F.fromMs && t < F.toMs ? F.fromMs : t;
}

/** the scene clock t at which τ reaches `tau` (inverse of sceneTime) */
export function tAtSceneTime(tl: Timeline, tau: number): number {
  const F = tl.freeze;
  return !F || tau <= F.fromMs ? tau : tau + F.durMs;
}

/** end of an action; `persist` keeps what it leaves behind (props, tape) to the end of the scene */
export const endOf = (tl: Timeline, a: BoundAction, persist = true): number => (persist && a.persist ? tl.totalMs : a.toMs);
export const activeAt = (tl: Timeline, a: BoundAction, th: number, persist = true): boolean => th >= a.fromMs && th < endOf(tl, a, persist);
