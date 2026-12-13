import { beforeAll, describe, expect, it } from 'vitest';
import { buildCity, type City } from '../src/city';
import {
  DEFAULT_FLIGHT, FLIGHTS, FOV_DEG, MINI_FLIGHT, orbitAngle, rungIndexAt, SHORT_FLIGHT, smoother, ZOOMOUT_FLIGHT,
  fitDistance, flightNamed, flightPath, FLIGHT_ORBIT_CRUISE, FLIGHT_ORBIT_HOLD, RUNG_IDS, viewerFlight,
  type FlightPath, type FlightVariant, type Rung,
} from '../src/flight';
import { cityRungs, planRungs, MAX_FACTOR, MIN_RUNG_STEP, type RungPlan } from '../src/rungs';
import { clearanceAt, MIN_CLEARANCE_M, obstaclesOf, pathClearance, type Obstacles } from '../src/clearance';
import { distToSegment, tubeClearanceM } from '../src/detour';
import { measureMotion } from '../src/motion';
import { mulberry32 } from '../src/rng';
import { dot, len, norm, sub, type Vec3 } from '../src/vec3';

let city: City;
let plan: RungPlan;
let path: FlightPath;
let obstacles: Obstacles;
beforeAll(() => {
  city = buildCity(1);
  obstacles = obstaclesOf(city);
  plan = planRungs(city, DEFAULT_FLIGHT, obstacles);
  path = plan.path;
});

const fps = DEFAULT_FLIGHT.fps;
const look = (p: FlightPath, t: number): Vec3 => { const c = p.cameraAt(t); return norm(sub(c.target, c.position)); };
const deg = (rad: number): number => (rad * 180) / Math.PI;

describe('flights: the names', () => {
  it('the default flight is the zoom-out; the three are named by what --flight and ?flight= take', () => {
    expect(DEFAULT_FLIGHT).toBe(ZOOMOUT_FLIGHT);
    expect(Object.keys(FLIGHTS)).toEqual(['zoomout', 'short', 'mini']);
    for (const [name, v] of Object.entries(FLIGHTS)) expect(v.id).toBe(name);
    expect(flightNamed('short')).toBe(SHORT_FLIGHT);
    expect(() => flightNamed('long')).toThrow(/zoomout, short, mini/);
  });

  it('the zoom-out is 40 s with a 3 s hold and beats of 1, 1, 2.5 and 2.5 s; the short one is 22.5 s; the miniature 6 s', () => {
    expect(ZOOMOUT_FLIGHT).toMatchObject({ seconds: 40, holdS: 3, finalS: 3.5, gronoAir: 1.35 });
    expect(ZOOMOUT_FLIGHT.beatS).toEqual({ grono: 1, node: 1, dandelions: 2.5, city: 2.5 });
    expect(ZOOMOUT_FLIGHT.rungs).toEqual(['sphere', 'grono', 'node', 'dandelions', 'city', 'max']);
    expect(SHORT_FLIGHT).toMatchObject({ seconds: 22.5, holdS: 1.5, finalS: 4, blendSpreadS: 1, nodeClearanceM: 600 });
    expect(SHORT_FLIGHT.rungs).toEqual(['sphere', 'grono', 'node', 'floor', 'dandelions', 'city']);
    expect(MINI_FLIGHT).toMatchObject({ seconds: 6, fps: 30 });
    expect(MINI_FLIGHT.rungs).toEqual(['sphere', 'grono', 'node', 'city']);
  });

  it('the zoom-out and the short flight fly the film\'s law; the miniature flies the first (flight-first.test.ts)', () => {
    expect([ZOOMOUT_FLIGHT.law, SHORT_FLIGHT.law, MINI_FLIGHT.law]).toEqual(['film', 'film', 'first']);
  });

  it('the viewer offers the zoom-out and the miniature by name, and the default for any other name; the short flight is not offered', () => {
    expect(viewerFlight(null)).toBe(DEFAULT_FLIGHT);
    expect(viewerFlight('zoomout')).toBe(ZOOMOUT_FLIGHT);
    expect(viewerFlight('mini')).toBe(MINI_FLIGHT);
    expect(SHORT_FLIGHT.inViewer).toBe(false);
    expect(viewerFlight('short')).toBe(DEFAULT_FLIGHT);
    expect(viewerFlight('long')).toBe(DEFAULT_FLIGHT);
    expect(viewerFlight('toString')).toBe(DEFAULT_FLIGHT);
    expect(flightNamed('short')).toBe(SHORT_FLIGHT);
  });
});

