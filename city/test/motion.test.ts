import { describe, expect, it } from 'vitest';
import { formatMotion, measureMotion, type MotionCamera } from '../src/motion';
import { add, mul, type Vec3 } from '../src/vec3';

const FPS = 30;
const FRAMES = 91;
const FOV = 40;
const Y: Vec3 = [0, 1, 0];

/** A camera on a circle of radius `r` about the origin in the horizontal plane, at angle `phi(t)`, looking at the origin. */
const orbit = (r: number, phi: (t: number) => number, up: (t: number) => Vec3 = () => Y) => (t: number): MotionCamera => ({
  position: [r * Math.cos(phi(t)), 0, r * Math.sin(phi(t))], target: [0, 0, 0], up: up(t), fovDeg: FOV,
});

describe('measureMotion: the view turns', () => {
  it('a steady orbit turns at its rate and does not accelerate', () => {
    const rate = 0.4; // rad/s
    const m = measureMotion(orbit(100, (t) => rate * t), FRAMES, FPS);
    expect(m.turn.peak).toBeCloseTo((rate * 180) / Math.PI, 6);
    expect(m.turn.mean).toBeCloseTo((rate * 180) / Math.PI, 6);
    expect(m.turnAccel.peak).toBeLessThan(1e-6);
    expect(m.zoom.peak).toBeLessThan(1e-9);
    expect(m.slide.peak).toBeLessThan(1e-9);
  });

  it('a turn that speeds up at a steady rate has that acceleration', () => {
    const a = 0.2; // rad/s^2
    const m = measureMotion(orbit(100, (t) => 0.5 * a * t * t), FRAMES, FPS);
    expect(m.turnAccel.mean).toBeCloseTo((a * 180) / Math.PI, 1);
    expect(m.turnAccel.peak).toBeLessThan(((a * 180) / Math.PI) * 1.02);
  });

  it('a sudden change of the turn shows as one large acceleration, at the right time', () => {
    const phi = (t: number): number => (t < 1.5 ? 0.1 * t : 0.15 + 0.9 * (t - 1.5));
    const m = measureMotion(orbit(100, phi), FRAMES, FPS);
    expect(m.turnAccel.peak).toBeGreaterThan(20);
    expect(Math.abs(m.turnAccel.at - 1.5)).toBeLessThan(2 / FPS);
  });
});

describe('measureMotion: the zoom', () => {
  it('an exponential approach has a constant d(lnD)/dt and no change in it', () => {
    const k = 0.8;
    const cam = (t: number): MotionCamera => ({ position: [0, 0, 500 * Math.exp(k * t)], target: [0, 0, 0], up: Y, fovDeg: FOV });
    const m = measureMotion(cam, FRAMES, FPS);
    expect(m.zoom.peak).toBeCloseTo(k, 9);
    expect(m.zoom.mean).toBeCloseTo(k, 9);
    expect(m.zoomAccel.peak).toBeLessThan(1e-9);
    expect(m.turn.peak).toBeLessThan(1e-9);
  });

  it('ln D that grows with the square of time has the matching change in zoom rate', () => {
    const a = 0.3;
    const cam = (t: number): MotionCamera => ({ position: [0, 0, 500 * Math.exp(0.5 * a * t * t)], target: [0, 0, 0], up: Y, fovDeg: FOV });
    const m = measureMotion(cam, FRAMES, FPS);
    expect(m.zoomAccel.mean).toBeCloseTo(a, 6);
    expect(m.zoomAccel.peak).toBeCloseTo(a, 6);
  });
});

describe('measureMotion: the target slides', () => {
  it('a camera that carries its target sideways slides it by speed / (2 D tan(fov / 2)) frame heights per second', () => {
    const v = 30; // m/s
    const d = 200;
    const cam = (t: number): MotionCamera => {
      const target: Vec3 = [v * t, 0, 0];
      return { position: add(target, [0, 0, d]), target, up: Y, fovDeg: FOV };
    };
    const m = measureMotion(cam, FRAMES, FPS);
    const want = v / (2 * d * Math.tan((FOV * Math.PI) / 360));
    // The previous frame's target is one frame behind the centre, so it is seen a little off: within a frame of the formula.
    expect(m.slide.mean).toBeGreaterThan(want * 0.99);
    expect(m.slide.mean).toBeLessThan(want * 1.01);
    expect(m.turn.peak).toBeLessThan(1e-9);
  });

  it('a target that stays centred does not slide, however the eye orbits and zooms', () => {
    const shifted = (t: number): MotionCamera => ({
      position: add([5, 5, 5], mul([Math.cos(t), 0.2, Math.sin(t)], 300 * Math.exp(0.3 * t))), target: [5, 5, 5], up: Y, fovDeg: FOV,
    });
    expect(measureMotion(shifted, FRAMES, FPS).slide.peak).toBeLessThan(1e-9);
  });
});

describe('measureMotion: up and twist', () => {
  it('a constant up gives no flip and almost no twist on a steady orbit', () => {
    const m = measureMotion(orbit(100, (t) => 0.4 * t), FRAMES, FPS);
    expect(m.upFlips).toBe(0);
    expect(m.upStepMaxDeg).toBe(0);
    expect(Math.abs(m.twistTotal)).toBeLessThan(1e-6);
  });

  it('an up that turns about the view axis at a steady rate twists the image at that rate', () => {
    const rate = 0.5; // rad/s about the view axis (the eye is on +z, looking down -z)
    const up = (t: number): Vec3 => [Math.sin(rate * t), Math.cos(rate * t), 0];
    const m = measureMotion(orbit(100, () => Math.PI / 2, up), FRAMES, FPS);
    expect(Math.abs(m.twist.peak)).toBeCloseTo((rate * 180) / Math.PI, 4);
    expect(m.upFlips).toBe(0);
    expect(Math.abs(m.twistTotal)).toBeCloseTo(((rate * (FRAMES - 1)) / FPS * 180) / Math.PI, 3);
  });

  it('an up that is negated between two frames is one flip and a half-turn of the image', () => {
    const flipAt = 1.0;
    const up = (t: number): Vec3 => (t < flipAt ? Y : [0, -1, 0]);
    const m = measureMotion(orbit(100, (t) => 0.2 * t, up), FRAMES, FPS);
    expect(m.upFlips).toBe(1);
    expect(m.upStepMaxDeg).toBeCloseTo(180, 6);
    expect(m.twist.peak / FPS).toBeGreaterThan(170);
    expect(Math.abs(m.twist.at - flipAt)).toBeLessThan(1 / FPS);
  });
});

describe('measureMotion: report', () => {
  it('has the per-frame series of the right lengths and a table with every measure', () => {
    const m = measureMotion(orbit(100, (t) => 0.4 * t), FRAMES, FPS);
    expect(m.series.t).toHaveLength(FRAMES);
    expect(m.series.turn).toHaveLength(FRAMES - 1);
    expect(m.series.turnAccel).toHaveLength(FRAMES - 2);
    expect(m.series.zoomAccel).toHaveLength(FRAMES - 2);
    const text = formatMotion(m);
    for (const name of ['view turn', 'view turn change', 'target slide', 'zoom d(lnD)/dt', 'zoom change', 'image twist', 'flips']) {
      expect(text).toContain(name);
    }
  });

  it('refuses fewer than four frames and a clock that does not run', () => {
    expect(() => measureMotion(orbit(100, () => 0), 3, FPS)).toThrow(/four frames/);
    expect(() => measureMotion(orbit(100, () => 0), 10, 0)).toThrow(/fps/);
  });
});
