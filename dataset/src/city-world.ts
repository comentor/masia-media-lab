/**
 * The city as a world for paired data: its seed builds the city (`buildCity`, the generator the bake and the viewer use),
 * the clearance is the city's own (`obstaclesOf` and `clearanceAt`, which the scripted flight is planned and tested
 * against), and the margin is the flight's, `MIN_CLEARANCE_M` = 10 m. What is new here is only what a shot looks at.
 *
 * Shots, picked by weight: the Masia sphere and the homes of the detail nodes (spheres 33 m across, seen from 3.5 to 20
 * radii), a node's discs (from 200 m to 1.2 km), a patch of the city sphere's skin (from 150 m to 2.5 km off it, looking
 * down at it), and the whole city (16 to 40 km out). Any direction is allowed whose elevation is within 60 degrees of the
 * horizontal, so +Y stays a usable up.
 */
import { buildCity, type City } from '@masia-media-lab/city/city';
import { clearanceAt, MIN_CLEARANCE_M, obstaclesOf, type Obstacles } from '@masia-media-lab/city/clearance';
import { clipPlanes, FOV_DEG } from '@masia-media-lab/city/flight';
import { DISC_R, K0_R, SKIN_R } from '@masia-media-lab/city/params';
import { add, len, mul, norm, sub, type Vec3 } from '@masia-media-lab/city/vec3';
import { logUniform, moveBounds, pick, uniform, type Framing, type Move, type PathWorld, type Rng } from './path.ts';

export interface CityShotWorld extends PathWorld {
  readonly city: City;
  readonly sample: (rng: Rng) => Framing;
  /** What `meta.json` records about the world. */
  readonly params: Readonly<Record<string, unknown>>;
  /** The world's content hash, which the page reports too: node and browser built the same city. */
  readonly identity: string;
}

const MAX_ELEVATION = (60 * Math.PI) / 180;
const SUBJECT_WEIGHTS = [['heart', 0.15], ['home', 0.25], ['node', 0.25], ['skin', 0.2], ['city', 0.15]] as const;

const anglesOf = (d: Vec3): { azimuth: number; elevation: number } => ({ azimuth: Math.atan2(d[2], d[0]), elevation: Math.asin(Math.max(-1, Math.min(1, d[1]))) });

/** Bodies of the city that can lie within `reach` of a ball: a culled copy of the obstacle lists, still exact for them. */
function cull(o: Obstacles, centre: Vec3, reach: number): Obstacles {
  const balls: number[] = [];
  for (let i = 0; i < o.balls.length; i += 4) {
    const d = Math.hypot((o.balls[i] as number) - centre[0], (o.balls[i + 1] as number) - centre[1], (o.balls[i + 2] as number) - centre[2]);
    if (d - (o.balls[i + 3] as number) <= reach) for (let k = 0; k < 4; k += 1) balls.push(o.balls[i + k] as number);
  }
  const rods: number[] = [];
  for (let i = 0; i < o.rods.length; i += 8) {
    const d = Math.hypot((o.rods[i] as number) - centre[0], (o.rods[i + 1] as number) - centre[1], (o.rods[i + 2] as number) - centre[2]);
    // a rod lies inside the ball of its half-length and radius around its centre
    if (d - Math.hypot(o.rods[i + 6] as number, o.rods[i + 7] as number) <= reach) for (let k = 0; k < 8; k += 1) rods.push(o.rods[i + k] as number);
  }
  return { balls: Float64Array.from(balls), rods: Float64Array.from(rods) };
}

/** Every home the city draws as a sphere, as centre and radius, read from the instance matrices the generator wrote. */
function homesOf(city: City): { centre: Vec3; radius: number }[] {
  const out: { centre: Vec3; radius: number }[] = [];
  for (const part of [city.parts.homesLit, city.parts.homesDark]) {
    for (let i = 0; i < part.count; i += 1) {
      const m = part.matrices;
      const b = i * 16;
      out.push({ centre: [m[b + 12] as number, m[b + 13] as number, m[b + 14] as number], radius: Math.hypot(m[b] as number, m[b + 1] as number, m[b + 2] as number) });
    }
  }
  return out;
}

