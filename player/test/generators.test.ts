import { describe, expect, it } from 'vitest';
import { areaOf } from '../src/gen/index.ts';
import { GENERATORS, highwayBoltAt, highwayMarks, resolveGeneratorParams } from '@masia-media-lab/spec';
import * as spec from '@masia-media-lab/spec';
import { DRAWERS, ENGINE_IDS, GENERATOR_IDS, dotX, drawGenerator, gosperBoundary, gosperCells, gosperOutline, hash2, hashSeed, makeStars, makeTraffic, mulberry32, starAt } from '../src/engine.ts';
import { recordingSurface } from './helpers/recording.ts';
import { markingsOf } from '../src/gen/highway.ts';

describe('seeded randomness', () => {
  it('mulberry32 is a pure function of its seed', () => {
    const a = mulberry32(42);
    const b = mulberry32(42);
    for (let i = 0; i < 100; i += 1) expect(a()).toBe(b());
    expect(mulberry32(42)()).not.toBe(mulberry32(43)());
  });

  it('pins the first values so a change of algorithm is noticed', () => {
    const r = mulberry32(1);
    expect([r(), r(), r()].map((x) => Math.round(x * 1e6) / 1e6)).toEqual([0.627074, 0.002736, 0.527447]);
  });

  it('stays in [0, 1)', () => {
    const r = mulberry32(99);
    for (let i = 0; i < 10_000; i += 1) {
      const x = r();
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThan(1);
    }
  });

  it('hashSeed and hash2 are stable and spread', () => {
    expect(hashSeed('stars')).toBe(hashSeed('stars'));
    expect(hashSeed('stars')).not.toBe(hashSeed('starz'));
    expect(hash2(3, 4)).toBe(hash2(3, 4));
    expect(hash2(3, 4)).not.toBe(hash2(4, 3));
  });
});

describe('gosper island', () => {
  it('has 7^n distinct cells', () => {
    for (const n of [0, 1, 2, 3, 4]) {
      const cells = gosperCells(n);
      expect(cells.length).toBe(7 ** n);
      expect(new Set(cells.map(([a, b]) => `${a},${b}`)).size).toBe(7 ** n);
    }
  });

  it('has a boundary of 6 * 3^n edges, one simple closed loop', () => {
    for (const n of [1, 2, 3, 4]) {
      const loop = gosperBoundary(gosperCells(n));
      expect(loop.length).toBe(6 * 3 ** n);
      expect(new Set(loop.map(([a, b]) => `${a},${b}`)).size).toBe(loop.length); // simple: no vertex twice
    }
  });

  it('normalises the outline into the unit box, centred', () => {
    const o = gosperOutline(4);
    const xs = o.points.map((p) => p.x);
    const ys = o.points.map((p) => p.y);
    expect(Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys))).toBeCloseTo(1, 9);
    expect((Math.max(...xs) + Math.min(...xs)) / 2).toBeCloseTo(0, 9);
    expect(o.cells).toBe(2401);
    expect(o.edges).toBe(486);
  });

  it('is a fractal: the perimeter grows by about sqrt(3) per level while the area converges', () => {
    const perimeter = (n: number) => {
      const p = gosperOutline(n).points;
      let len = 0;
      for (let i = 0; i < p.length; i += 1) {
        const q = p[(i + 1) % p.length]!;
        len += Math.hypot(q.x - p[i]!.x, q.y - p[i]!.y);
      }
      return len;
    };
    const growth = perimeter(4) / perimeter(3);
    expect(growth).toBeGreaterThan(1.1);
    expect(growth).toBeLessThan(Math.sqrt(3) + 0.05);
  });

  it('is identical on every call', () => {
    expect(gosperOutline(3).points).toEqual(gosperOutline(3).points);
  });

  it("is the spec's geometry, re-exported: the engine's names keep working", () => {
    expect(gosperCells).toBe(spec.gosperCells);
    expect(gosperBoundary).toBe(spec.gosperBoundary);
    expect(gosperOutline(3)).toEqual(spec.gosperOutline(3));
  });
});

