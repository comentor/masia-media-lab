/**
 * Proof that a draw reads no wall time and no unseeded randomness. `countWallReads(fn)` runs `fn` with `Date.now`,
 * `performance.now` and `Math.random` replaced by counting wrappers (they still work, so a read is counted, not
 * hidden) and returns how many times each was called. The export asserts zero on every frame; the unit tests assert it
 * on `renderAt`. (`new Date()` with no arguments does not go through `Date.now`; a source scan in the tests covers it.)
 */
export interface WallReads {
  dateNow: number;
  perfNow: number;
  random: number;
}

export function countWallReads<T>(fn: () => T): { value: T; reads: WallReads } {
  const reads: WallReads = { dateNow: 0, perfNow: 0, random: 0 };
  const dateNow = Date.now;
  const random = Math.random;
  const perfNow = typeof performance !== 'undefined' ? performance.now : undefined;
  Date.now = () => {
    reads.dateNow += 1;
    return dateNow.call(Date);
  };
  Math.random = () => {
    reads.random += 1;
    return random.call(Math);
  };
  if (perfNow) {
    performance.now = () => {
      reads.perfNow += 1;
      return perfNow.call(performance);
    };
  }
  try {
    return { value: fn(), reads };
  } finally {
    Date.now = dateNow;
    Math.random = random;
    if (perfNow) performance.now = perfNow;
  }
}

export const totalReads = (r: WallReads): number => r.dateNow + r.perfNow + r.random;
