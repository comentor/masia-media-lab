import { beforeAll, describe, expect, it } from 'vitest';
import { buildCity, type City } from '../src/city';
import { flightPath, MINI_FLIGHT, rungIndexAt, type FlightPath, type FlightVariant, type Rung } from '../src/flight';
import { cityRungs, planRungs, type RungPlan } from '../src/rungs';
import { MIN_CLEARANCE_M, obstaclesOf, pathClearance, type Obstacles } from '../src/clearance';
import { measureMotion } from '../src/motion';
import { mulberry32 } from '../src/rng';
import { add, dot, len, mul, norm, rotateAround, sub, type Vec3 } from '../src/vec3';
import { variantOf } from '../src/world';

/**
 * The first law, the miniature's: the flight as it was before the film's law came, kept as it was because the film's law
 * turns the camera faster on four rungs (README, "The flight"). `flight.test.ts` holds the film's law; this file holds the
 * first one, with the numbers it was pinned to, and what tells the two apart.
 */
let city: City;
let plan: RungPlan;
let path: FlightPath;
let obstacles: Obstacles;
beforeAll(() => {
  city = buildCity(1);
  obstacles = obstaclesOf(city);
  plan = planRungs(city, MINI_FLIGHT, obstacles);
  path = flightPath(plan.rungs, MINI_FLIGHT);
});

const fps = MINI_FLIGHT.fps;
const look = (t: number): Vec3 => { const c = path.cameraAt(t); return norm(sub(c.target, c.position)); };

describe('first law: the path is a pure function of time', () => {
  it('any frame, any order, twice: identical cameras', () => {
    const order = Array.from({ length: path.frames }, (_, i) => i);
    const rng = mulberry32(99);
    const shuffled = [...order].sort(() => rng() - 0.5);
    const forward = order.map((i) => path.cameraAt(path.frameTime(i)));
    const scrambled = new Map(shuffled.map((i) => [i, path.cameraAt(path.frameTime(i))]));
    for (const i of order) expect(scrambled.get(i)).toEqual(forward[i]);
  });

  it('is 6 s at 30 fps: 180 frames, frame i is at i / fps', () => {
    expect(path.frames).toBe(180);
    expect(path.frameTime(45)).toBeCloseTo(1.5, 12);
  });

  it('is the same path whether the rungs are planned or handed over: the plan carries the path it measured', () => {
    expect(plan.path.cameraAt(2.3)).toEqual(path.cameraAt(2.3));
  });
});

describe('first law: beats land on the right frames', () => {
  it('four beats in order: sphere, grono, node, city; windows do not overlap and cover the flight', () => {
    expect(path.beats.map((b) => b.id)).toEqual(['sphere', 'grono', 'node', 'city']);
    expect(path.beats[0]!.start).toBe(0);
    expect(path.beats.at(-1)!.end).toBe(MINI_FLIGHT.seconds);
    for (let i = 1; i < path.beats.length; i += 1) expect(path.beats[i]!.start).toBeGreaterThan(path.beats[i - 1]!.end - 1e-12);
  });

  it('each beat reports frames that are inside the flight and inside its own window', () => {
    for (const b of path.beats) {
      expect(b.frameStart).toBeGreaterThanOrEqual(0);
      expect(b.frameEnd).toBeLessThanOrEqual(path.frames - 1);
      expect(b.frameStart).toBeLessThanOrEqual(b.frameAt);
      expect(b.frameAt).toBeLessThanOrEqual(b.frameEnd);
      expect(b.frameStart / fps).toBeGreaterThanOrEqual(b.start - 1e-9);
      expect(b.frameEnd / fps).toBeLessThanOrEqual(b.end + 1e-9);
    }
  });

  it('frameAt is the frame nearest to the beat time: round(at * fps)', () => {
    for (const b of path.beats) expect(b.frameAt).toBe(Math.min(path.frames - 1, Math.round(b.at * fps)));
  });

  it('on the beat frame the eye is at the rung distance (middle rungs exactly, within one frame of drift)', () => {
    for (const b of path.beats.slice(1, 3)) {
      const rung = path.rungs.find((r) => r.id === b.id) as Rung;
      const d = path.cameraAt(path.frameTime(b.frameAt)).distance;
      expect(Math.abs(Math.log(d / rung.distance))).toBeLessThan(path.beatSpeed / fps + 1e-9);
    }
    const first = path.cameraAt(0);
    expect(first.distance).toBeCloseTo(path.rungs[0]!.distance, 6);
  });

  it('inside a beat the camera slows to a quarter of cruise speed', () => {
    for (const b of path.beats.slice(1, 3)) {
      const h = 1e-4;
      const v = (path.lnDistanceAt(b.at + h) - path.lnDistanceAt(b.at - h)) / (2 * h);
      expect(v).toBeCloseTo(path.beatSpeed, 6);
    }
    expect(path.beatSpeed / path.cruise).toBeGreaterThan(0.22);
    expect(path.beatSpeed / path.cruise).toBeLessThan(0.34);
  });

  it('every fly-out has the same mean speed: the time between beats is proportional to the zoom between them', () => {
    const [grono, node, city_] = [path.beats[1]!, path.beats[2]!, path.beats[3]!];
    const l = (s: number): number => path.lnDistanceAt(s);
    const a = (l(node.start) - l(grono.end)) / (node.start - grono.end);
    const b = (l(city_.start) - l(node.end)) / (city_.start - node.end);
    expect(a / b).toBeGreaterThan(0.97);
    expect(a / b).toBeLessThan(1.03);
  });
});

