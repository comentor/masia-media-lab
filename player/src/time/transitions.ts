import type { TransitionKind } from '../types.ts';
import { clamp01 } from './easing.ts';

/**
 * What a scene transition looks like at `progress` (0..1 through the incoming scene's `transitionIn.ms`; the spec's
 * `resolveTime` supplies it). The outgoing scene is its held last frame; the incoming scene runs from its own start.
 *
 *   crossfade   the incoming scene over the outgoing one at alpha = progress. That is a straight mix
 *               (1 - p) * out + p * in, and it keeps full brightness all the way: both frames are opaque
 *   dip         the outgoing scene fades to black over the first half, the incoming fades up from black over the second
 *   cut         nothing; the incoming scene is simply there
 *
 * All values are alphas 0..1, linear in progress (the spec: "mix = progress"). `black` is a black overlay drawn above
 * both scenes; `outgoing` says whether the outgoing scene is drawn at all.
 */
export interface TransitionFrame {
  /** False for a cut or a finished transition: draw the incoming scene alone. */
  active: boolean;
  progress: number;
  outgoing: number;
  incoming: number;
  black: number;
}

const DONE: TransitionFrame = Object.freeze({ active: false, progress: 1, outgoing: 0, incoming: 1, black: 0 });

export function transitionFrame(kind: TransitionKind, progress: number): TransitionFrame {
  if (kind === 'cut') return DONE;
  const p = clamp01(progress);
  if (kind === 'crossfade') return { active: true, progress: p, outgoing: 1, incoming: p, black: 0 };
  // dip: black rises to 1 at the midpoint, then falls; the picture underneath switches at the midpoint
  if (p < 0.5) return { active: true, progress: p, outgoing: 1, incoming: 0, black: p * 2 };
  return { active: true, progress: p, outgoing: 0, incoming: 1, black: 2 - p * 2 };
}

/**
 * The film's first scene has nothing to transition from: a crossfade or a dip fades it in from black over its
 * whole `transitionIn.ms` (the spec: "fades in from black").
 */
export function openingFrame(kind: TransitionKind, progress: number): TransitionFrame {
  if (kind === 'cut') return DONE;
  const p = clamp01(progress);
  return { active: true, progress: p, outgoing: 0, incoming: 1, black: 1 - p };
}