describe('flight: the path is a pure function of time', () => {
  it('any frame, any order, twice: identical cameras', () => {
    const order = Array.from({ length: path.frames }, (_, i) => i);
    const rng = mulberry32(99);
    const shuffled = [...order].sort(() => rng() - 0.5);
    const forward = order.map((i) => path.cameraAt(path.frameTime(i)));
    const scrambled = new Map(shuffled.map((i) => [i, path.cameraAt(path.frameTime(i))]));
    for (const i of order) expect(scrambled.get(i)).toEqual(forward[i]);
  });

  it('is 40 s at 30 fps: 1200 frames, frame i is at i / fps; the miniature 180, the short one 675', () => {
    expect(path.frames).toBe(1200);
    expect(path.frameTime(45)).toBeCloseTo(1.5, 12);
    expect(flightPath(cityRungs(city), MINI_FLIGHT).frames).toBe(180);
    expect(flightPath(cityRungs(city), SHORT_FLIGHT).frames).toBe(675);
  });
});

describe('flight: the rungs the world gives', () => {
  const rungs = (): Rung[] => cityRungs(city, 0, ZOOMOUT_FLIGHT.gronoAir);

  it('seven rungs in order, each further out than the one before, the last the city nine times out', () => {
    const r = rungs();
    expect(r.map((x) => x.id)).toEqual([...RUNG_IDS]);
    for (let i = 1; i < r.length; i += 1) expect(r[i]!.distance).toBeGreaterThan(r[i - 1]!.distance);
    expect(r[6]!.distance / r[5]!.distance).toBeCloseTo(MAX_FACTOR, 9);
    expect(r[3]!.distance / r[2]!.distance).toBeGreaterThanOrEqual(MIN_RUNG_STEP - 1e-9);
  });

  it('the grono alone is given more air; the sphere fills 0.85 of the frame and the node holds a whole grono with its disc', () => {
    const plain = cityRungs(city, 0, 1);
    expect(rungs()[1]!.distance / plain[1]!.distance).toBeCloseTo(ZOOMOUT_FLIGHT.gronoAir, 9);
    expect(rungs().map((x) => x.distance).filter((_, i) => i !== 1)).toEqual(plain.map((x) => x.distance).filter((_, i) => i !== 1));
    expect(plain[0]!.distance).toBeGreaterThan(40);
    expect(plain[0]!.distance).toBeLessThan(80);
  });

  it('every ring of a flight picks its rungs by name, in any list; a missing one is named in the error', () => {
    const all = cityRungs(city, 0, 1);
    const reversed = [...all].reverse();
    const a = flightPath(all, MINI_FLIGHT);
    const b = flightPath(reversed, MINI_FLIGHT);
    expect(b.cameraAt(2.3)).toEqual(a.cameraAt(2.3));
    expect(() => flightPath(all.filter((r) => r.id !== 'node'), MINI_FLIGHT)).toThrow(/needs the rung "node"/);
  });
});

