import type { TransitionKind } from '../types.ts';
import { clamp01, inOutSine } from './easing.ts';

/**
 * What a scene transition looks like `sinceMs` after the incoming scene starts. The incoming scene's clock starts at
 * its own start (its narration is aligned to it); the outgoing scene keeps running underneath for `ms`.
 *
 *   crossfade   outgoing at full opacity, incoming faded in over it with an inOutSine curve ("over", not a 50/50 mix:
 *               a mix of two opaque frames dips to half brightness in the middle)
 *   dip         the outgoing scene fades to black over the first half, the incoming fades up from black over the second
 *   cut         nothing; the incoming scene is simply there
 *
 * All values are alphas 0..1. `black` is a black overlay drawn above both scenes.
 */
export interface TransitionFrame {
  /** False once the transition is over (or for a cut): draw the incoming scene alone. */
  active: boolean;
  progress: number;
  outgoing: number;
  incoming: number;
  black: number;
}

const DONE: TransitionFrame = Object.freeze({ active: false, progress: 1, outgoing: 0, incoming: 1, black: 0 });

export function transitionFrame(kind: TransitionKind, ms: number, sinceMs: number): TransitionFrame {
  if (kind === 'cut' || !(ms > 0) || sinceMs >= ms) return DONE;
  const p = clamp01(sinceMs / ms);
  if (kind === 'crossfade') return { active: true, progress: p, outgoing: 1, incoming: inOutSine(p), black: 0 };
  // dip
  if (p < 0.5) return { active: true, progress: p, outgoing: 1, incoming: 0, black: inOutSine(p * 2) };
  return { active: true, progress: p, outgoing: 0, incoming: 1, black: 1 - inOutSine(p * 2 - 1) };
}

/**
 * The very first scene has nothing to transition from: a crossfade or dip fades it in from black over `ms`.
 */
export function openingFrame(kind: TransitionKind, ms: number, sinceMs: number): TransitionFrame {
  if (kind === 'cut' || !(ms > 0) || sinceMs >= ms) return DONE;
  const p = clamp01(sinceMs / ms);
  return { active: true, progress: p, outgoing: 0, incoming: 1, black: 1 - inOutSine(p) };
}