describe('starfield', () => {
  const area = areaOf(1280, 720);

  it('is deterministic per seed', () => {
    expect(makeStars(5, 200, area, 14)).toEqual(makeStars(5, 200, area, 14));
    expect(makeStars(5, 200, area, 14)).not.toEqual(makeStars(6, 200, area, 14));
  });

  it('drifts at the requested MEAN speed, inside the 6.5x band', () => {
    const speeds = makeStars(9, 500, area, 14).map((s) => s.speed);
    expect(speeds.reduce((a, b) => a + b, 0) / speeds.length).toBeCloseTo(14, 9);
    expect(Math.max(...speeds) / Math.min(...speeds)).toBeLessThanOrEqual(6.54 + 1e-9);
    expect(Math.min(...speeds)).toBeGreaterThan(0);
  });

  it('drifts left for a negative drift and not at all for zero', () => {
    expect(makeStars(9, 50, area, -10).every((s) => s.speed < 0)).toBe(true);
    expect(makeStars(9, 50, area, 0).every((s) => s.speed === 0)).toBe(true);
  });

  it('wraps at the area edge and never leaves it', () => {
    const stars = makeStars(3, 100, area, 14);
    for (const s of stars) {
      for (const t of [0, 1000, 60_000, 3_600_000]) {
        const p = starAt(s, area, t, 0.5);
        expect(p.x).toBeGreaterThanOrEqual(area.x0);
        expect(p.x).toBeLessThan(area.x1);
        expect(p.alpha).toBeGreaterThan(0);
        expect(p.alpha).toBeLessThanOrEqual(1);
      }
    }
    const s = stars[0]!;
    expect(starAt(s, area, 0, 0).x).toBeCloseTo(area.x0 + s.x, 9);
  });
});

describe('traffic', () => {
  const area = areaOf(1280, 720);
  const build = (seed = 5) => makeTraffic(seed, 70, 6, area, 0.4, 0.72, 0.12 * area.w);

  it('builds the same lanes and dots from the same seed', () => {
    expect(build()).toEqual(build());
    expect(build()).not.toEqual(build(6));
  });

  it('spreads the lanes evenly over the band, each with a direction, and puts every dot on a lane', () => {
    const t = build();
    expect(t.lanes).toHaveLength(6);
    expect(t.lanes[0]!.y).toBeCloseTo(0.4 * 720, 9);
    expect(t.lanes[5]!.y).toBeCloseTo(0.72 * 720, 9);
    expect(t.lanes.every((l) => l.dir === 1 || l.dir === -1)).toBe(true);
    expect(t.dots).toHaveLength(70);
    expect(t.dots.every((d) => d.lane >= 0 && d.lane < 6 && d.phase >= 0 && d.phase < 1)).toBe(true);
  });

  it('moves at the requested mean speed, lanes within the 6.5x band', () => {
    const t = build();
    const mean = t.dots.reduce((sum, d) => sum + t.lanes[d.lane]!.speed, 0) / t.dots.length;
    expect(mean).toBeCloseTo(0.12 * 1280, 6);
    const speeds = t.lanes.map((l) => l.speed);
    expect(Math.max(...speeds) / Math.min(...speeds)).toBeLessThanOrEqual(6.54 + 1e-9);
  });

  it('keeps a dot inside the drawn area, wraps, and moves continuously', () => {
    const t = build();
    const d = t.dots[0]!;
    const lane = t.lanes[d.lane]!;
    let last = dotX(d, lane, area, 0);
    for (let ms = 33; ms <= 60_000; ms += 33) {
      const x = dotX(d, lane, area, ms);
      expect(x).toBeGreaterThanOrEqual(area.x0);
      expect(x).toBeLessThan(area.x1);
      const step = Math.abs(x - last);
      expect(Math.min(step, area.x1 - area.x0 - step)).toBeLessThan(lane.speed * 0.034 + 1e-9); // a wrap is not a jump
      last = x;
    }
  });
});