describe('flight: beats land on the right frames', () => {
  it('six beats in order; the hold is the first and the arrival the last; windows do not overlap and cover the flight', () => {
    expect(path.beats.map((b) => b.id)).toEqual(['sphere', 'grono', 'node', 'dandelions', 'city', 'max']);
    expect(path.beats[0]!.start).toBe(0);
    expect(path.beats[0]!.end).toBe(3);
    expect(path.beats.at(-1)!.end).toBe(DEFAULT_FLIGHT.seconds);
    for (let i = 1; i < path.beats.length; i += 1) expect(path.beats[i]!.start).toBeGreaterThan(path.beats[i - 1]!.end - 1e-12);
  });

  it('the beats last what the variant says: 1 s on the grono and the node, 2.5 s on the dandelions and the city', () => {
    const len_ = (id: string): number => { const b = path.beats.find((x) => x.id === id)!; return b.end - b.start; };
    expect(len_('grono')).toBeCloseTo(1, 9);
    expect(len_('node')).toBeCloseTo(1, 9);
    expect(len_('dandelions')).toBeCloseTo(2.5, 9);
    expect(len_('city')).toBeCloseTo(2.5, 9);
    expect(len_('max')).toBeCloseTo(3.5, 6);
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

  it('on the beat frame the eye is at the rung distance (the stops exactly, within one frame of drift)', () => {
    for (const b of path.beats.slice(1, 5)) {
      const rung = path.rungs[b.rung] as Rung;
      expect(rung.id).toBe(b.id);
      const d = path.cameraAt(path.frameTime(b.frameAt)).distance;
      expect(Math.abs(Math.log(d / rung.distance))).toBeLessThan(path.beatSpeed / fps + 1e-9);
    }
    expect(path.cameraAt(0).distance).toBeCloseTo(path.rungs[0]!.distance, 6);
  });

  it('inside a beat the camera slows to a quarter of the pace of the whole flight out', () => {
    for (const b of path.beats.slice(1, 5)) {
      const h = 1e-4;
      const v = (path.lnDistanceAt(b.at + h) - path.lnDistanceAt(b.at - h)) / (2 * h);
      expect(v).toBeCloseTo(path.beatSpeed, 6);
    }
    expect(path.beatSpeed / path.cruise).toBeGreaterThan(0.2);
    expect(path.beatSpeed / path.cruise).toBeLessThan(0.34);
  });

  it('every fly-out between two stops has the same mean speed, to 3 per cent: the time is proportional to the zoom', () => {
    const l = (s: number): number => path.lnDistanceAt(s);
    const legs: number[] = [];
    for (let i = 1; i < path.beats.length; i += 1) {
      const from = path.beats[i - 1]!;
      const to = path.beats[i]!;
      legs.push((l(to.start) - l(from.end)) / (to.start - from.end));
    }
    expect(legs).toHaveLength(5);
    for (const v of legs) expect(Math.abs(v / path.cruise - 1)).toBeLessThan(0.03);
  });
});

describe('flight: the move itself', () => {
  const samples = (): number[] => Array.from({ length: path.frames * 4 + 1 }, (_, i) => i / (fps * 4));

  it('zooms out for the whole flight: ln D never decreases, and ends on the last rung plus the final drift', () => {
    let prev = -Infinity;
    for (const s of samples()) { const v = path.lnDistanceAt(s); expect(v).toBeGreaterThanOrEqual(prev - 1e-12); prev = v; }
    const end = path.cameraAt(DEFAULT_FLIGHT.seconds).distance;
    expect(Math.log(end / path.rungs.at(-1)!.distance)).toBeCloseTo(DEFAULT_FLIGHT.finalDriftLn, 6);
  });

  it('the camera slows to a fifth of a beat speed at the very end, so the last frames settle', () => {
    const h = 1e-4;
    const t = DEFAULT_FLIGHT.seconds - h;
    expect((path.lnDistanceAt(t + h) - path.lnDistanceAt(t - h)) / (2 * h)).toBeCloseTo(DEFAULT_FLIGHT.endPace * path.beatSpeed, 4);
  });

  it('the view never jumps: the look direction turns less than 1 degree between frames', () => {
    let worst = 0;
    for (let i = 1; i < path.frames; i += 1) worst = Math.max(worst, Math.acos(Math.min(1, dot(look(path, path.frameTime(i - 1)), look(path, path.frameTime(i))))));
    expect(deg(worst)).toBeLessThan(1);
  });

  it('"up" never moves: the frame does not roll, and no frame is upside down', () => {
    for (let i = 0; i < path.frames; i += 1) {
      const c = path.cameraAt(path.frameTime(i));
      expect(Math.abs(c.up[0]) + Math.abs(c.up[2])).toBeLessThan(1e-9);
      expect(c.up[1]).toBeCloseTo(1, 9);
    }
  });

  it('the planned eye keeps at least MIN_CLEARANCE_M from every home, disc, avenue, hoop and the skin, on every frame', () => {
    expect(pathClearance(obstacles, path, 1)).toBeGreaterThanOrEqual(MIN_CLEARANCE_M);
    expect(plan.clearanceM).toBeGreaterThanOrEqual(MIN_CLEARANCE_M);
  });

  it('the preferred side alone would clip something: that is why the side is planned', () => {
    const bare = flightPath(cityRungs(city, 0, ZOOMOUT_FLIGHT.gronoAir), ZOOMOUT_FLIGHT);
    expect(pathClearance(obstacles, bare, 1)).toBeLessThan(MIN_CLEARANCE_M);
    expect(plan.swingDeg).not.toBe(0);
    expect(plan.tried).toBeGreaterThan(1);
  });

  it('near and far planes follow the distance, so depth keeps its precision from 57 m to 450 km', () => {
    const c0 = path.cameraAt(0);
    const c1 = path.cameraAt(DEFAULT_FLIGHT.seconds);
    expect(c0.near).toBeCloseTo(Math.max(0.3, c0.distance / 200), 12);
    expect(c1.near).toBeGreaterThan(1_000);
    expect(c1.far).toBeGreaterThan(3 * c1.distance - 1);
    expect(c1.distance).toBeGreaterThan(400_000);
  });

  it('rungs must be in order: a rung that is not further out than the one before is refused', () => {
    const r = cityRungs(city);
    const swapped = r.map((x) => (x.id === 'sphere' ? { ...x, distance: r[1]!.distance * 2 } : x));
    expect(() => flightPath(swapped, MINI_FLIGHT)).toThrow(/not further out/);
  });

  it('a flight whose hold, beats and final leave no time to fly is refused', () => {
    const crammed: FlightVariant = { ...MINI_FLIGHT, id: 'crammed', seconds: 2, holdS: 1, finalS: 1 };
    expect(() => flightPath(cityRungs(city), crammed)).toThrow(/no time to fly/);
  });
});

describe('flight: the numbers the README quotes', () => {
  it('the zoom-out turns the view at most 25 deg/s and changes that by at most 60 deg/s per second; the miniature measured 50 and 404', () => {
    const m = measureMotion(path.cameraAt, path.frames, fps);
    expect(m.turn.peak).toBeLessThan(25);
    expect(m.turnAccel.peak).toBeLessThan(60);
    expect(m.slide.peak).toBeLessThan(1);
    expect(m.upFlips).toBe(0);
    expect(m.upStepMaxDeg).toBeLessThan(1e-6);
    expect(Math.abs(m.twist.peak)).toBeLessThan(8);
  });

  it('the zoom speed peaks below 1.6 times its mean over the fly-outs, and its change below 1 per second per second', () => {
    const m = measureMotion(path.cameraAt, path.frames, fps);
    expect(m.zoom.peak).toBeLessThan(1.6 * path.cruise);
    expect(m.zoomAccel.peak).toBeLessThan(1);
  });

  it('the zoom-out is gentler than the miniature on every measure', () => {
    const slow = measureMotion(path.cameraAt, path.frames, fps);
    const quick = measureMotion(planRungs(city, MINI_FLIGHT, obstacles).path.cameraAt, MINI_FLIGHT.seconds * fps, fps);
    expect(slow.turn.peak).toBeLessThan(quick.turn.peak / 2);
    expect(slow.turnAccel.peak).toBeLessThan(quick.turnAccel.peak / 5);
    expect(slow.slide.peak).toBeLessThan(quick.slide.peak / 2);
    expect(slow.zoom.peak).toBeLessThan(quick.zoom.peak / 4);
    expect(slow.zoomAccel.peak).toBeLessThan(quick.zoomAccel.peak / 10);
  });
});

describe('flight: the orbit', () => {
  const speed = (t: number): number => FLIGHT_ORBIT_CRUISE + (FLIGHT_ORBIT_HOLD - FLIGHT_ORBIT_CRUISE) * (1 - smoother((t - 1.5) / 3));

  it('starts at nothing, is as quick as the hold in the first second and a half, then eases down to the cruise by 4.5 s', () => {
    expect(orbitAngle(0)).toBe(0);
    expect(orbitAngle(-3)).toBe(0);
    expect(orbitAngle(1)).toBeCloseTo(FLIGHT_ORBIT_HOLD, 12);
    expect(orbitAngle(10) - orbitAngle(9)).toBeCloseTo(FLIGHT_ORBIT_CRUISE, 12);
  });

  it('its angle is the integral of that speed: the closed form agrees with a numerical sum', () => {
    let angle = 0;
    const dt = 0.001;
    for (let k = 0; k < 8000; k += 1) {
      angle += speed((k + 0.5) * dt) * dt;
      if (k % 1000 === 999) expect(orbitAngle((k + 1) * dt)).toBeCloseTo(angle, 6);
    }
  });

  it('the camera orbits slowly: about 7 degrees over the first 4.5 s, and under 1 degree a second after', () => {
    expect(deg(orbitAngle(4.5))).toBeGreaterThan(6);
    expect(deg(orbitAngle(4.5))).toBeLessThan(8);
    expect(deg(orbitAngle(20) - orbitAngle(19))).toBeLessThan(1);
  });
});

describe('flight: the curve of ln D through the rungs', () => {
  const ln = [0, 1.2, 2.6, 6.4, 9, 11.2];

  it('a rung index is exact at a rung and grows with ln D; it stops at 0 below the first and goes on past the last', () => {
    ln.forEach((l, k) => expect(rungIndexAt(ln, l)).toBeCloseTo(k, 9));
    let prev = -1;
    for (let L = -1; L <= 13; L += 0.05) { const u = rungIndexAt(ln, L); expect(u).toBeGreaterThanOrEqual(prev); prev = u; }
    expect(rungIndexAt(ln, -5)).toBe(0);
    expect(rungIndexAt(ln, 13)).toBeGreaterThan(ln.length - 1);
  });

  it('it does not overshoot: between two rungs the index stays between them, even where the spacing changes much', () => {
    const uneven = [0, 0.1, 5, 5.2];
    for (let L = 0; L <= 5.2; L += 0.01) {
      const u = rungIndexAt(uneven, L);
      const k = Math.min(2, Math.floor(u));
      expect(uneven[k]!).toBeLessThanOrEqual(L + 1e-9);
      expect(L).toBeLessThanOrEqual(uneven[k + 1]! + 1e-9);
    }
  });
});

describe('flight: "up" is kept in one hemisphere from one framing rung to the next', () => {
  const base = cityRungs(buildCity(1), 0, 1);
  const rungsWith = (ups: Partial<Record<(typeof RUNG_IDS)[number], Vec3>>): Rung[] => base.map((r) => ({ ...r, up: ups[r.id] ?? r.up }));
  const maxUpStep = (p: FlightPath): number => {
    let worst = 0;
    for (let i = 1; i < p.frames; i += 1) {
      const a = p.cameraAt(p.frameTime(i - 1)).up;
      const b = p.cameraAt(p.frameTime(i)).up;
      worst = Math.max(worst, len(sub(a, b)));
    }
    return worst;
  };

  it('a rung whose "up" points the other way is turned over, so the blend never passes through zero and the frame does not roll half a turn', () => {
    const p = flightPath(rungsWith({ city: [0, -1, 0], max: [0, -1, 0] }), ZOOMOUT_FLIGHT);
    for (const id of ['city', 'max']) expect(dot(p.rungs.find((r) => r.id === id)!.up, [0, 1, 0])).toBeCloseTo(1, 12);
    expect(maxUpStep(p)).toBeLessThan(1e-9);
  });

  it('a rung that is only passed through gives its distance and nothing of its framing, so its "up" is left as it is', () => {
    const p = flightPath(rungsWith({ floor: [0, 1, 0], dandelions: [0, -1, 0] }), SHORT_FLIGHT);
    expect(p.rungs.find((r) => r.id === 'dandelions')!.up).toEqual([0, -1, 0]);
    expect(maxUpStep(p)).toBeLessThan(1e-9);
  });

  it('a turn of "up" by 45 degrees is blended over the fly-out between its two rungs, in steps under 0.05 a frame', () => {
    const p = flightPath(rungsWith({ node: norm([1, 1, 0]), dandelions: norm([1, 1, 0]), city: norm([1, 1, 0]), max: norm([1, 1, 0]) }), ZOOMOUT_FLIGHT);
    expect(maxUpStep(p)).toBeGreaterThan(1e-4);
    expect(maxUpStep(p)).toBeLessThan(0.05);
  });
});

describe('flight: detours on the short flight', () => {
  let short: RungPlan;
  beforeAll(() => { short = planRungs(city, SHORT_FLIGHT, obstacles); });

  it('keeps the eye 600 m from the centre of every node from the node beat on, which the path without detours does not', () => {
    const p = short.path;
    const nodes = city.nodes.map((n) => n.p);
    const from = p.beats.find((b) => b.id === 'node')!.start;
    const least = (q: FlightPath): number => {
      let m = Infinity;
      for (let t = from; t <= q.seconds; t += 1 / 60) {
        const e = q.cameraAt(t).position;
        for (const c of nodes) m = Math.min(m, distToSegment(e, c, c));
      }
      return m;
    };
    expect(p.detours).toBeDefined();
    expect(least(p)).toBeGreaterThanOrEqual(600 - 1);
    expect(least(flightPath(short.rungs, SHORT_FLIGHT))).toBeLessThan(600);
  });

  it('moves only the eye: the target, "up" and the zoom are those of the path without detours', () => {
    const bare = flightPath(short.rungs, SHORT_FLIGHT);
    for (let t = 0; t <= SHORT_FLIGHT.seconds; t += 0.25) {
      const a = short.path.cameraAt(t);
      const b = bare.cameraAt(t);
      expect(a.target).toEqual(b.target);
      expect(a.up).toEqual(b.up);
      expect(Math.abs(a.distance / b.distance - 1)).toBeLessThan(0.25);
    }
  });

  it('takes no more than 15 per cent of the frame width for any tube that can be in view, by the plan\'s own count', () => {
    const t = short.path.detours!.tubes!;
    expect(t.count).toBeGreaterThan(100);
    expect(t.maxFrameFraction).toBeLessThanOrEqual(t.frameFraction * 1.01);
    expect(tubeClearanceM(23.8, 16 / 9, FOV_DEG, 0.15)).toBeCloseTo(23.8 / (0.15 * Math.tan((FOV_DEG * Math.PI) / 360) * (16 / 9)), 9);
  });

  it('stays clear of every surface, like the other flights', () => {
    expect(short.clearanceM).toBeGreaterThanOrEqual(MIN_CLEARANCE_M);
  });

  it('is the flight without detours when it is not given the obstacles', () => {
    const bare = flightPath(short.rungs, SHORT_FLIGHT);
    expect(bare.detours).toBeUndefined();
  });
});

describe('flight: more cities', () => {
  it.each([2, 6, 7])('seed %i: the zoom-out finds a side that keeps 10 m from everything, and its rungs are in order', (seed) => {
    const p = planRungs(buildCity(seed), ZOOMOUT_FLIGHT);
    expect(p.clearanceM).toBeGreaterThanOrEqual(MIN_CLEARANCE_M);
    for (let i = 1; i < p.rungs.length; i += 1) expect(p.rungs[i]!.distance).toBeGreaterThan(p.rungs[i - 1]!.distance);
  });

  it('seed 3 does not reach 10 m on any side (8.3 m is the best of 25 sides in the run the README quotes), but the eye never comes near a surface', () => {
    const p = planRungs(buildCity(3), ZOOMOUT_FLIGHT);
    expect(p.clearanceM).toBeGreaterThan(5);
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
