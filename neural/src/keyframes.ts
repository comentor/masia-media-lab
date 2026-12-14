/**
 * Keyframes first, video between them: the contract a scene keeps of it, and the pure functions that say what can run and what went stale.
 *
 *   keyframe   a moment of the scene (tMs) and the pack frame at it (`control`). Image models propose candidates for it (`candidates`, each
 *              read by the shape gate against that frame); a person or an agent approves one (`approved`), and the approval is locked by
 *              the image's sha256 (`approvedSha256`).
 *   segment    the stretch between two neighbouring keyframes. A video model makes it starting on the approved image of `from` and ending
 *              on the approved image of `to`; it can run only when both ends are approved (`canRun`). Its `inputsHash` is the hash of what
 *              it is made from: the two approved images, the stretch of the pack between them, the model and the prompt.
 *   run        one take of a segment, with the inputs it was made on. A run whose inputs are no longer the segment's is stale: approving
 *              another candidate for keyframe k makes the runs of the two segments that touch k stale (k-1 -> k and k -> k+1), and no other.
 *
 * зводить лід: these types belong to the film's schema (a scene's `keyframes`, beside `artifacts` and `neural`). They live here until the
 * schema has them; the studio tools hold a copy (tools/src/keyframes.ts) to a test that runs both on the same track.
 */
import { createHash } from 'node:crypto';
import type { FlickerNumbers, ShapeNumbers } from './contract.ts';

/** The pack frame a keyframe stands on: the pack (its content hash), the frame's number in it, and the sha256 of that frame's own picture. */
export interface KeyframeControl {
  readonly pack: string;
  readonly frame: number;
  readonly sha256: string;
}

/** The shape gate on one picture: its correlation, the bar it was held to (the lower of 0.65 and the pack's own reading less 0.1), the pack's own reading. */
export interface KeyframeShape {
  readonly status: 'PASS' | 'FAIL';
  readonly correlation: number;
  readonly bar: number;
  readonly own: number | null;
  readonly reads: 'depth+masks' | 'masks';
}

/** One picture an image model made for a keyframe. `image` is a path relative to the keyframes file, or an https URL. */
export interface Candidate {
  readonly id: string;
  readonly image: string;
  readonly sha256: string;
  readonly model: string;
  readonly seed: number;
  readonly prompt: string;
  readonly gates: { readonly shape: KeyframeShape };
}

export interface Keyframe {
  readonly id: string;
  readonly tMs: number;
  readonly control: KeyframeControl;
  readonly candidates: readonly Candidate[];
  /** The id of the approved candidate; none until one is approved. */
  readonly approved?: string;
  /** The approved image's sha256: the lock. A file that no longer has it is not the approved picture. */
  readonly approvedSha256?: string;
}

/** What a segment is made from. `from` and `to` are the approved images' sha256 (null: not approved); `pack` is null when the ends are frames of two packs. */
export interface SegmentInputs {
  readonly from: string | null;
  readonly to: string | null;
  readonly pack: string | null;
  /** The pack frames it spans, both ends included. */
  readonly frames: readonly [number, number];
  readonly model: string;
  readonly prompt: string;
}

/** The seam check of one end of a run: how far its frame is from the approved image there (the gates' seam rule: mean, share of big differences, max). */
export interface SeamNumbers {
  readonly status: 'PASS' | 'FAIL';
  readonly meanAbs: number;
  readonly bigShare: number;
  readonly maxAbs: number;
}

/** One take of a segment: the model, the seed, its frames (`video`: a folder of PNGs or an mp4, relative to the keyframes file), the inputs it was made on, the checks. */
export interface SegmentRun {
  readonly id: string;
  readonly model: string;
  readonly seed: number;
  readonly video: string;
  readonly frames: number;
  readonly inputs: SegmentInputs;
  readonly inputsHash: string;
  readonly gates: {
    readonly shape: ShapeNumbers;
    readonly seam: { readonly first: SeamNumbers; readonly last: SeamNumbers };
    readonly flicker?: FlickerNumbers;
  };
}

export interface Segment {
  /** `<from>_<to>`. */
  readonly id: string;
  readonly from: string;
  readonly to: string;
  /** What it is made from now; `inputsHash` is their hash. */
  readonly inputs: SegmentInputs;
  readonly inputsHash: string;
  readonly runs: readonly SegmentRun[];
  /** The run the scene shows; none until one is picked. */
  readonly pick?: string;
}

/** A scene's keyframes: the control pack (the id of one of its artifacts), the model and prompt a new segment starts with, the keyframes, the segments. */
export interface KeyframeTrack {
  readonly controlPack: string;
  readonly model: string;
  readonly prompt: string;
  readonly keyframes: readonly Keyframe[];
  readonly segments: readonly Segment[];
}

export const segmentId = (from: string, to: string): string => `${from}_${to}`;