describe('the generator table of the spec', () => {
  it('has a drawing function for every id the spec lists', () => {
    expect([...GENERATOR_IDS].sort()).toEqual([...GENERATORS].sort());
    for (const id of GENERATORS) expect(typeof DRAWERS[id]).toBe('function');
  });

  it('draws every generator that needs nothing from the host with only its defaults, without throwing', () => {
    for (const id of GENERATORS.filter((g) => g !== 'city' && !(ENGINE_IDS as readonly string[]).includes(g))) {
      const s = recordingSurface();
      expect(drawGenerator(id, s.ctx, areaOf(1280, 720), undefined, 1234)).toBe(true);
      expect(s.log.length).toBeGreaterThan(0);
    }
  });

  it('says it could not draw a city layer when the host handed it no world (the city has its own tests: city.test.ts)', () => {
    const s = recordingSurface();
    expect(drawGenerator('city', s.ctx, areaOf(1280, 720), undefined, 1234)).toBe(false);
    expect(s.log).toEqual([]);
  });

  it('says it could not draw a scene engine whose shot the host did not prepare (the engines have their own tests: engines.test.ts)', () => {
    for (const id of ENGINE_IDS) {
      const s = recordingSurface();
      expect(drawGenerator(id, s.ctx, areaOf(1280, 720), undefined, 1234)).toBe(false);
      expect(s.log).toEqual([]);
    }
  });

  it('refuses an unknown id so the caller can draw a placeholder', () => {
    const s = recordingSurface();
    expect(drawGenerator('plasma', s.ctx, areaOf(1280, 720), undefined, 0)).toBe(false);
    expect(s.log).toEqual([]);
  });

  it('is a pure function of (id, params, time): two draws log the same calls', () => {
    for (const id of GENERATORS) {
      const draw = () => {
        const s = recordingSurface();
        drawGenerator(id, s.ctx, areaOf(1280, 720), { seed: 4 }, 4321);
        return s.log;
      };
      expect(draw()).toEqual(draw());
    }
  });

  it('adds the reserved timeOffsetMs to the time, so a split scene stays continuous', () => {
    const draw = (params: Record<string, number>, t: number) => {
      const s = recordingSurface();
      drawGenerator('starfield', s.ctx, areaOf(1280, 720), params, t);
      return s.log;
    };
    expect(draw({ timeOffsetMs: 1500 }, 500)).toEqual(draw({}, 2000));
    expect(draw({ timeOffsetMs: 1500 }, 500)).not.toEqual(draw({}, 500));
  });

  it('fills the spec defaults in before drawing', () => {
    expect(resolveGeneratorParams('traffic', { lanes: 3 })).toMatchObject({ lanes: 3, count: 60, seed: 1, timeOffsetMs: 0 });
  });
});

describe('gradient', () => {
  const area = areaOf(1280, 720);
  const line = (angleDeg: number) => {
    const s = recordingSurface();
    drawGenerator('gradient', s.ctx, area, { angleDeg }, 0);
    const call = s.log.find((l) => l.startsWith('createLinearGradient('))!;
    const args = call.slice(call.indexOf('(') + 1, call.indexOf(')'));
    return args.split(',').map(Number) as [number, number, number, number];
  };

  it('runs top to bottom at 180 degrees, as CSS does, through the frame centre', () => {
    const [x0, y0, x1, y1] = line(180);
    expect([x0, x1]).toEqual([640, 640]);
    expect(y0).toBeCloseTo(0, 9);
    expect(y1).toBeCloseTo(720, 9);
  });

  it('runs left to right at 90 degrees and bottom to top at 0', () => {
    const [ax0, ay0, ax1, ay1] = line(90);
    expect(ay0).toBeCloseTo(360, 9);
    expect(ay1).toBeCloseTo(360, 9);
    expect(ax0).toBeCloseTo(0, 9);
    expect(ax1).toBeCloseTo(1280, 9);
    const [, by0, , by1] = line(0);
    expect(by0).toBeCloseTo(720, 9);
    expect(by1).toBeCloseTo(0, 9);
  });
});

