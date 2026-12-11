import { describe, expect, it } from 'vitest';
import { constantSpeed, makeSlowmoClock, planInterpolation, ptsOf, uniformBakeError } from '../src/interp.ts';

const close = (a: number[], b: number[], digits = 9) => {
  expect(a).toHaveLength(b.length);
  a.forEach((v, i) => expect(v).toBeCloseTo(b[i] as number, digits));
};

describe('x10 slow motion on the clip\'s own frame rate', () => {
  // 25 frames at 24 fps = 1 s of source, played 10 s long on a 24 fps timeline
  const plan = planInterpolation({ source: { fps: 24, frames: 25 }, targetFps: 24, durationS: 10, law: constantSpeed(0.1) });

  it('asks for tau = 0.1 ... 0.9 between every source pair, and copies the originals', () => {
    expect(plan.frames).toHaveLength(240);
    expect(plan.counts).toEqual({ exact: 24, interp: 216, hold: 0 });
    expect(plan.requests).toHaveLength(24);
    for (const [i, r] of plan.requests.entries()) {
      expect(r.j).toBe(i);
      close(r.taus, [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9]);
    }
    expect(plan.interpolated).toBe(216);
  });

  it('puts an exact frame every tenth output frame, on the right source frame', () => {
    const exact = plan.frames.filter((f) => f.kind === 'exact');
    expect(exact.map((f) => f.index)).toEqual(Array.from({ length: 24 }, (_, i) => i * 10));
    expect(exact.map((f) => f.j)).toEqual(Array.from({ length: 24 }, (_, i) => i));
    expect(exact.every((f) => f.tau === 0)).toBe(true);
  });

  it('plans instants a uniform x10 bake can hit', () => {
    expect(uniformBakeError(plan, 24, 10)).toMatchObject({ missed: 0, of: 216 });
  });
});

describe('x10 slow motion on a 60 fps export', () => {
  const plan = planInterpolation({ source: { fps: 24, frames: 25 }, targetFps: 60, durationS: 10, law: constantSpeed(0.1) });

  it('wants 24 in-between instants per source pair: tau steps of 0.04', () => {
    expect(plan.frames).toHaveLength(600);
    expect(plan.counts.exact).toBe(24);
    const first = plan.requests[0]!;
    expect(first.taus).toHaveLength(24);
    close(first.taus, Array.from({ length: 24 }, (_, i) => 0.04 * (i + 1)));
  });

  it('is where a uniform x10 bake is off the grid, by up to 1.7 ms, and x25 is not', () => {
    const ten = uniformBakeError(plan, 24, 10);
    expect(ten.missed).toBeGreaterThan(0);
    expect(ten.maxTauError).toBeCloseTo(0.04, 6);
    expect(ten.maxMs).toBeCloseTo((0.04 / 24) * 1000, 4);
    expect(uniformBakeError(plan, 24, 25).missed).toBe(0);
  });
});

describe('hard cuts and the end of the clip', () => {
  it('holds the nearer frame instead of blending across a cut', () => {
    const plan = planInterpolation({ source: { fps: 24, frames: 10, cuts: [5] }, targetFps: 24, durationS: 2, law: constantSpeed(0.25) });
    const around = plan.frames.filter((f) => f.srcS * 24 > 4 && f.srcS * 24 < 5);
    expect(around.map((f) => `${f.kind}:${f.j}`)).toEqual(['hold:4', 'hold:5', 'hold:5']); // s = 4.25, 4.5, 4.75
    expect(plan.frames.some((f) => f.kind === 'interp' && f.j === 4)).toBe(false);
    expect(plan.frames.filter((f) => f.kind === 'interp' && f.j === 3).length).toBeGreaterThan(0); // other pairs still blend
  });

  it('shows the last frame for instants past the end of the clip', () => {
    const plan = planInterpolation({ source: { fps: 24, frames: 5 }, targetFps: 24, durationS: 2, law: constantSpeed(1) });
    expect(plan.frames).toHaveLength(48);
    const tail = plan.frames.slice(4);
    expect(tail.every((f) => f.kind === 'exact' && f.j === 4)).toBe(true);
  });

  it('rejects a source or target it cannot plan', () => {
    expect(() => planInterpolation({ source: { fps: 0, frames: 5 }, targetFps: 24, durationS: 1, law: constantSpeed(1) })).toThrow();
    expect(() => constantSpeed(0)).toThrow();
  });
});

