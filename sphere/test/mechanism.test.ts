import { describe, expect, it } from 'vitest';
import { len, sub, type Vec3 } from '@masia-media-lab/city/vec3';
import { N0, PETALS, homeArrays, rotAbout, uniformTone, type Arrays } from '../src/geometry';
import { dims } from '../src/model';
import { mechanism, type Turn } from '../src/pose';

/**
 * The nest geometrically: the four petals' vertices at rest, turned by the mechanism as the scene turns them, then measured.
 * "Closed" is: every petal lies on the skin and each touches its neighbours; "open" is: a gap between every two neighbours and a
 * clear way out for the capsule.
 */
const d = dims();
const petals = homeArrays(d, uniformTone).petals;

function verts(a: Arrays): Vec3[] {
  const out: Vec3[] = [];
  for (let i = 0; i < a.pos.length; i += 3) out.push([a.pos[i] as number, a.pos[i + 1] as number, a.pos[i + 2] as number]);
  return out;
}
const turned = (vs: readonly Vec3[], t: Turn): Vec3[] => vs.map((v) => rotAbout(v, t.at, t.axis, t.angle));
const petalAt = (open: number): Vec3[][] => {
  const m = mechanism(open, 0, 0, 33.8);
  return petals.map((p, i) => turned(verts(p.outer), m.petals[i] as Turn));
};

/** The least distance between two point sets. */
function gap(a: readonly Vec3[], b: readonly Vec3[]): number {
  let best = Infinity;
  for (const p of a) for (const q of b) best = Math.min(best, len(sub(p, q)));
  return best;
}

/** Distance of a point from the nest's axis (the line through the centre along n0), and its height along n0. */
const offAxis = (p: Vec3): number => Math.hypot(p[0], p[1]);
const along = (p: Vec3): number => p[2] * N0[2];

describe('the nest: one opening function, closed at 0, open at 1', () => {
  it('has four petals in a pinwheel', () => {
    expect(PETALS).toHaveLength(4);
    expect(petals).toHaveLength(4);
    expect(new Set(PETALS.map((p) => p.edge)).size).toBe(4);
  });

  it('open = 0: every petal lies on the skin and touches both neighbours', () => {
    const ps = petalAt(0);
    for (const p of ps) for (const v of p) expect(Math.abs(len(v) - d.R)).toBeLessThan(d.T);
    for (let i = 0; i < 4; i += 1) expect(gap(ps[i]!, ps[(i + 1) % 4]!)).toBeLessThan(1e-3);
  });

  it('open = 1: a gap of more than a metre between every two neighbouring petals', () => {
    const ps = petalAt(1);
    for (let i = 0; i < 4; i += 1) expect(gap(ps[i]!, ps[(i + 1) % 4]!)).toBeGreaterThan(1);
  });

  it('open = 1 leaves the capsule a clear way out; open = 0 blocks it', () => {
    const blocks = (ps: Vec3[][]): boolean => ps.some((p) => p.some((v) => offAxis(v) < d.cr && along(v) > d.cDock && along(v) < d.rRelease + d.cr));
    expect(blocks(petalAt(0))).toBe(true);
    expect(blocks(petalAt(1))).toBe(false);
  });

  it('the gap never shrinks as open grows (it stops growing once the fixed hinges are the nearest parts), and every petal turns by the same angle', () => {
    const gaps = [0, 0.25, 0.5, 0.75, 1].map((o) => { const ps = petalAt(o); return gap(ps[0]!, ps[1]!); });
    expect(gaps[1]!).toBeGreaterThan(gaps[0]!);
    for (let i = 1; i < gaps.length; i += 1) expect(gaps[i]!).toBeGreaterThanOrEqual(gaps[i - 1]! - 1e-9);
    const m = mechanism(0.5, 0, 0, 33.8);
    for (const t of m.petals) expect(Math.abs(t.angle)).toBeCloseTo(d.openRad * 0.5, 12);
  });

  it('eject runs the rails, then frees the capsule along the rim', () => {
    expect(mechanism(1, 0, 0, 33.8).ballCentre).toEqual([0, 0, d.cDock]);
    const half = mechanism(1, 0.5, 0, 33.8);
    expect(half.railExt).toBeCloseTo(d.stroke, 12);
    expect(half.ballCentre[2]).toBeCloseTo(d.rRelease, 12);
    expect(half.flownM).toBe(0);
    const out = mechanism(1, 1, 0, 33.8);
    expect(out.flownM).toBeCloseTo(33.8, 12);
    expect(out.ballCentre[0]).toBeCloseTo(33.8, 12);
  });

  it('the nest seams glow only while it is shut; values outside 0..1 clamp', () => {
    expect(mechanism(0, 0, 0, 33.8).seamsLit).toBe(true);
    expect(mechanism(0.01, 0, 0, 33.8).seamsLit).toBe(false);
    expect(mechanism(2, -1, 3, 33.8)).toMatchObject({ open: 1, eject: 0, hatch: 1 });
  });
});
