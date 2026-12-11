/**
 * The character overlay: masiaAttach, masiaSpan, masiaSeat, masiaDetach.
 * A scene has at most one overlay. Seat values are stored at the editor's precision (0.001, tilt 0.1 degree)
 * and must be inside LIMITS.masiaSeat; ops refuse a seat outside it instead of clamping it.
 */
import { z } from 'zod';
import { LIMITS, type FilmSpec, type Masia } from '../schema.ts';
import { checkDraft, clone, commit, parseArgs, refuse, roundTo, type OpResult, type Refusal, type WriteOpts } from './result.ts';
import { findScene, isRefusal, narrationWindow } from './util.ts';

const sceneId = z.string().min(1);
const ms = z.number().int().min(0);
const SeatPatch = z.object({
  x: z.number().optional(),
  y: z.number().optional(),
  scale: z.number().optional(),
  tiltDeg: z.number().optional(),
});

/** Where the character sits when nothing else is said: lower right, a little tilted. */
export const DEFAULT_SEAT = { x: 0.82, y: 0.7, scale: 0.28, tiltDeg: -6 } as const;

function seatProblem(seat: Masia['seat']): Refusal | null {
  const r = LIMITS.masiaSeat;
  const bad: string[] = [];
  if (seat.x < r.x[0] || seat.x > r.x[1]) bad.push(`x ${seat.x} is outside ${r.x[0]}..${r.x[1]}`);
  if (seat.y < r.y[0] || seat.y > r.y[1]) bad.push(`y ${seat.y} is outside ${r.y[0]}..${r.y[1]}`);
  if (seat.scale < r.scale[0] || seat.scale > r.scale[1]) bad.push(`scale ${seat.scale} is outside ${r.scale[0]}..${r.scale[1]}`);
  if (seat.tiltDeg < r.tiltDeg[0] || seat.tiltDeg > r.tiltDeg[1]) bad.push(`tiltDeg ${seat.tiltDeg} is outside ${r.tiltDeg[0]}..${r.tiltDeg[1]}`);
  return bad.length > 0 ? refuse('BAD_ARGS', `Seat rejected: ${bad.join('; ')}.`, { problems: bad }) : null;
}

const roundSeat = (s: Masia['seat']): Masia['seat'] => ({ x: roundTo(s.x, 0.001), y: roundTo(s.y, 0.001), scale: roundTo(s.scale, 0.001), tiltDeg: roundTo(s.tiltDeg, 0.1) });

function windowProblem(durMs: number, sceneIdValue: string, startMs: number, endMs: number): Refusal | null {
  return startMs < endMs && endMs <= durMs
    ? null
    : refuse('WINDOW_OUT_OF_SCENE', `Span ${startMs}..${endMs} ms does not fit scene ${sceneIdValue} (0..${durMs} ms, start before end).`, { startMs, endMs, durMs });
}

export const MasiaAttachArgs = z.object({
  sceneId,
  /** Default: the narration window, or the whole scene when it has no narration. */
  startMs: ms.optional(),
  endMs: ms.optional(),
  seat: SeatPatch.optional(),
  porthole: z.boolean().optional(),
});

export function masiaAttach(spec: FilmSpec, args: z.input<typeof MasiaAttachArgs>, opts: WriteOpts): OpResult {
  const stale = checkDraft(spec, opts);
  if (stale) return stale;
  const a = parseArgs(MasiaAttachArgs, args);
  if (!a.ok) return a;
  const scene = findScene(spec, a.value.sceneId);
  if (isRefusal(scene)) return scene;
  if (scene.masia) return refuse('MASIA_ALREADY_ATTACHED', `Scene ${scene.id} already has the character (${scene.masia.startMs}..${scene.masia.endMs} ms). Use masiaSpan or masiaSeat to change it.`, { sceneId: scene.id });
  const voice = narrationWindow(scene);
  const startMs = a.value.startMs ?? voice?.startMs ?? 0;
  const endMs = a.value.endMs ?? voice?.endMs ?? scene.durMs;
  const bad = windowProblem(scene.durMs, scene.id, startMs, endMs);
  if (bad) return bad;
  const seat = roundSeat({ ...DEFAULT_SEAT, ...a.value.seat });
  const sp = seatProblem(seat);
  if (sp) return sp;
  const next = clone(spec);
  const masia: Masia = { startMs, endMs, seat, ...(a.value.porthole !== undefined ? { porthole: a.value.porthole } : {}) };
  next.scenes.find((s) => s.id === scene.id)!.masia = masia;
  return commit(spec, next, [{ kind: 'masia.attach', sceneId: scene.id, to: masia }]);
}

