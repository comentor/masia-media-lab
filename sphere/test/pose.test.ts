import { afterEach, describe, expect, it, vi } from 'vitest';
import { dims } from '../src/model';
import { filmParams, SPHERE_DEFAULTS, sphereParams } from '../src/params';
import { mechanism, poseAt, ramp, secondPlacement, smootherstep } from '../src/pose';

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

/** The nest and the capsule: by the film's timings when a layer sets none of their knobs, by the layer's own values when it does. */
describe('the nest and the capsule: two paths', () => {
  /** The film timings the package first drew scene 4 with: what every knob of the group defaults to. */
  const FILM = { open: 0, openAtS: 0.1, openS: 0.5, eject: 0, ejectAtS: 0.65, ejectS: 1.2, releaseM: 33.8, hatch: 0, hatchAtS: -1, hatchS: 0.5 } as const;
  const TIMES = [0, 0.9, 1, 3.3, 6, 6.5, 9.5, 12, 18.5];

  it('no knobs: the film timings (the defaults), the same pose as writing them all out', () => {
    for (const [k, v] of Object.entries(FILM)) expect(SPHERE_DEFAULTS[k as keyof typeof FILM], k).toBe(v);
    const none = sphereParams({});
    const written = sphereParams(FILM);
    for (const t of TIMES) expect(poseAt(none, t), `t=${t}`).toEqual(poseAt(written, t));
    expect(poseAt(none, 1).mech.open).toBe(0);
    expect(poseAt(none, 6).mech.open).toBe(1);
    expect(poseAt(none, 6.5).mech.eject).toBe(0);
    expect(poseAt(none, 6.5 + 6).mech.eject).toBeCloseTo(0.5, 12);
    expect(poseAt(none, 18.5).mech.eject).toBe(1);
    for (const t of TIMES) expect(poseAt(none, t).mech.hatch).toBe(0);
  });

  it("knobs set: the petals, the capsule and the top hatch follow the layer's own times, starts and distance", () => {
    const p = sphereParams({ slowmo: 1, open: 0.2, openAtS: 2, openS: 1, eject: 0.1, ejectAtS: 4, ejectS: 2, releaseM: 80, hatch: 0.3, hatchAtS: 7, hatchS: 0.5 });
    const at = (t: number) => poseAt(p, t).mech;
    expect(at(1)).toEqual(mechanism(0.2, 0.1, 0.3, 80));
    expect(at(2.5).open).toBeCloseTo(0.2 + 0.8 * smootherstep(0.5), 12);
    expect(at(3).open).toBe(1);
    expect(at(5).eject).toBeCloseTo(0.1 + 0.9 * smootherstep(0.5), 12);
    expect(at(6.9).hatch).toBe(0.3);
    expect(at(7.25).hatch).toBeCloseTo(0.3 + 0.7 * smootherstep(0.5), 12);
    expect(at(8)).toEqual(mechanism(1, 1, 1, 80));
    expect(at(8).flownM).toBeCloseTo(80, 9);
    expect(poseAt(sphereParams({ ...FILM, releaseM: 80 }), 19).mech.flownM).toBeCloseTo(80, 9);
  });

  it('a start of -1 holds a knob at its value: what an editor writes when a slider sets the value itself', () => {
    const p = sphereParams({ open: 0.6, openAtS: -1, eject: 0.3, ejectAtS: -1, hatch: 0.8, hatchAtS: -1 });
    for (const t of TIMES) expect(poseAt(p, t).mech).toEqual(mechanism(0.6, 0.3, 0.8, SPHERE_DEFAULTS.releaseM));
  });

  it('scene 4 of the film: the petals open from second 1 to 4, the capsule leaves at 2.5 and is let go by 9.5', () => {
    const p = filmParams('s04');
    expect(poseAt(p, 1).mech.open).toBe(0);
    expect(poseAt(p, 2.5).mech.open).toBeCloseTo(0.5, 12);
    expect(poseAt(p, 4).mech.open).toBe(1);
    expect(poseAt(p, 2.5).mech.eject).toBe(0);
    expect(poseAt(p, 6).mech.eject).toBeGreaterThan(0.1);
    expect(poseAt(p, 6).mech.eject).toBeLessThan(0.5);
    expect(poseAt(p, 9.5).mech.eject).toBeGreaterThan(0.5);
    expect(poseAt(p, 16).mech.flownM).toBeCloseTo(45, 9);
  });
});

describe('the second sphere', () => {
  it('is there only when turned on, and never with the capsule drawn alone', () => {
    expect(poseAt(sphereParams({}), 0).second).toBeNull();
    expect(poseAt(sphereParams({ second: true, subject: 'capsule' }), 0).second).toBeNull();
    expect(poseAt(sphereParams({ second: true, subject: 'city' }), 0).second).not.toBeNull();
  });

  it('stands where its knobs put it, scaled and turned, with its own petals held; the home sphere and the capsule do not move for it', () => {
    const p = sphereParams({ second: true, secondDist: 200, secondAz: 90, secondEl: 0, secondScale: 0.5, secondSpin: -90, secondOpen: 0.7 });
    const s = poseAt(p, 3).second!;
    expect(s.centre[0]).toBeCloseTo(200, 9);
    expect(s.centre[1]).toBeCloseTo(0, 9);
    expect(s.centre[2]).toBeCloseTo(0, 9);
    expect(secondPlacement({ secondDist: 10, secondAz: 0, secondEl: 90 - 1e-9 })[1]).toBeCloseTo(10, 6);
    expect(s.scale).toBe(0.5);
    expect(s.mech).toEqual(mechanism(0.7, 0, 0, 0));
    expect(poseAt(p, 30).second!.mech).toEqual(s.mech);
    expect(s.radius).toBeLessThan(dims().R);
    const off = poseAt(sphereParams({ secondDist: 200, secondOpen: 0.7 }), 3);
    expect({ ...poseAt(p, 3), second: null, camera: null }).toEqual({ ...off, camera: null });
  });

  it('the camera keeps the second sphere between its clip planes', () => {
    const p = sphereParams({ second: true, secondDist: 3000, secondAz: 180 });
    const c = poseAt(p, 0).camera;
    const s = poseAt(p, 0).second!;
    const dist = Math.hypot(...c.position.map((v, k) => v - (s.centre[k] as number)));
    expect(c.near).toBeLessThan(dist - s.radius);
    expect(c.far).toBeGreaterThan(dist + s.radius);
  });
});
