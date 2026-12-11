/**
 * The film's frame grid. Frame k starts at k / fps seconds; the engine's clock is whole milliseconds, so frame k is
 * sampled at the FIRST whole millisecond at or after its exact start. Not `round`: at 60 fps the exact starts fall on
 * thirds of a millisecond (16.67, 33.33, ...), and a 30 fps clip whose frames sit exactly on them would be sampled a
 * third of a millisecond before its frame turns on one film frame and after it on the next (held 3-1-2, not 2-2-2).
 */
export function frameAtMs(k: number, fps: number): number {
  return Math.ceil((k * 1000) / fps - 1e-6) + 0; // + 0: frame 0 is 0, never -0
}

/** How many frames stand before `ms`: frames 0 .. n-1 start earlier. Exact on whole multiples of the frame. */
export function framesBefore(ms: number, fps: number): number {
  return Math.ceil((ms * fps) / 1000 - 1e-6) + 0; // + 0: no frames before 0 is 0, never -0
}

/** The frame whose interval contains `ms`. */
export function frameIndexAt(ms: number, fps: number): number {
  return Math.floor((ms * fps) / 1000 + 1e-6);
}