describe('highway', () => {
  const area = areaOf(1920, 1080);
  const draw = (params: Record<string, number | string>, tMs: number) => {
    const s = recordingSurface(1920, 1080);
    expect(drawGenerator('highway', s.ctx, area, params, tMs)).toBe(true);
    return s.log;
  };
  /** The points of the paths a log draws, in frame px. */
  const points = (log: string[]) =>
    log.filter((l) => l.startsWith('moveTo(') || l.startsWith('lineTo(')).map((l) => l.slice(l.indexOf('(') + 1, -1).split(',').map(Number) as [number, number]);

  it('paints the marks as one path filled once, in the matte paint, where the road picture lies', () => {
    const log = draw({ part: 'marks' }, 0);
    expect(log.filter((l) => l.startsWith('fill('))).toHaveLength(1);
    expect(log.filter((l) => l.startsWith('closePath('))).toHaveLength(7);
    expect(log).toContain('fillStyle=rgba(222,220,236,0.6)');
    const m = markingsOf(resolveGeneratorParams('highway', {}));
    const want = highwayMarks(m).flatMap((s) => s.points);
    const got = points(log);
    expect(got).toHaveLength(want.length);
    // the road's px are k frame heights each, from the road's left and top edges
    const k = 0.0010787 * 1080;
    const [x, y] = want[0]!;
    expect(got.some(([gx, gy]) => Math.abs(gx - x * k) < 1e-6 && Math.abs(gy - (-0.00108 * 1080 + y * k)) < 1e-6)).toBe(true);
    // the road drifts left over the span: the same mark is further left at the end
    const end = points(draw({ part: 'marks' }, 16800));
    expect(end[0]![0]).toBeCloseTo(got[0]![0] - 0.05876 * 1080, 6);
    expect(end[0]![1]).toBeCloseTo(got[0]![1], 9);
  });

  it('draws no bolt before take-off, its trail and flash as it leaves, the twinkle where it vanishes, nothing once it is over', () => {
    const quiet = draw({ part: 'bolt' }, 11000);
    expect(quiet.filter((l) => l.startsWith('stroke(') || l.startsWith('fillRect('))).toEqual([]);
    const leaving = draw({ part: 'bolt' }, 11428 + 150);
    expect(leaving.filter((l) => l.startsWith('stroke(')).length).toBeGreaterThan(2);
    expect(leaving).toContain('globalCompositeOperation=lighter');
    expect(leaving.some((l) => l.startsWith('createRadialGradient('))).toBe(true);
    const vanishing = draw({ part: 'bolt' }, 13450);
    expect(vanishing.filter((l) => l.startsWith('stroke(')).length).toBeGreaterThan(0);
    expect(draw({ part: 'bolt' }, 16000).filter((l) => l.startsWith('stroke(') || l.startsWith('fillRect('))).toEqual([]);
    // it starts at the take-off point (road px to frame px), and its clock is the layer's plus timeOffsetMs
    const k = 0.0010787 * 1080;
    const left = (t: number) => -0.05876 * 1080 * (t / 16800);
    const head = points(draw({ part: 'bolt' }, 11428 + 34))[0]!;
    const from = highwayBoltAt({ x: 1114.09, y: 506.64 }, { boltMs: 11428, boltEndMs: 13450.4 }, 11428 + 34);
    expect(head[0]).toBeCloseTo(left(11428 + 34) + from.x * k, 6);
    expect(head[1]).toBeCloseTo(-0.00108 * 1080 + from.y * k, 6);
    expect(draw({ part: 'bolt', timeOffsetMs: 11428 }, 150)).toEqual(leaving);
  });

  it('leaves the context as it found it', () => {
    const log = draw({ part: 'bolt' }, 11428 + 150);
    expect(log.filter((l) => l === 'save()').length).toBe(log.filter((l) => l === 'restore()').length);
  });
});
