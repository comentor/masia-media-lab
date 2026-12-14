/**
 * The contract's pure functions over a keyframe track (neural/KEYFRAMES.md): plan the segments between keyframes, say why a segment cannot
 * run, what made a run stale and what state a segment is in. The copy the tools run, held to the keyframes command's own
 * (neural/src/keyframes.ts) by test/tools.keyframes.test.ts. No file, no process, no node module: an editor in a browser reads a
 * segment's state with the same code (`@masia-media-lab/studio-tools/keyframe-state`).
 */
import { sha256Hex, type Candidate, type Keyframe, type KeyframeTrack, type Segment, type SegmentInputs, type SegmentRun } from '@masia-media-lab/spec';

export type KeyframeRecord = Keyframe;
export type CandidateRecord = Candidate;
export type SegmentInputsRecord = SegmentInputs;
export type SegmentRunRecord = SegmentRun;
export type SegmentRecord = Segment;
export type KeyframeTrackRecord = KeyframeTrack;

/** A record as the pure functions read it: deeply read-only (tuples stay tuples), so the contract's own values go in as they are. */
type Frozen<T> = T extends object ? { readonly [K in keyof T]: Frozen<T[K]> } : T;
export type KeyframeView = Frozen<KeyframeRecord>;
export type SegmentInputsView = Frozen<SegmentInputsRecord>;
export type SegmentRunView = Frozen<SegmentRunRecord>;
export type SegmentView = Frozen<SegmentRecord>;
export type KeyframeTrackView = Frozen<KeyframeTrackRecord>;

export const segmentId = (from: string, to: string): string => `${from}_${to}`;

export const inputsHashOf = (i: SegmentInputsView): string => sha256Hex(JSON.stringify([i.from, i.to, i.pack, i.frames[0], i.frames[1], i.model, i.prompt]));

export function segmentInputs(from: KeyframeView, to: KeyframeView, model: string, prompt: string): SegmentInputsView {
  return {
    from: from.approved !== undefined ? (from.approvedSha256 ?? null) : null,
    to: to.approved !== undefined ? (to.approvedSha256 ?? null) : null,
    pack: from.control.pack === to.control.pack ? from.control.pack : null,
    frames: [from.control.frame, to.control.frame],
    model,
    prompt,
  };
}

export const inTime = (keyframes: readonly KeyframeView[]): KeyframeView[] => [...keyframes].sort((a, b) => a.tMs - b.tMs);

export function planSegments(keyframes: readonly KeyframeView[], settings: { readonly model: string; readonly prompt: string }, kept: readonly SegmentView[] = []): SegmentView[] {
  const sorted = inTime(keyframes);
  const out: SegmentView[] = [];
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

export function whyNotRun(segment: SegmentView): string[] {
  const out: string[] = [];
  if (segment.inputs.from === null) out.push(`${segment.from} is not approved`);
  if (segment.inputs.to === null) out.push(`${segment.to} is not approved`);
  if (segment.inputs.pack === null) out.push(`${segment.from} and ${segment.to} are frames of two different packs`);
  if (!(segment.inputs.frames[1] > segment.inputs.frames[0])) out.push(`${segment.to} is not after ${segment.from} in the pack (frames ${segment.inputs.frames[0]} and ${segment.inputs.frames[1]})`);
  return out;
}

export const canRun = (segment: SegmentView): boolean => whyNotRun(segment).length === 0;

const short = (h: string | null): string => (h === null ? 'none' : h.slice(0, 8));

export function inputsChanged(was: SegmentInputsView, now: SegmentInputsView, ends: { readonly from: string; readonly to: string }): string[] {
  const out: string[] = [];
  if (was.from !== now.from) out.push(`${ends.from}: the approved image changed (${short(was.from)} -> ${short(now.from)})`);
  if (was.to !== now.to) out.push(`${ends.to}: the approved image changed (${short(was.to)} -> ${short(now.to)})`);
  if (was.pack !== now.pack) out.push(`the pack changed (${short(was.pack)} -> ${short(now.pack)})`);
  if (was.frames[0] !== now.frames[0] || was.frames[1] !== now.frames[1]) out.push(`the frames moved (${was.frames[0]}-${was.frames[1]} -> ${now.frames[0]}-${now.frames[1]})`);
  if (was.model !== now.model) out.push(`the model changed (${was.model || 'none'} -> ${now.model || 'none'})`);
  if (was.prompt !== now.prompt) out.push('the prompt changed');
  return out;
}

export const runStale = (segment: SegmentView, run: SegmentRunView): string[] => (run.inputsHash === segment.inputsHash ? [] : inputsChanged(run.inputs, segment.inputs, segment));

export function staleSegments(before: readonly SegmentView[], after: readonly SegmentView[]): { readonly id: string; readonly reasons: readonly string[] }[] {
  const out: { id: string; reasons: string[] }[] = [];
  for (const s of after) {
    const was = before.find((b) => b.id === s.id);
    if (!was) out.push({ id: s.id, reasons: ['a new segment'] });
    else if (was.inputsHash !== s.inputsHash) out.push({ id: s.id, reasons: inputsChanged(was.inputs, s.inputs, s) });
  }
  return out;
}

export const runPassed = (run: SegmentRunView): boolean =>
  run.gates.shape.status === 'PASS' && run.gates.seam.first.status === 'PASS' && run.gates.seam.last.status === 'PASS' && run.gates.flicker?.status !== 'FAIL';

export type SegmentStateName = 'waiting' | 'ready' | 'unpicked' | 'current' | 'failed' | 'stale';

export function segmentState(segment: SegmentView): { readonly state: SegmentStateName; readonly reasons: readonly string[] } {
  const why = whyNotRun(segment);
  if (why.length > 0) return { state: 'waiting', reasons: why };
  if (segment.runs.length === 0) return { state: 'ready', reasons: [] };
  const pick = segment.runs.find((r) => r.id === segment.pick);
  if (!pick) return { state: 'unpicked', reasons: [`${segment.runs.length} run${segment.runs.length === 1 ? '' : 's'}, none picked`] };
  const stale = runStale(segment, pick);
  if (stale.length > 0) return { state: 'stale', reasons: stale };
  return runPassed(pick) ? { state: 'current', reasons: [] } : { state: 'failed', reasons: [`${pick.id} failed a check`] };
}