const sha256 = (text: string): string => createHash('sha256').update(text, 'utf8').digest('hex');

/** The hash of a segment's inputs: SHA-256 of the JSON array [from, to, pack, first frame, last frame, model, prompt]. */
export function inputsHashOf(i: SegmentInputs): string {
  return sha256(JSON.stringify([i.from, i.to, i.pack, i.frames[0], i.frames[1], i.model, i.prompt]));
}

/** The inputs of the segment between two keyframes, made with a model and a prompt. */
export function segmentInputs(from: Keyframe, to: Keyframe, model: string, prompt: string): SegmentInputs {
  return {
    from: from.approved !== undefined ? (from.approvedSha256 ?? null) : null,
    to: to.approved !== undefined ? (to.approvedSha256 ?? null) : null,
    pack: from.control.pack === to.control.pack ? from.control.pack : null,
    frames: [from.control.frame, to.control.frame],
    model,
    prompt,
  };
}

/** The keyframes in time order. */
export const inTime = (keyframes: readonly Keyframe[]): Keyframe[] => [...keyframes].sort((a, b) => a.tMs - b.tMs);

/**
 * The segments between neighbouring keyframes, in time order. A segment already there (`kept`, same id) keeps its runs, its pick, its model
 * and its prompt; a new one starts with `settings`. Every segment's inputs and hash are made again from the keyframes as they are.
 */
export function planSegments(keyframes: readonly Keyframe[], settings: { readonly model: string; readonly prompt: string }, kept: readonly Segment[] = []): Segment[] {
  const sorted = inTime(keyframes);
  const out: Segment[] = [];
  for (let k = 0; k + 1 < sorted.length; k += 1) {
    const from = sorted[k]!;
    const to = sorted[k + 1]!;
    const id = segmentId(from.id, to.id);
    const had = kept.find((s) => s.id === id);
    const inputs = segmentInputs(from, to, had?.inputs.model ?? settings.model, had?.inputs.prompt ?? settings.prompt);
    out.push({ id, from: from.id, to: to.id, inputs, inputsHash: inputsHashOf(inputs), runs: had?.runs ?? [], ...(had?.pick !== undefined ? { pick: had.pick } : {}) });
  }
  return out;
}

/** Why a segment cannot run yet, as sentences (none: it can). */
export function whyNotRun(segment: Segment): string[] {
  const out: string[] = [];
  if (segment.inputs.from === null) out.push(`${segment.from} is not approved`);
  if (segment.inputs.to === null) out.push(`${segment.to} is not approved`);
  if (segment.inputs.pack === null) out.push(`${segment.from} and ${segment.to} are frames of two different packs`);
  if (!(segment.inputs.frames[1] > segment.inputs.frames[0])) out.push(`${segment.to} is not after ${segment.from} in the pack (frames ${segment.inputs.frames[0]} and ${segment.inputs.frames[1]})`);
  return out;
}

/** A segment runs only between two approved keyframes of one pack, the second after the first. */
export const canRun = (segment: Segment): boolean => whyNotRun(segment).length === 0;

const short = (h: string | null): string => (h === null ? 'none' : h.slice(0, 8));

/** What differs between two sets of inputs of one segment, as sentences. */
export function inputsChanged(was: SegmentInputs, now: SegmentInputs, ends: { readonly from: string; readonly to: string }): string[] {
  const out: string[] = [];
  if (was.from !== now.from) out.push(`${ends.from}: the approved image changed (${short(was.from)} -> ${short(now.from)})`);
  if (was.to !== now.to) out.push(`${ends.to}: the approved image changed (${short(was.to)} -> ${short(now.to)})`);
  if (was.pack !== now.pack) out.push(`the pack changed (${short(was.pack)} -> ${short(now.pack)})`);
  if (was.frames[0] !== now.frames[0] || was.frames[1] !== now.frames[1]) out.push(`the frames moved (${was.frames[0]}-${was.frames[1]} -> ${now.frames[0]}-${now.frames[1]})`);
  if (was.model !== now.model) out.push(`the model changed (${was.model || 'none'} -> ${now.model || 'none'})`);
  if (was.prompt !== now.prompt) out.push('the prompt changed');
  return out;
}

/** Why a run is stale: what of its inputs is no longer the segment's (none: it is current). */
export const runStale = (segment: Segment, run: SegmentRun): string[] => (run.inputsHash === segment.inputsHash ? [] : inputsChanged(run.inputs, segment.inputs, segment));

/**
 * The segments of `after` whose inputs are not what they were in `before` (or that are new), with why: what a change of the keyframes
 * made stale. A segment whose hash is the same is not listed.
 */
export function staleSegments(before: readonly Segment[], after: readonly Segment[]): { readonly id: string; readonly reasons: readonly string[] }[] {
  const out: { id: string; reasons: string[] }[] = [];
  for (const s of after) {
    const was = before.find((b) => b.id === s.id);
    if (!was) out.push({ id: s.id, reasons: ['a new segment'] });
    else if (was.inputsHash !== s.inputsHash) out.push({ id: s.id, reasons: inputsChanged(was.inputs, s.inputs, s) });
  }
  return out;
}

