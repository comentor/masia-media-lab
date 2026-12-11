import { beforeAll, describe, expect, it } from 'vitest';
import { buildCity, type City } from '../src/city';
import { fitDistance, flightPath, FOV_DEG, MINI_FLIGHT, type FlightPath, type Rung } from '../src/flight';
import { cityRungs, planRungs, type RungPlan } from '../src/rungs';
import { clearanceAt, MIN_CLEARANCE_M, obstaclesOf, pathClearance, type Obstacles } from '../src/clearance';
import { mulberry32 } from '../src/rng';
import { dot, norm, sub, type Vec3 } from '../src/vec3';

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

describe('flight: the path is a pure function of time', () => {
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
});

describe('flight: beats land on the right frames', () => {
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

describe('flight: the move itself', () => {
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

  it('the planned eye keeps at least ${MIN_CLEARANCE_M} m from every home, disc, avenue, hoop and the skin, on every frame', () => {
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
    expect(() => flightPath([r[1]!, r[0]!], MINI_FLIGHT)).toThrow(/not further out/);
  });
});

describe('flight: framing helpers', () => {
  it('a 35 mm lens on a 24 mm frame is 37.85 degrees vertical', () => {
    expect(FOV_DEG).toBeCloseTo(37.85, 1);
  });
  it('fitDistance puts a ball of radius r at the asked fraction of the frame height', () => {
    const d = fitDistance(10, 0.5);
    expect((2 * 10) / (2 * d * Math.tan((FOV_DEG * Math.PI) / 360))).toBeCloseTo(0.5, 9);
  });
});

describe('clearance: distance to the nearest surface', () => {
  const only = (balls: number[], rods: number[]): Obstacles => ({ balls: Float64Array.from(balls), rods: Float64Array.from(rods) });
  it('a ball: distance to the centre minus the radius, negative inside', () => {
    const o = only([0, 0, 0, 10], []);
    expect(clearanceAt(o, [25, 0, 0])).toBeCloseTo(15, 12);
    expect(clearanceAt(o, [4, 0, 0])).toBeCloseTo(-6, 12);
  });
  it('a capped cylinder (radius 5, half length 2, axis Y): side, cap and rim', () => {
    const o = only([], [0, 0, 0, 0, 1, 0, 5, 2]);
    expect(clearanceAt(o, [15, 0, 0])).toBeCloseTo(10, 12); // off the side
    expect(clearanceAt(o, [0, 12, 0])).toBeCloseTo(10, 12); // over the cap
    expect(clearanceAt(o, [8, 6, 0])).toBeCloseTo(5, 12); // diagonal off the rim: hypot(3, 4)
    expect(clearanceAt(o, [1, 0.5, 0])).toBeLessThan(0); // inside
  });
  it('the skin and the Masia sphere are obstacles too', () => {
    expect(clearanceAt(obstacles, [0, 0, 0])).toBeLessThan(0);
    expect(clearanceAt(obstacles, [60_000, 0, 0])).toBeGreaterThan(40_000);
  });
});
