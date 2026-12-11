import { describe, expect, it } from 'vitest';
import { bandSpeed, DEFAULT_SPEED_BAND, makeSlowmoClock } from '../src/engine.ts';

// the film's own numbers: bang at 23.296 s of its scene, a one-frame ramp at 24 fps, world at one tenth
const spec = { bangMs: 23_296, rampMs: 1000 / 24, rate: 0.1 };

describe('slowmo clock', () => {
  const c = makeSlowmoClock(spec);

  it('runs at 1 before the ramp and at `rate` from the bang on', () => {
    expect(c.rateAt(0)).toBe(1);
    expect(c.rateAt(spec.bangMs - spec.rampMs - 1)).toBe(1);
    expect(c.rateAt(spec.bangMs)).toBe(0.1);
    expect(c.rateAt(spec.bangMs + 5000)).toBe(0.1);
  });

  it('ramps down monotonically', () => {
    let last = 1;
    for (let i = 0; i <= 100; i += 1) {
      const r = c.rateAt(spec.bangMs - spec.rampMs + (spec.rampMs * i) / 100);
      expect(r).toBeLessThanOrEqual(last + 1e-12);
      last = r;
    }
    expect(last).toBeCloseTo(0.1, 12);
  });

  it('reads 0 at the bang, negative before, rate * dt after', () => {
    expect(c.worldMs(spec.bangMs)).toBeCloseTo(0, 9);
    expect(c.worldMs(spec.bangMs - 1000)).toBeLessThan(0);
    expect(c.worldMs(spec.bangMs + 1000)).toBeCloseTo(100, 9);
    expect(c.worldMs(spec.bangMs + 10_000)).toBeCloseTo(1000, 9);
  });

  it('is the integral of the rate (numeric check over the ramp)', () => {
    const a = spec.bangMs - spec.rampMs;
    const steps = 20_000;
    let area = 0;
    for (let i = 0; i < steps; i += 1) {
      const t0 = a + (spec.rampMs * i) / steps;
      const t1 = a + (spec.rampMs * (i + 1)) / steps;
      area += ((c.rateAt(t0) + c.rateAt(t1)) / 2) * (t1 - t0);
    }
    expect(c.worldMs(spec.bangMs) - c.worldMs(a)).toBeCloseTo(area, 6);
  });

  it('is continuous at both ramp edges', () => {
    const a = spec.bangMs - spec.rampMs;
    expect(Math.abs(c.worldMs(a + 1e-9) - c.worldMs(a - 1e-9))).toBeLessThan(1e-6);
    expect(Math.abs(c.worldMs(spec.bangMs + 1e-9) - c.worldMs(spec.bangMs - 1e-9))).toBeLessThan(1e-6);
  });

  it('inverts: filmMsAt(worldMs(t)) = t', () => {
    for (const t of [0, 5000, spec.bangMs - 30, spec.bangMs - 10, spec.bangMs - 1, spec.bangMs, spec.bangMs + 7, spec.bangMs + 9000]) {
      expect(c.filmMsAt(c.worldMs(t))).toBeCloseTo(t, 6);
    }
  });

  it('a one-frame ramp makes one second of film after the bang worth a tenth of a world second', () => {
    expect(c.worldMs(spec.bangMs + 1000) - c.worldMs(spec.bangMs)).toBeCloseTo(100, 9);
  });

  it('rejects a rate outside (0, 1]', () => {
    expect(() => makeSlowmoClock({ ...spec, rate: 0 })).toThrow();
    expect(() => makeSlowmoClock({ ...spec, rate: 1.5 })).toThrow();
  });

  it('a zero-length ramp is a hard bang', () => {
    const hard = makeSlowmoClock({ bangMs: 1000, rampMs: 0, rate: 0.5 });
    expect(hard.rateAt(999)).toBe(1);
    expect(hard.rateAt(1000)).toBe(0.5);
    expect(hard.worldMs(900)).toBeCloseTo(-100, 9);
    expect(hard.worldMs(1200)).toBeCloseTo(100, 9);
  });
});

describe('speed law (log band)', () => {
  const [b0, b1] = DEFAULT_SPEED_BAND.band;
  const [n0, n1] = DEFAULT_SPEED_BAND.nominal;

  it('maps the nominal ends to the band ends', () => {
    expect(bandSpeed(n0)).toBeCloseTo(b0, 12);
    expect(bandSpeed(n1)).toBeCloseTo(b1, 12);
  });

  it('squeezes a 600x spread into 6.5x and keeps the order', () => {
    expect(n1 / n0).toBe(600);
    expect(b1 / b0).toBeCloseTo(6.538, 3);
    const dust = bandSpeed(0.4);
    const sparks = bandSpeed(20);
    const jet = bandSpeed(100);
    expect(dust).toBeLessThan(sparks);
    expect(sparks).toBeLessThan(jet);
    expect(jet / dust).toBeLessThan(6.6);
  });

  it('is monotonic and clamps outside the nominal range', () => {
    let last = 0;
    for (let v = 0.2; v <= 120; v *= 1.1) {
      const s = bandSpeed(v);
      expect(s).toBeGreaterThanOrEqual(last);
      last = s;
    }
    expect(bandSpeed(1e-9)).toBeCloseTo(b0, 12);
    expect(bandSpeed(1e9)).toBeCloseTo(b1, 12);
  });

  it('stands still for zero and negative speeds', () => {
    expect(bandSpeed(0)).toBe(0);
    expect(bandSpeed(-3)).toBe(0);
  });
});