/** Whether a run passed its checks: the shape gate, both seams, and a flicker gate that did not fail. */
export const runPassed = (run: SegmentRun): boolean =>
  run.gates.shape.status === 'PASS' && run.gates.seam.first.status === 'PASS' && run.gates.seam.last.status === 'PASS' && run.gates.flicker?.status !== 'FAIL';

export type SegmentStateName = 'waiting' | 'ready' | 'unpicked' | 'current' | 'failed' | 'stale';

/**
 * Where a segment stands: `waiting` (an end is not approved), `ready` (no run yet), `unpicked` (runs, none picked), `current` (the pick is
 * of the segment's inputs and passed), `failed` (it is of them and failed a check), `stale` (it is not of them: `reasons` says why).
 */
export function segmentState(segment: Segment): { readonly state: SegmentStateName; readonly reasons: readonly string[] } {
  const why = whyNotRun(segment);
  if (why.length > 0) return { state: 'waiting', reasons: why };
  if (segment.runs.length === 0) return { state: 'ready', reasons: [] };
  const pick = segment.runs.find((r) => r.id === segment.pick);
  if (!pick) return { state: 'unpicked', reasons: [`${segment.runs.length} run${segment.runs.length === 1 ? '' : 's'}, none picked`] };
  const stale = runStale(segment, pick);
  if (stale.length > 0) return { state: 'stale', reasons: stale };
  return runPassed(pick) ? { state: 'current', reasons: [] } : { state: 'failed', reasons: [`${pick.id} failed a check`] };
}

const ID = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const HEX = /^[0-9a-f]{64}$/;

/** What is wrong with a track, as sentences (none: nothing): ids, times, approvals that point at a candidate and carry its hash, segments that are the keyframes' pairs, picks that are runs. */
export function trackProblems(track: KeyframeTrack): string[] {
  const out: string[] = [];
  const ids = new Set<string>();
  const times = new Set<number>();
  for (const k of track.keyframes) {
    if (!ID.test(k.id)) out.push(`keyframe "${k.id}": not a short lower-case id`);
    if (ids.has(k.id)) out.push(`two keyframes are called "${k.id}"`);
    ids.add(k.id);
    if (!Number.isInteger(k.tMs) || k.tMs < 0) out.push(`keyframe ${k.id}: tMs is a whole number of milliseconds, 0 or more`);
    if (times.has(k.tMs)) out.push(`two keyframes are at ${k.tMs} ms`);
    times.add(k.tMs);
    if (!HEX.test(k.control.pack) || !HEX.test(k.control.sha256)) out.push(`keyframe ${k.id}: the control's pack and sha256 are 64 hex digits`);
    const cands = new Set<string>();
    for (const c of k.candidates) {
      if (cands.has(c.id)) out.push(`keyframe ${k.id}: two candidates are called "${c.id}"`);
      cands.add(c.id);
      if (!HEX.test(c.sha256)) out.push(`keyframe ${k.id}, candidate ${c.id}: sha256 is 64 hex digits`);
    }
    if ((k.approved === undefined) !== (k.approvedSha256 === undefined)) out.push(`keyframe ${k.id}: approved and approvedSha256 are both set or both left out`);
    if (k.approved !== undefined) {
      const c = k.candidates.find((x) => x.id === k.approved);
      if (!c) out.push(`keyframe ${k.id}: the approved "${k.approved}" is not one of its candidates`);
      else if (c.sha256 !== k.approvedSha256) out.push(`keyframe ${k.id}: approvedSha256 is not the sha256 of the approved candidate`);
    }
  }
  const want = planSegments(track.keyframes, track, track.segments);
  const have = track.segments.map((s) => s.id).join(',');
  if (want.map((s) => s.id).join(',') !== have) out.push(`the segments are ${have || '(none)'}, the keyframes' pairs are ${want.map((s) => s.id).join(',') || '(none)'}`);
  for (const s of track.segments) {
    const w = want.find((x) => x.id === s.id);
    if (w && w.inputsHash !== s.inputsHash) out.push(`segment ${s.id}: its inputsHash is not the hash of its keyframes' inputs`);
    const runs = new Set<string>();
    for (const r of s.runs) {
      if (runs.has(r.id)) out.push(`segment ${s.id}: two runs are called "${r.id}"`);
      runs.add(r.id);
      if (r.inputsHash !== inputsHashOf(r.inputs)) out.push(`segment ${s.id}, run ${r.id}: its inputsHash is not the hash of its inputs`);
    }
    if (s.pick !== undefined && !runs.has(s.pick)) out.push(`segment ${s.id}: the pick "${s.pick}" is not one of its runs`);
  }
  return out;
}