describe('first law: the move itself', () => {
  const samples = (): number[] => Array.from({ length: path.frames * 4 + 1 }, (_, i) => i / (fps * 4));

  it('zooms out for the whole flight: ln D never decreases, and ends on the city rung plus the final drift', () => {
    let prev = -Infinity;
    for (const s of samples()) { const v = path.lnDistanceAt(s); expect(v).toBeGreaterThanOrEqual(prev - 1e-12); prev = v; }
    const end = path.cameraAt(MINI_FLIGHT.seconds).distance;
    expect(Math.log(end / path.rungs.at(-1)!.distance)).toBeCloseTo(MINI_FLIGHT.finalDriftLn, 6);
  });

  it('the view never jumps: the look direction turns less than 2.5 degrees between frames', () => {
    let worst = 0;
    for (let i = 1; i < path.frames; i += 1) worst = Math.max(worst, Math.acos(Math.min(1, dot(look(path.frameTime(i - 1)), look(path.frameTime(i))))));
    expect((worst * 180) / Math.PI).toBeLessThan(2.5);
  });

  it('the planned eye keeps at least MIN_CLEARANCE_M from every home, disc, avenue, hoop and the skin, on every frame', () => {
    expect(pathClearance(obstacles, path, 1)).toBeGreaterThanOrEqual(MIN_CLEARANCE_M);
    expect(plan.clearanceM).toBeGreaterThanOrEqual(MIN_CLEARANCE_M);
  });

  it('the preferred side alone would clip something: that is why the side is planned', () => {
    expect(pathClearance(obstacles, flightPath(cityRungs(city, 0), MINI_FLIGHT), 1)).toBeLessThan(MIN_CLEARANCE_M);
    expect(plan.swingDeg).not.toBe(0);
    expect(plan.tried).toBeGreaterThan(1);
  });

  it('near and far planes follow the distance, so depth keeps its precision from 57 m to 60 km', () => {
    const c0 = path.cameraAt(0);
    const c1 = path.cameraAt(MINI_FLIGHT.seconds);
    expect(c0.near).toBeCloseTo(Math.max(0.3, c0.distance / 200), 12);
    expect(c1.near).toBeGreaterThan(100);
    expect(c1.far).toBeGreaterThan(3 * c1.distance - 1);
  });

  it('rungs must be in order: a rung that is not further out is refused', () => {
    const r = cityRungs(city);
    const swapped = r.map((x) => (x.id === 'sphere' ? { ...x, distance: r[1]!.distance * 2 } : x));
    expect(() => flightPath(swapped, MINI_FLIGHT)).toThrow(/not further out/);
  });
});

