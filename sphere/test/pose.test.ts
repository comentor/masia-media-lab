import { afterEach, describe, expect, it, vi } from 'vitest';
import { dims } from '../src/model';
import { filmParams, sphereParams } from '../src/params';
import { poseAt, ramp, smootherstep } from '../src/pose';

afterEach(() => { vi.restoreAllMocks(); });

describe('poseAt: a pure function of params and t', () => {
  it('the same params and t give the same pose, and read neither the clock nor Math.random', () => {
    const rnd = vi.spyOn(Math, 'random');
    const now = vi.spyOn(Date, 'now');
    const perf = vi.spyOn(performance, 'now');
    const p = filmParams('s04');
    for (const t of [0, 3.3, 9, 18.2]) expect(poseAt(p, t)).toEqual(poseAt(p, t));
    expect(rnd).not.toHaveBeenCalled();
    expect(now).not.toHaveBeenCalled();
    expect(perf).not.toHaveBeenCalled();
  });

  it('slowmo divides time: t = 10 at x10 is t = 1 at x1', () => {
    const a = poseAt(sphereParams({ slowmo: 10 }), 10);
    const b = poseAt(sphereParams({ slowmo: 1 }), 1);
    expect(a.w).toBeCloseTo(1, 12);
    expect(a.mech).toEqual(b.mech);
  });

  it('scene 4 opens the nest, then ejects the capsule', () => {
    const p = filmParams('s04');
    expect(poseAt(p, 0).mech.open).toBe(0);
    expect(poseAt(p, (p.openAtS + p.openS) * p.slowmo + 0.01).mech.open).toBe(1);
    expect(poseAt(p, p.ejectAtS * p.slowmo).mech.eject).toBe(0);
    expect(poseAt(p, 19).mech.eject).toBe(1);
  });

  it('a start time of -1 keeps the knob where it is', () => {
    const p = sphereParams({ open: 0.4, openAtS: -1, ejectAtS: -1 });
    for (const t of [0, 5, 500]) expect(poseAt(p, t).mech.open).toBeCloseTo(0.4, 12);
  });

  it('timeOffsetMs shifts layer time', () => {
    const a = poseAt(sphereParams({ timeOffsetMs: 2000 }), 1);
    const b = poseAt(sphereParams(), 3);
    expect(a.mech).toEqual(b.mech);
  });

  it('roll turns the capsule about its axis; its centre stays put when alone', () => {
    const p = sphereParams({ subject: 'capsule', roll: 0, rollRate: 2, slowmo: 1 });
    const a = poseAt(p, 0);
    const b = poseAt(p, 1);
    expect(b.roll).toBeCloseTo(2, 12);
    expect(a.ball!.centre).toEqual([0, 0, 0]);
    expect(b.ball!.centre).toEqual([0, 0, 0]);
    expect(b.ball!.quat).not.toEqual(a.ball!.quat);
  });

  it('subject city draws no capsule; the camera keeps the bodies between its clip planes', () => {
    expect(poseAt(sphereParams({ subject: 'city' }), 0).ball).toBeNull();
    const d = dims();
    for (const id of ['s03', 's04', 's05', 's06'] as const) {
      for (const t of [0, 5, 12]) {
        const c = poseAt(filmParams(id), t).camera;
        expect(c.near).toBeGreaterThan(0);
        expect(c.far).toBeGreaterThan(c.near);
        expect(c.distance).toBeGreaterThan(d.cr);
      }
    }
  });

  it('ramp and smootherstep', () => {
    expect(smootherstep(0)).toBe(0);
    expect(smootherstep(1)).toBe(1);
    expect(smootherstep(0.5)).toBeCloseTo(0.5, 12);
    expect(ramp(0.2, 1, 2, 0.5)).toBeCloseTo(0.2, 12);
    expect(ramp(0.2, 1, 2, 3)).toBe(1);
  });
});
