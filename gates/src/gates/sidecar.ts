/**
 * sidecar: the data that rides next to the mp4 agrees with the mp4.
 *
 * The player draws subtitles and karaoke itself from a JSON sidecar: pages (where each starts on the film's clock, how
 * long it lasts, how long the voice runs on it) and, per page, the words of the voice on the PAGE's clock. A sidecar
 * that disagrees with its file by a page, or a word whose time is outside its page, is a karaoke that lights the
 * wrong word; a sidecar the player cannot parse is a cut that never plays. Checked here:
 *
 *   shape      schema 1, a language, a positive duration, at least one page, every field typed
 *   pages      sorted, the first at 0, each starting where the one before ends (no gap, no overlap), the last ending
 *              at the film's end, the voice no longer than its page
 *   cues       each word inside its page and inside the film, end not before start, sorted, none overlapping the
 *              previous one; cues under `tinyCueMs` are listed (an aligner that clamped a word) but do not fail
 *   length     the sidecar spans the file within one frame of the coarsest rendition
 *   ladder     every other rendition of the cut: same length within one of its own frames, a frame rate that divides
 *              the master's by a whole number, the frame count of the master decimated by exactly that step, one
 *              picture shape, distinct heights
 */
import { DEFAULTS, type Thresholds } from '../thresholds.ts';
import { round } from '../stats.ts';
import type { GateResult } from '../types.ts';

export interface PageFact {
  readonly blockId: string;
  readonly startMs: number;
  readonly pageMs: number;
  readonly voiceMs: number;
  readonly words: ReadonlyArray<{ readonly text: string; readonly startMs: number; readonly endMs: number }> | null;
}

export interface SidecarFact {
  readonly schema: number;
  readonly lang: string;
  readonly durationMs: number;
  readonly pages: readonly PageFact[];
}

/** What is known of one file of the ladder (the master included). */
export interface RungFact {
  readonly name: string;
  readonly width: number;
  readonly height: number;
  readonly fps: number | null;
  readonly frames: number | null;
  readonly durationS: number | null;
}

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** Reads an unknown parse into a SidecarFact, or says what is wrong with its shape. */
export function readSidecar(raw: unknown): { readonly sidecar: SidecarFact } | { readonly problems: string[] } {
  const problems: string[] = [];
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { problems: ['not a JSON object'] };
  const o = raw as Record<string, unknown>;
  if (o.schema !== 1) problems.push(`schema is ${JSON.stringify(o.schema)}, expected 1`);
  if (typeof o.lang !== 'string' || o.lang.length === 0) problems.push('lang is missing');
  if (!isNum(o.durationMs) || o.durationMs <= 0) problems.push('durationMs is not a positive number');
  if (!Array.isArray(o.pages) || o.pages.length === 0) problems.push('pages is empty or missing');
  if (problems.length > 0) return { problems };

  const pages: PageFact[] = [];
  (o.pages as unknown[]).forEach((p, i) => {
    const q = p as Record<string, unknown> | null;
    const at = `page ${i + 1}`;
    if (!q || typeof q !== 'object') {
      problems.push(`${at}: not an object`);
      return;
    }
    if (typeof q.blockId !== 'string') problems.push(`${at}: blockId is not a string`);
    if (!isNum(q.startMs) || q.startMs < 0) problems.push(`${at}: startMs is not a non-negative number`);
    if (!isNum(q.pageMs) || q.pageMs <= 0) problems.push(`${at}: pageMs is not a positive number`);
    if (!isNum(q.voiceMs) || q.voiceMs < 0) problems.push(`${at}: voiceMs is not a non-negative number`);
    let words: PageFact['words'] = null;
    if (Array.isArray(q.words)) {
      const list: Array<{ text: string; startMs: number; endMs: number }> = [];
      q.words.forEach((w: unknown, k: number) => {
        const x = w as Record<string, unknown> | null;
        if (!x || typeof x.text !== 'string' || !isNum(x.startMs) || !isNum(x.endMs)) problems.push(`${at}, word ${k + 1}: needs text, startMs, endMs`);
        else list.push({ text: x.text, startMs: x.startMs, endMs: x.endMs });
      });
      words = list;
    } else if (q.words !== null && q.words !== undefined) problems.push(`${at}: words is neither a list nor null`);
    pages.push({ blockId: String(q.blockId), startMs: Number(q.startMs), pageMs: Number(q.pageMs), voiceMs: Number(q.voiceMs), words });
  });
  if (problems.length > 0) return { problems };
  return { sidecar: { schema: 1, lang: String(o.lang), durationMs: Number(o.durationMs), pages } };
}

