/**
 * Clearance: how far an eye is from the nearest surface of the city. The flight plans against it (it picks the side the
 * camera leaves from) and a test holds the planned path to it, so the camera never clips a home, a disc or an avenue.
 * Everything in the city is a sphere (homes, blobs, the Masia sphere, the skin) or a capped cylinder (discs, avenues, hoops,
 * gate pads); both are read straight back out of the instance matrices the generator wrote.
 */
import type { City, Instances } from './city';
import type { Tube } from './detour';
import type { FlightPath } from './flight';
import { K0_R, MEMBRANE_R, SKIN_R } from './params';
import type { Vec3 } from './vec3';

/** The eye keeps at least this far from every surface, metres. */
export const MIN_CLEARANCE_M = 10;

export interface Obstacles {
  /** x, y, z, radius per ball. */
  readonly balls: Float64Array;
  /** centre xyz, unit axis xyz, radius, half length per rod. */
  readonly rods: Float64Array;
}

const col = (m: Float32Array, base: number, c: number): [number, number, number] => [m[base + c * 4] as number, m[base + c * 4 + 1] as number, m[base + c * 4 + 2] as number];

export function obstaclesOf(city: City): Obstacles {
  const balls: number[] = [0, 0, 0, SKIN_R, ...city.hero.center, K0_R];
  for (const part of [city.parts.homesLit, city.parts.homesDark, city.parts.blobs]) {
    for (let i = 0; i < part.count; i += 1) {
      const x = col(part.matrices, i * 16, 0);
      const p = col(part.matrices, i * 16, 3);
      balls.push(p[0], p[1], p[2], Math.hypot(...x));
    }
  }
  const rods: number[] = [];
  const addRods = (part: Instances): void => {
    for (let i = 0; i < part.count; i += 1) {
      const x = col(part.matrices, i * 16, 0);
      const y = col(part.matrices, i * 16, 1);
      const p = col(part.matrices, i * 16, 3);
      const length = Math.hypot(...y);
      rods.push(p[0], p[1], p[2], y[0] / length, y[1] / length, y[2] / length, Math.hypot(...x), length / 2);
    }
  };
  for (const part of [city.parts.discs, city.parts.avenues, city.parts.hoops, city.parts.gatePads]) addRods(part);
  return { balls: Float64Array.from(balls), rods: Float64Array.from(rods) };
}

/** Distance from `p` to the nearest surface (negative inside something). */
export function clearanceAt(o: Obstacles, p: Vec3): number {
  let best = Infinity;
  const { balls, rods } = o;
  for (let i = 0; i < balls.length; i += 4) {
    const d = Math.hypot(p[0] - (balls[i] as number), p[1] - (balls[i + 1] as number), p[2] - (balls[i + 2] as number)) - (balls[i + 3] as number);
    if (d < best) best = d;
  }
  for (let i = 0; i < rods.length; i += 8) {
    const dx = p[0] - (rods[i] as number);
    const dy = p[1] - (rods[i + 1] as number);
    const dz = p[2] - (rods[i + 2] as number);
    const along = dx * (rods[i + 3] as number) + dy * (rods[i + 4] as number) + dz * (rods[i + 5] as number);
    const radial = Math.sqrt(Math.max(0, dx * dx + dy * dy + dz * dz - along * along)) - (rods[i + 6] as number);
    const axial = Math.abs(along) - (rods[i + 7] as number);
    const d = radial > 0 && axial > 0 ? Math.hypot(radial, axial) : Math.max(radial, axial);
    if (d < best) best = d;
  }
  return best;
}

/**
 * Smallest clearance along the flight, sampled every `stride` frames (and on the last one). Everything lies inside the
 * membrane, so an eye `d` from the centre is at least `d - MEMBRANE_R` from it all: a frame that cannot beat the smallest so far
 * is not measured (the answer is the same, the 100,000 homes are not walked for the frames out in space).
 */
export function pathClearance(o: Obstacles, path: FlightPath, stride = 1): number {
  let best = Infinity;
  const measure = (i: number): void => {
    const p = path.cameraAt(path.frameTime(i)).position;
    if (Math.hypot(p[0], p[1], p[2]) - MEMBRANE_R < best) best = Math.min(best, clearanceAt(o, p));
  };
  for (let i = 0; i < path.frames; i += stride) measure(i);
  measure(path.frames - 1);
  return best;
}

/** The avenues as tubes (axis from one end to the other, and the radius), for the flight's detours. */
export function avenueTubes(city: City): Tube[] {
  const part = city.parts.avenues;
  const tubes: Tube[] = [];
  for (let i = 0; i < part.count; i += 1) {
    const x = col(part.matrices, i * 16, 0);
    const y = col(part.matrices, i * 16, 1);
    const p = col(part.matrices, i * 16, 3);
    const half: Vec3 = [y[0] / 2, y[1] / 2, y[2] / 2];
    tubes.push({ a: [p[0] - half[0], p[1] - half[1], p[2] - half[2]], b: [p[0] + half[0], p[1] + half[1], p[2] + half[2]], r: Math.hypot(...x) });
  }
  return tubes;
}