export function cityShotWorld(seed: number): CityShotWorld {
  const city = buildCity(seed);
  const obstacles = obstaclesOf(city);
  const homes = homesOf(city);
  const live = city.nodes.filter((n) => !n.empty);
  const clearance = (p: Vec3): number => clearanceAt(obstacles, p);

  const around = (rng: Rng): { azimuth: number; elevation: number } => ({
    azimuth: uniform(rng, -Math.PI, Math.PI),
    elevation: Math.asin(uniform(rng, -Math.sin(MAX_ELEVATION), Math.sin(MAX_ELEVATION))),
  });

  const sample = (rng: Rng): Framing => {
    let r = rng();
    let subject: string = 'city';
    for (const [name, w] of SUBJECT_WEIGHTS) {
      if (r < w) { subject = name; break; }
      r -= w;
    }
    const elevationRate = 0.05;
    switch (subject) {
      case 'heart': {
        const a = around(rng);
        return { subject: 'the Masia sphere', focus: city.hero.center, distance0: logUniform(rng, 3.5 * K0_R, 20 * K0_R), azimuth0: a.azimuth, elevation0: a.elevation, elevationRate };
      }
      case 'home': {
        const h = pick(rng, homes);
        const a = around(rng);
        return { subject: 'a home', focus: h.centre, distance0: logUniform(rng, 3.5 * h.radius, 20 * h.radius), azimuth0: a.azimuth, elevation0: a.elevation, elevationRate };
      }
      case 'node': {
        const n = pick(rng, live);
        const a = around(rng);
        return { subject: `a node of layer ${n.layer}`, focus: n.p, distance0: logUniform(rng, 2.5 * DISC_R, 15 * DISC_R), azimuth0: a.azimuth, elevation0: a.elevation, elevationRate };
      }
      case 'skin': {
        // a point of the skin, seen from outside: the eye leans off the outward normal by up to about 40 degrees
        const a = around(rng);
        const n: Vec3 = [Math.cos(a.elevation) * Math.cos(a.azimuth), Math.sin(a.elevation), Math.cos(a.elevation) * Math.sin(a.azimuth)];
        const lean: Vec3 = [uniform(rng, -0.6, 0.6), uniform(rng, -0.6, 0.6), uniform(rng, -0.6, 0.6)];
        const d = anglesOf(norm(add(n, lean)));
        return { subject: 'the city skin', focus: mul(n, SKIN_R), distance0: logUniform(rng, 150, 2500), azimuth0: d.azimuth, elevation0: Math.max(-MAX_ELEVATION, Math.min(MAX_ELEVATION, d.elevation)), elevationRate };
      }
      default: {
        const a = around(rng);
        return { subject: 'the whole city', focus: [0, 0, 0], distance0: logUniform(rng, 16_000, 40_000), azimuth0: a.azimuth, elevation0: a.elevation, elevationRate };
      }
    }
  };

  const clearanceFor = (m: Move, frames: number, fps: number): ((p: Vec3) => number) => {
    const { centre, radius } = moveBounds(m, frames, fps);
    // Bodies farther than `reach` from every eye of the move can only raise the bound; keep the ones that can lower it.
    const reach = Math.max(4 * MIN_CLEARANCE_M, 0.5 * m.distance0);
    const near = cull(obstacles, centre, radius + reach);
    return (p) => Math.min(clearanceAt(near, p), reach - len(sub(p, centre)) + radius);
  };

  return {
    city,
    clearance,
    clearanceFor,
    margin: MIN_CLEARANCE_M,
    planes: (distance, c) => {
      const p = clipPlanes(distance);
      return { near: Math.min(p.near, 0.5 * c), far: p.far };
    },
    fovDeg: FOV_DEG,
    sample,
    identity: city.hash,
    params: {
      generator: '@masia-media-lab/city buildCity',
      seed,
      geometryHash: city.hash,
      counts: city.counts,
      clearanceMarginM: MIN_CLEARANCE_M,
      planes: 'near = min(max(0.3, d / 200), clearance / 2), far = max(3 d, 40000) for an eye d metres from its look point',
    },
  };
}