describe('first law: what tells it from the film\'s law', () => {
  const film: FlightVariant = { ...MINI_FLIGHT, id: 'mini-film', law: 'film' };
  const lnD = (): number[] => path.rungs.map((r) => Math.log(r.distance));

  it('the rung index is linear in ln D between neighbouring rungs, and stops at the last index', () => {
    const l = lnD();
    const line = (L: number): number => {
      if (L <= l[0]!) return 0;
      if (L >= l.at(-1)!) return l.length - 1;
      let k = 0;
      while (k < l.length - 2 && L >= l[k + 1]!) k += 1;
      return k + (L - l[k]!) / (l[k + 1]! - l[k]!);
    };
    for (let i = 0; i < path.frames; i += 3) {
      const t = path.frameTime(i);
      const expected = line(path.lnDistanceAt(t));
      expect(path.cameraAt(t).rung).toBeCloseTo(expected, 9);
      expect(path.rungAt(t)).toBeCloseTo(expected, 9);
    }
    expect(path.cameraAt(MINI_FLIGHT.seconds).rung).toBe(l.length - 1);
    expect(rungIndexAt(l, l[2]! + 0.5 * (l[3]! - l[2]!), 'first')).toBeCloseTo(2.5, 12);
    expect(rungIndexAt(l, l.at(-1)! + 1, 'first')).toBe(l.length - 1);
  });

  it('the film\'s law reads the same ln D differently on these rungs: its index is the inverse of a monotone cubic, not a line', () => {
    const l = lnD();
    const mid = l[2]! + 0.5 * (l[3]! - l[2]!);
    expect(Math.abs(rungIndexAt(l, mid, 'film') - rungIndexAt(l, mid, 'first'))).toBeGreaterThan(0.05);
    const other = flightPath(plan.rungs, film);
    let apart = 0;
    for (let t = 0; t <= MINI_FLIGHT.seconds; t += 0.1) apart = Math.max(apart, Math.abs(other.rungAt(t) - path.rungAt(t)));
    expect(apart).toBeGreaterThan(0.05);
  });

  it('the orbit about "up" is one eased turn of 0.3 rad over the flight: none at the start, all of it at the end', () => {
    const first = path.rungs[0]!;
    const c0 = path.cameraAt(0);
    expect(len(sub(c0.position, add(first.target, mul(first.dir, first.distance))))).toBeLessThan(1e-6);
    const last = path.rungs.at(-1)!;
    const end = path.cameraAt(MINI_FLIGHT.seconds);
    const turned = rotateAround(last.dir, last.up, 0.3);
    expect(len(sub(end.position, add(last.target, mul(turned, end.distance))))).toBeLessThan(1e-6 * end.distance);
  });

  it('"up" of the rungs is left as it is, not turned into one hemisphere', () => {
    const flipped = plan.rungs.map((r) => (r.id === 'city' ? { ...r, up: [0, -1, 0] as Vec3 } : r));
    expect(flightPath(flipped, MINI_FLIGHT).rungs.find((r) => r.id === 'city')!.up).toEqual([0, -1, 0]);
    expect(dot(flightPath(flipped, film).rungs.find((r) => r.id === 'city')!.up, [0, 1, 0])).toBeCloseTo(1, 12);
  });

  it('every middle rung is a stop, even with a beat of 0 s; under the film\'s law a stop with no beat is passed through', () => {
    const shut: FlightVariant = { ...MINI_FLIGHT, beatS: { grono: 0, node: 0.5 } };
    const p = flightPath(plan.rungs, shut);
    expect(p.beats.map((b) => b.id)).toEqual(['sphere', 'grono', 'node', 'city']);
    const g = p.beats[1]!;
    expect(g.end - g.start).toBe(0);
    expect(flightPath(plan.rungs, { ...shut, law: 'film' }).beats.map((b) => b.id)).toEqual(['sphere', 'node', 'city']);
  });

  it('a film layer flies it: the layer\'s variant is the miniature\'s law with the layer\'s own times', () => {
    const v = variantOf({ seed: 1, flightS: 12, holdS: 0.6, gronoS: 0.5, nodeS: 0.5, finalS: 1.2 });
    expect(v.law).toBe('first');
    expect(v.rungs).toEqual(MINI_FLIGHT.rungs);
  });
});

describe('first law: the numbers the README quotes, as bounds', () => {
  /** One flight of the miniature's four rungs, `seconds` long with the layer's default times, on seed 1. */
  const measured = (seconds: number): ReturnType<typeof measureMotion> => {
    const v = variantOf({ seed: 1, flightS: seconds, holdS: 0.6, gronoS: 0.5, nodeS: 0.5, finalS: 1.2 });
    const p = planRungs(city, v, obstacles).path;
    return measureMotion(p.cameraAt, p.frames, v.fps);
  };
  const within = (value: number, want: number): void => { expect(Math.abs(value / want - 1), `${value} for ${want}`).toBeLessThan(0.04); };

  it('6 s: the view turns at most 50.5 deg/s and changes that by 404 deg/s per second, slides 2.18 frame heights a second and twists 8.3 deg/s', () => {
    const m = measured(6);
    within(m.turn.peak, 50.5);
    within(m.turnAccel.peak, 404);
    within(m.slide.peak, 2.18);
    within(Math.abs(m.twist.peak), 8.3);
  });

  it('12 s: 18.6 deg/s, change 57, slide 0.85, twist 3.0', () => {
    const m = measured(12);
    within(m.turn.peak, 18.6);
    within(m.turnAccel.peak, 57);
    within(m.slide.peak, 0.85);
    within(Math.abs(m.twist.peak), 3.0);
  });

  it('20 s: 10.1 deg/s, change 17, slide 0.46, twist 1.6', () => {
    const m = measured(20);
    within(m.turn.peak, 10.1);
    within(m.turnAccel.peak, 17);
    within(m.slide.peak, 0.46);
    within(Math.abs(m.twist.peak), 1.6);
  });
});
