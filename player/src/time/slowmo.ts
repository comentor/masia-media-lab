import { clamp01, outCubic } from './easing.ts';

/**
 * Authored slow motion. A film can run its world at normal speed, hit a "bang" instant, and ramp to a fraction of
 * real speed. Every effect (particles, dust, exposure, clips) must read the SAME world clock, or they drift apart.
 *
 *   rateAt(t)    world seconds per film second at film time t: 1 before the ramp, ease-out cubic during it, `rate` after
 *   worldMs(t)   world time relative to the bang: 0 at the bang, negative before it, `rate * (t - bang)` after it
 *   filmMsAt(w)  the inverse: the film instant at which the world clock read w
 */
export interface SlowmoSpec {
  /** Film instant of the bang, ms. */
  bangMs: number;
  /** Ramp length, ms; the ramp ENDS at the bang. One frame at 24 fps (~42 ms) is a hard "bang". */
  rampMs: number;
  /** World speed after the bang (0.1 = ten times slower). */
  rate: number;
}

export interface SlowmoClock {
  readonly spec: SlowmoSpec;
  rateAt(filmMs: number): number;
  worldMs(filmMs: number): number;
  filmMsAt(worldMs: number): number;
}

export function makeSlowmoClock(spec: SlowmoSpec): SlowmoClock {
  const { bangMs: B, rampMs: R, rate } = spec;
  if (!(rate > 0 && rate <= 1)) throw new Error(`slowmo rate must be in (0, 1] (got ${rate})`);
  if (!(R >= 0)) throw new Error(`slowmo rampMs must be >= 0 (got ${R})`);
  const T0 = B - R;

  const rateAt = (t: number): number => {
    if (t >= B || R === 0) return t >= B ? rate : 1;
    if (t < T0) return 1;
    return 1 - (1 - rate) * outCubic((t - T0) / R);
  };

  // Closed-form integral of the rate over the ramp: u = progress, the area under 1 - (1-rate) * (1 - (1-x)^3).
  const rampArea = (u: number): number => R * (rate * u + ((1 - rate) * (1 - (1 - u) ** 4)) / 4);
  const rampEnd = rampArea(1);

  const worldMs = (t: number): number => {
    if (t >= B) return rate * (t - B);
    if (t >= T0) return rampArea(clamp01((t - T0) / R)) - rampEnd;
    return t - T0 - rampEnd;
  };

  const filmMsAt = (w: number): number => {
    const w0 = worldMs(T0);
    if (w <= w0) return w - w0 + T0;
    if (w >= 0) return B + w / rate;
    let lo = T0;
    let hi = B;
    for (let i = 0; i < 60; i += 1) {
      const mid = (lo + hi) / 2;
      if (worldMs(mid) < w) lo = mid;
      else hi = mid;
    }
    return (lo + hi) / 2;
  };

  return { spec, rateAt, worldMs, filmMsAt };
}

/**
 * The speed law. Effects arrive with their own nominal speeds (dust 0.2 m/s, sparks 8-45, an ice jet 40-120). Slowed
 * down by one factor, they still differ by two orders of magnitude on screen: the jet races past nearly still dust.
 * The law squeezes every nominal speed into ONE band, logarithmically and monotonically: order is kept (dust still
 * slower than sparks), the spread shrinks (here 600x -> 6.5x), and input outside the nominal range clamps to the band's
 * edges. Zero and negative speeds stand still.
 */
export interface SpeedBand {
  /** The range nominal speeds arrive in. */
  nominal: readonly [number, number];
  /** The band they are squeezed into (same unit). */
  band: readonly [number, number];
}

export const DEFAULT_SPEED_BAND: SpeedBand = { nominal: [0.2, 120], band: [3.25, 21.25] };

export function bandSpeed(v: number, law: SpeedBand = DEFAULT_SPEED_BAND): number {
  if (!(v > 0)) return 0;
  const [n0, n1] = law.nominal;
  const [b0, b1] = law.band;
  const u = clamp01(Math.log(v / n0) / Math.log(n1 / n0));
  return b0 * (b1 / b0) ** u;
}