export interface SidecarContext {
  /** The master file's facts (the video the sidecar rides with). */
  readonly master: RungFact;
  /** The other renditions of the same cut, if given. */
  readonly ladder: readonly RungFact[];
}

const MAX_LISTED = 8;

export function gateSidecar(raw: unknown | null, ctx: SidecarContext, th: Thresholds = DEFAULTS): GateResult {
  const rule =
    `parses; pages sorted, from 0, contiguous, ending at the film's end (+/- ${round(th.sidecarFrameMs, 1)} ms); every word inside its page and the film, sorted, not overlapping; ` +
    `length within one frame of the coarsest rendition; renditions: same length, whole-step frame rate, decimated frame count`;
  if (raw === null) return { id: 'sidecar', status: 'SKIP', measured: 'no sidecar given (--sidecar)', rule, detail: [], data: {} };

  const read = readSidecar(raw);
  if ('problems' in read) {
    return { id: 'sidecar', status: 'FAIL', measured: 'the sidecar does not parse', rule, detail: read.problems.slice(0, MAX_LISTED), data: { parses: false } };
  }
  const sc = read.sidecar;
  const problems: string[] = [];
  const notes: string[] = [];
  const tol = th.sidecarFrameMs;

  // length against the file
  const fileMs = ctx.master.durationS === null ? null : ctx.master.durationS * 1000;
  if (fileMs !== null && Math.abs(sc.durationMs - fileMs) > tol + 1e-6) problems.push(`the sidecar spans ${sc.durationMs} ms, the file ${round(fileMs, 1)} ms`);

  // pages
  const pages = sc.pages;
  if (pages[0]!.startMs !== 0) problems.push(`the first page starts at ${pages[0]!.startMs} ms, not 0`);
  for (let i = 0; i < pages.length; i += 1) {
    const p = pages[i]!;
    if (p.voiceMs > p.pageMs + 1) problems.push(`page ${i + 1}: the voice runs ${p.voiceMs} ms on a page of ${p.pageMs} ms`);
    const next = pages[i + 1];
    if (!next) continue;
    const end = p.startMs + p.pageMs;
    if (next.startMs <= p.startMs) problems.push(`page ${i + 2} starts at ${next.startMs} ms, not after page ${i + 1} (${p.startMs} ms): pages are not sorted`);
    else if (next.startMs < end - 1) problems.push(`page ${i + 1} and page ${i + 2} overlap by ${end - next.startMs} ms`);
    else if (next.startMs > end + 1) problems.push(`a gap of ${next.startMs - end} ms between page ${i + 1} and page ${i + 2}`);
  }
  const last = pages[pages.length - 1]!;
  const lastEnd = last.startMs + last.pageMs;
  if (Math.abs(lastEnd - sc.durationMs) > tol + 1e-6) problems.push(`the last page ends at ${lastEnd} ms, the sidecar spans ${sc.durationMs} ms`);

  // cues
  let cues = 0;
  let tiny = 0;
  pages.forEach((p, i) => {
    const words = p.words ?? [];
    words.forEach((w, k) => {
      cues += 1;
      const at = `page ${i + 1}, word ${k + 1} '${w.text}'`;
      if (w.endMs < w.startMs) problems.push(`${at}: ends (${w.endMs} ms) before it starts (${w.startMs} ms)`);
      else if (w.endMs - w.startMs < th.tinyCueMs) tiny += 1;
      if (w.startMs < 0 || w.endMs > p.pageMs + 1) problems.push(`${at}: ${w.startMs}-${w.endMs} ms is outside its page (${p.pageMs} ms)`);
      else if (p.startMs + w.endMs > sc.durationMs + tol) problems.push(`${at}: ends after the film`);
      const prev = k > 0 ? words[k - 1]! : null;
      if (prev) {
        if (w.startMs < prev.startMs) problems.push(`${at}: starts before the word before it (${w.startMs} < ${prev.startMs} ms): not sorted`);
        else if (w.startMs < prev.endMs) problems.push(`${at}: overlaps '${prev.text}' by ${prev.endMs - w.startMs} ms`);
      }
    });
  });
  if (tiny > 0) notes.push(`${tiny} of ${cues} cues are under ${th.tinyCueMs} ms (an aligner that clamped a word; the karaoke lights each for one frame)`);

  // ladder
  const rungs = [ctx.master, ...ctx.ladder];
  const heights = rungs.map((r) => r.height);
  if (new Set(heights).size !== heights.length) problems.push(`two renditions share a height (${heights.join(', ')})`);
  const masterAspect = ctx.master.width / ctx.master.height;
  for (const r of ctx.ladder) {
    const at = `${r.name} (${r.height}p)`;
    if (Math.abs(r.width / r.height - masterAspect) > 0.01) problems.push(`${at}: ${r.width}x${r.height} is not the master's ${ctx.master.width}x${ctx.master.height} picture shape`);
    if (r.durationS !== null && ctx.master.durationS !== null) {
      const frameMs = r.fps ? 1000 / r.fps : tol;
      const off = Math.abs(r.durationS - ctx.master.durationS) * 1000;
      if (off > frameMs + 1e-6) problems.push(`${at}: ${round(r.durationS, 3)} s against the master's ${round(ctx.master.durationS, 3)} s (off by ${round(off, 1)} ms, one frame is ${round(frameMs, 1)} ms)`);
      if (Math.abs(r.durationS * 1000 - sc.durationMs) > tol + 1e-6) problems.push(`${at}: the sidecar spans ${sc.durationMs} ms, this file ${round(r.durationS * 1000, 1)} ms`);
    }
    if (r.fps !== null && ctx.master.fps !== null) {
      const step = ctx.master.fps / r.fps;
      const whole = Math.abs(step - Math.round(step)) < 1e-3 && Math.round(step) >= 1;
      if (!whole) problems.push(`${at}: ${round(r.fps, 3)} fps is not the master's ${round(ctx.master.fps, 3)} fps divided by a whole number`);
      else if (r.frames !== null && ctx.master.frames !== null) {
        const want = Math.ceil(ctx.master.frames / Math.round(step));
        if (r.frames !== want) problems.push(`${at}: ${r.frames} frames, every ${Math.round(step)}th of the master's ${ctx.master.frames} would be ${want}`);
      }
    }
  }

  return {
    id: 'sidecar',
    status: problems.length === 0 ? 'PASS' : 'FAIL',
    measured:
      `${pages.length} pages, ${cues} word cues, spans ${sc.durationMs} ms` +
      `${fileMs !== null ? ` (file ${round(fileMs, 1)} ms)` : ''}; ${ctx.ladder.length} other rendition${ctx.ladder.length === 1 ? '' : 's'} checked`,
    rule,
    detail: [...problems.slice(0, MAX_LISTED), ...(problems.length > MAX_LISTED ? [`... and ${problems.length - MAX_LISTED} more`] : []), ...notes],
    data: { pages: pages.length, cues, tinyCues: tiny, problems: problems.length, renditions: ctx.ladder.length, lang: sc.lang },
  };
}
