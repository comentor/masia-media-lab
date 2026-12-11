import { beforeAll, describe, expect, it } from 'vitest';
import { buildCity, type City } from '../src/city';
import { geometryHash } from '../src/hash';
import { DISC_R, GRONO_AXIS_M, GRONO_BOUND_M, K0_R, LAYER_R, SEED_DIR, SKIN_R } from '../src/params';
import { dist, len } from '../src/vec3';

/** Pinned: if the generator changes on purpose, this line changes with it (and the README numbers get re-checked). */
const GOLDEN_SEED_1 = '8bb53039830db463';

let city: City;
let again: City;
let other: City;
beforeAll(() => {
  city = buildCity(1);
  again = buildCity(1);
  other = buildCity(2);
});

describe('buildCity: the numbers of the world', () => {
  it('846 nodes on three layers (42 + 162 + 642), 42 of them gates on the skin', () => {
    expect(city.counts.nodes).toBe(846);
    expect(city.counts.gates).toBe(42);
    expect(city.nodes.filter((n) => n.layer === 1)).toHaveLength(42);
    expect(city.nodes.filter((n) => n.layer === 2)).toHaveLength(162);
    expect(city.nodes.filter((n) => n.layer === 3)).toHaveLength(642);
  });

  it('2520 hoops (120 + 480 + 1920) and one avenue per straight-out direction', () => {
    expect(city.counts.hoops).toBe(2520);
    expect(city.parts.hoops.count).toBe(2520);
    expect(city.parts.avenues.count).toBe(city.counts.avenues);
    // 42 gate avenues from the skin, plus every node that continues a direction already seen one layer down.
    const continued = city.nodes.filter((n) => n.layer > 1 && n.parent >= 0).length;
    expect(city.counts.avenues).toBe(42 + continued);
    expect(continued).toBe(42 + 162);
  });

  it('12 cradles per node: 10152 cradles; 9936 gronos in 828 live nodes; 99360 spheres', () => {
    expect(city.counts.cradles).toBe(10152);
    expect(city.counts.emptyNodes).toBe(18);
    expect(city.counts.gronos).toBe((846 - 18) * 12);
    expect(city.counts.gronos).toBe(9936);
    expect(city.counts.spheres).toBe(99360);
  });

  it('nodes sit on their layer radius, the skin is 100 homes across', () => {
    for (const n of city.nodes) expect(len(n.p)).toBeCloseTo(LAYER_R[n.layer - 1] as number, 6);
    expect((2 * SKIN_R) / (2 * K0_R)).toBeCloseTo(100, 0);
  });

  it('three discs per node; instances are counted the way the draws are', () => {
    expect(city.parts.discs.count).toBe(846 * 3);
    expect(city.parts.discs.matrices).toHaveLength(846 * 3 * 16);
    expect(city.parts.blobs.count).toBe(city.counts.gronos - city.counts.detailGronos);
    // every detail grono has a heart and nine homes; the hero grono's heart is the Masia sphere, drawn on its own
    expect(city.parts.homesLit.count + city.parts.homesDark.count).toBe(city.counts.detailGronos * 10 - 1);
  });

  it('the seed node is on the +X avenue, never empty, with the hero grono on its first cradle', () => {
    const seed = city.nodes[city.seedNode]!;
    expect(seed.layer).toBe(2);
    expect(dist(seed.dir, SEED_DIR)).toBeLessThan(1e-9);
    expect(seed.empty).toBe(false);
    for (const i of city.detailNodes) expect(city.nodes[i]!.empty).toBe(false);
    // The hero sits one cradle radius out from the avenue axis, on the cradle disc's side.
    const rel = [city.hero.center[0] - seed.p[0], city.hero.center[1] - seed.p[1], city.hero.center[2] - seed.p[2]];
    expect(Math.hypot(rel[1]!, rel[2]!)).toBeCloseTo(DISC_R + GRONO_AXIS_M, 6);
    expect(GRONO_AXIS_M).toBeGreaterThan(GRONO_BOUND_M); // a grono ball never touches the disc
  });
});

describe('buildCity: determinism', () => {
  it('same seed, same geometry hash, same bytes', () => {
    expect(again.hash).toBe(city.hash);
    expect(again.parts.discs.matrices).toEqual(city.parts.discs.matrices);
    expect(again.parts.blobs.colors).toEqual(city.parts.blobs.colors);
    expect(again.parts.skin.colors).toEqual(city.parts.skin.colors);
  });

  it('a different seed changes the hash and the choices, not the counts of the rule', () => {
    expect(other.hash).not.toBe(city.hash);
    expect(other.counts.nodes).toBe(city.counts.nodes);
    expect(other.counts.gronos).toBe(city.counts.gronos);
    const a = city.nodes.flatMap((n, i) => (n.empty ? [i] : []));
    const b = other.nodes.flatMap((n, i) => (n.empty ? [i] : []));
    expect(a).not.toEqual(b);
  });

  it('the hash reads every byte: flipping one value changes it', () => {
    const base = geometryHash({ a: new Float32Array([1, 2, 3]), b: new Uint32Array([4, 5]) });
    expect(geometryHash({ a: new Float32Array([1, 2, 3]), b: new Uint32Array([4, 5]) })).toBe(base);
    expect(geometryHash({ a: new Float32Array([1, 2, 3.0001]), b: new Uint32Array([4, 5]) })).not.toBe(base);
    expect(geometryHash({ a: new Float32Array([1, 2, 3]), b: new Uint32Array([4, 6]) })).not.toBe(base);
    expect(geometryHash({ b: new Uint32Array([4, 5]), a: new Float32Array([1, 2, 3]) })).toBe(base); // key order is not part of the hash
  });

  it('golden hash for seed 1', () => {
    expect(city.hash).toBe(GOLDEN_SEED_1);
  });
});