describe('timestamps', () => {
  it('ptsOf is the last tick strictly before the instant', () => {
    expect(ptsOf(0)).toBe(0);
    expect(ptsOf(1)).toBe(89999);
    expect(ptsOf(1 / 24)).toBe(3749);
    expect(ptsOf(0.1)).toBe(8999); // 0.1 sits on a tick: strictly before means the tick before
    for (const t of [1 / 60, 0.5, 1 / 3, 12.345]) {
      const p = ptsOf(t);
      expect(p / 90000).toBeLessThan(t);
      expect(t - p / 90000).toBeLessThanOrEqual(1 / 90000 + 1e-12);
    }
  });

  it('every plan has strictly increasing PTS', () => {
    const clock = makeSlowmoClock({ switchS: 2, rampS: 1, rate: 0.1 });
    for (const [fps, law] of [[24, constantSpeed(0.1)], [60, constantSpeed(0.37)], [59.94, clock.sourceAt]] as const) {
      const plan = planInterpolation({ source: { fps: 24, frames: 49 }, targetFps: fps, durationS: 6, law });
      for (let i = 1; i < plan.frames.length; i++) expect((plan.frames[i] as { pts: number }).pts).toBeGreaterThan((plan.frames[i - 1] as { pts: number }).pts);
    }
  });
});

describe('slow-motion clock: real time, an eased brake, then x10', () => {
  const clock = makeSlowmoClock({ switchS: 3, rampS: 1, rate: 0.1 });

  it('runs at 1, eases down, and holds the slow rate', () => {
    expect(clock.rateAt(0)).toBe(1);
    expect(clock.rateAt(1.99)).toBe(1);
    expect(clock.rateAt(3)).toBe(0.1);
    expect(clock.rateAt(10)).toBe(0.1);
    let prev = 1;
    for (let s = 2; s <= 3; s += 0.05) {
      const r = clock.rateAt(s);
      expect(r).toBeLessThanOrEqual(prev + 1e-12);
      prev = r;
    }
  });

  it('is the integral of the rate: continuous, increasing, and slope = rate', () => {
    expect(clock.sourceAt(1)).toBe(1);
    expect(clock.sourceAt(2)).toBe(2);
    let prev = -1;
    for (let s = 0; s <= 8; s += 0.01) {
      const v = clock.sourceAt(s);
      expect(v).toBeGreaterThan(prev);
      prev = v;
      const h = 1e-6;
      const slope = (clock.sourceAt(s + h) - clock.sourceAt(s)) / h;
      expect(slope).toBeCloseTo(clock.rateAt(s + h / 2), 3);
    }
    expect(clock.sourceAt(8) - clock.sourceAt(7)).toBeCloseTo(0.1, 9);
  });

  it('inverts', () => {
    for (const s of [0.5, 2, 2.4, 2.9, 3, 5, 9]) expect(clock.outAt(clock.sourceAt(s))).toBeCloseTo(s, 7);
  });

  it('supports a hard switch', () => {
    const hard = makeSlowmoClock({ switchS: 2, rampS: 0, rate: 0.1 });
    expect(hard.sourceAt(2)).toBe(2);
    expect(hard.sourceAt(4)).toBeCloseTo(2.2, 12);
    expect(hard.rateAt(2.0001)).toBe(0.1);
  });

  it('gives a plan no uniform bake can match', () => {
    const plan = planInterpolation({ source: { fps: 24, frames: 97 }, targetFps: 60, durationS: 6, law: clock.sourceAt });
    expect(plan.counts.exact + plan.counts.interp).toBe(plan.frames.length);
    const miss = uniformBakeError(plan, 24, 10);
    expect(miss.missed).toBeGreaterThan(miss.of * 0.3);
  });
});