export const MasiaSpanArgs = z.object({ sceneId, startMs: ms, endMs: ms });

export function masiaSpan(spec: FilmSpec, args: z.input<typeof MasiaSpanArgs>, opts: WriteOpts): OpResult {
  const stale = checkDraft(spec, opts);
  if (stale) return stale;
  const a = parseArgs(MasiaSpanArgs, args);
  if (!a.ok) return a;
  const scene = findScene(spec, a.value.sceneId);
  if (isRefusal(scene)) return scene;
  if (!scene.masia) return refuse('MASIA_NOT_ATTACHED', `Scene ${scene.id} has no character. Attach it first.`, { sceneId: scene.id });
  const { startMs, endMs } = a.value;
  const bad = windowProblem(scene.durMs, scene.id, startMs, endMs);
  if (bad) return bad;
  if (scene.masia.startMs === startMs && scene.masia.endMs === endMs) return commit(spec, spec, []);
  const next = clone(spec);
  const m = next.scenes.find((s) => s.id === scene.id)!.masia!;
  m.startMs = startMs;
  m.endMs = endMs;
  return commit(spec, next, [{ kind: 'masia.span', sceneId: scene.id, from: { startMs: scene.masia.startMs, endMs: scene.masia.endMs }, to: { startMs, endMs } }]);
}

export const MasiaSeatArgs = z.object({ sceneId, seat: SeatPatch.optional(), porthole: z.boolean().optional() });

/** Move / scale / tilt the character (only the given fields change) and/or toggle the porthole frame. */
export function masiaSeat(spec: FilmSpec, args: z.input<typeof MasiaSeatArgs>, opts: WriteOpts): OpResult {
  const stale = checkDraft(spec, opts);
  if (stale) return stale;
  const a = parseArgs(MasiaSeatArgs, args);
  if (!a.ok) return a;
  const scene = findScene(spec, a.value.sceneId);
  if (isRefusal(scene)) return scene;
  if (!scene.masia) return refuse('MASIA_NOT_ATTACHED', `Scene ${scene.id} has no character. Attach it first.`, { sceneId: scene.id });
  const seat = roundSeat({ ...scene.masia.seat, ...a.value.seat });
  const sp = seatProblem(seat);
  if (sp) return sp;
  const porthole = a.value.porthole ?? scene.masia.porthole;
  const same = JSON.stringify(seat) === JSON.stringify(scene.masia.seat) && porthole === scene.masia.porthole;
  if (same) return commit(spec, spec, []);
  const next = clone(spec);
  const m = next.scenes.find((s) => s.id === scene.id)!.masia!;
  m.seat = seat;
  if (porthole !== undefined) m.porthole = porthole;
  return commit(spec, next, [{ kind: 'masia.seat', sceneId: scene.id, from: { seat: scene.masia.seat, porthole: scene.masia.porthole }, to: { seat, porthole } }]);
}

export const MasiaDetachArgs = z.object({ sceneId });

/** Remove the character from a scene. Detaching an empty scene is a no-op. */
export function masiaDetach(spec: FilmSpec, args: z.input<typeof MasiaDetachArgs>, opts: WriteOpts): OpResult {
  const stale = checkDraft(spec, opts);
  if (stale) return stale;
  const a = parseArgs(MasiaDetachArgs, args);
  if (!a.ok) return a;
  const scene = findScene(spec, a.value.sceneId);
  if (isRefusal(scene)) return scene;
  if (!scene.masia) return commit(spec, spec, []);
  const next = clone(spec);
  delete next.scenes.find((s) => s.id === scene.id)!.masia;
  return commit(spec, next, [{ kind: 'masia.detach', sceneId: scene.id, from: scene.masia }]);
}
