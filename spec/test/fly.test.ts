import { describe, expect, it } from 'vitest';
import { FLIGHT_TOLERANCE, FlightKeysSchema, flightFit, FlightRecorder, flightFileName, flySaveTarget, FlyRig, saveFlightToScene, saveViewToScene, type FlightPose } from '../src/index.ts';

const start: FlightPose = { eye: [0, 100, 0], look: [0, 100, -50], fovDeg: 40 };
const near = (a: readonly number[], b: readonly number[], d = 1e-9): void => a.forEach((v, i) => expect(v).toBeCloseTo(b[i]!, -Math.log10(d)));

describe('free flight: the rig', () => {
  it('starts on the camera it is given, looking the same way', () => {
    const rig = new FlyRig({ eye: [10, 20, 30], look: [20, 30, 30], fovDeg: 35 }, { speedMps: 10, aimM: 100 });
    expect(rig.yawDeg).toBeCloseTo(90);
    expect(rig.pitchDeg).toBeCloseTo(45);
    const p = rig.pose();
    expect(p.fovDeg).toBe(35);
    near(p.look, [10 + 100 * Math.SQRT1_2, 20 + 100 * Math.SQRT1_2, 30], 1e-6);
  });

  it('moves with W A S D along the view and with E Q straight up and down, Shift faster, two keys no faster than one', () => {
    const rig = new FlyRig(start, { speedMps: 10 });
    expect(rig.key('KeyW', true)).toBe(true);
    rig.step(1);
    near(rig.eye, [0, 100, -10]);
    rig.key('KeyW', false);
    rig.key('KeyE', true);
    rig.step(0.5);
    near(rig.eye, [0, 105, -10]);
    rig.key('KeyE', false);
    rig.key('ShiftLeft', true);
    rig.key('KeyD', true);
    rig.step(1);
    near(rig.eye, [50, 105, -10]);
    rig.key('KeyW', true);
    rig.step(1);
    // forward and right together: 50 m in one second along the diagonal, not 70
    near(rig.eye, [50 + 50 * Math.SQRT1_2, 105, -10 - 50 * Math.SQRT1_2], 1e-6);
    expect(rig.moving).toBe(true);
    rig.release();
    expect(rig.moving).toBe(false);
    const was = [...rig.eye];
    rig.step(1);
    expect(rig.eye).toEqual(was);
    expect(rig.key('KeyZ', true)).toBe(false);
  });

  it('turns by a drag: right turns right, up looks up, and never past straight up', () => {
    const rig = new FlyRig(start, { speedMps: 10, degPerPx: 0.5 });
    rig.turn(180, 0);
    expect(rig.yawDeg).toBeCloseTo(90);
    near(rig.dir, [1, 0, 0], 1e-9);
    rig.turn(0, -60);
    expect(rig.pitchDeg).toBeCloseTo(30);
    rig.turn(0, -1000);
    expect(rig.pitchDeg).toBe(89);
    rig.key('KeyW', true);
    rig.step(1);
    expect(rig.eye[1]).toBeGreaterThan(109.9);
    rig.turn(360, 0);
    expect(rig.yawDeg).toBeCloseTo(-90);
  });

  it('turns by the arrow keys at its own rate while they are held, and still never past straight up', () => {
    const rig = new FlyRig(start, { speedMps: 10, turnDegPerS: 45 });
    const was = [...rig.eye];
    expect(rig.key('ArrowRight', true)).toBe(true);
    expect(rig.moving).toBe(true);
    rig.step(2);
    expect(rig.yawDeg).toBeCloseTo(90);
    expect(rig.eye).toEqual(was);
    rig.key('ArrowRight', false);
    rig.key('ArrowUp', true);
    rig.step(0.5);
    expect(rig.pitchDeg).toBeCloseTo(22.5);
    rig.step(10);
    expect(rig.pitchDeg).toBe(89);
    rig.key('ArrowUp', false);
    rig.key('ArrowLeft', true);
    rig.key('ArrowRight', true);
    rig.step(1);
    expect(rig.yawDeg).toBeCloseTo(90);
    rig.release();
    expect(rig.moving).toBe(false);
  });
});

describe('free flight: the recorder', () => {
  it('puts what the page drew, at its own uneven rate, on an even grid of frames, and simplifies a straight run to a few keys', () => {
    const rec = new FlightRecorder('island', 30);
    const rig = new FlyRig(start, { speedMps: 20 });
    rig.key('KeyW', true);
    let clock = 1000;
    rec.add(clock, rig.pose());
    for (const dt of [0.016, 0.033, 0.017, 0.05, 0.016, 0.1, 0.016, 0.016, 0.3, 0.2, 0.25, 0.3, 0.33, 0.359]) {
      clock += dt;
      rig.step(dt);
      rec.add(clock, rig.pose());
    }
    expect(rec.seconds).toBeCloseTo(2.003, 6);
    const frames = rec.frames();
    expect(frames.frames).toHaveLength(61);
    expect(frames.frames[30]!.t).toBe(1);
    near(frames.frames[30]!.eye, [0, 100, -20], 1e-6);
    const keys = rec.keys();
    // the path starts and stops without a jolt (a zero slope at its ends), so an even run needs a key or two past its ends' to keep pace
    expect(keys.keys.length).toBeGreaterThanOrEqual(2);
    expect(keys.keys.length).toBeLessThanOrEqual(6);
    expect(FlightKeysSchema.safeParse(keys).success).toBe(true);
    expect(flightFit(keys, frames)).toBeLessThanOrEqual(1);
    expect(flightFileName(keys)).toBe('island-path-2.0s.json');
  });

  it('keeps a turn within the tolerance, with more keys than a straight run', () => {
    const rec = new FlightRecorder('city');
    const rig = new FlyRig(start, { speedMps: 20 });
    rig.key('KeyW', true);
    for (let i = 0; i <= 60; i++) {
      rec.add(i / 30, rig.pose());
      rig.step(1 / 30);
      rig.turn(6, i < 30 ? -1 : 1);
    }
    const keys = rec.keys();
    expect(keys.keys.length).toBeGreaterThan(4);
    expect(keys.keys.length).toBeLessThan(30);
    expect(flightFit(keys, rec.frames(), FLIGHT_TOLERANCE)).toBeLessThanOrEqual(1);
  });

  it('refuses a clock that goes back, and an empty recording', () => {
    const rec = new FlightRecorder('island');
    expect(() => rec.frames()).toThrow(/Nothing/);
    rec.add(5, start);
    expect(() => rec.add(4, start)).toThrow(/went back/);
  });
});

describe('free flight: save to scene', () => {
  it('saves only from a page the editor serves, opened for a scene and a layer', () => {
    expect(flySaveTarget('http://127.0.0.1:4310/viewers/island/?scene=s07&layer=island')).toEqual({ api: 'http://127.0.0.1:4310/api/tool', scene: 's07', layer: 'island' });
    expect(flySaveTarget('http://127.0.0.1:4310/viewers/city/index.html?layer=city&scene=s12')?.scene).toBe('s12');
    expect(flySaveTarget('http://127.0.0.1:4310/viewers/island/world.html?scene=s07&layer=island')?.layer).toBe('island');
    expect(flySaveTarget('http://127.0.0.1:4310/viewers/island/../api.html?scene=s07&layer=island')).toBeNull();
    expect(flySaveTarget('http://127.0.0.1:4310/viewers/island/')).toBeNull();
    expect(flySaveTarget('https://example.github.io/lab/island/?scene=s07&layer=island')).toBeNull();
    expect(flySaveTarget('file:///tmp/viewers/island/?scene=s07&layer=island')).toBeNull();
    expect(flySaveTarget('not a url')).toBeNull();
  });

  const keys = FlightKeysSchema.parse({ version: 1, scene: 'island', interpolation: 'hermite', keys: [{ at: 0, eye: [0, 1, 0], look: [0, 1, -1] }, { at: 2, eye: [0, 1, -5], look: [0, 1, -6] }] });
  const target = { api: 'http://127.0.0.1:1/api/tool', scene: 's07', layer: 'island' };

  it('previews, then applies with the preview\'s plan and draft version', async () => {
    const sent: unknown[] = [];
    const post = async (_url: string, init: { body: string }) => {
      const body = JSON.parse(init.body) as { args: Record<string, unknown> };
      sent.push(body);
      const result = body.args['apply'] ? { success: true, message: 'Applied.' } : { success: true, preview: true, planHash: 'abc', draftVersion: 7 };
      return { ok: true, status: 200, json: async () => ({ result }) };
    };
    expect(await saveFlightToScene(target, keys, post)).toEqual({ ok: true, message: 'Applied.' });
    expect(sent).toEqual([
      { name: 'studio_flight_keys_set', args: { scene: 's07', layer: 'island', keys: keys.keys } },
      { name: 'studio_flight_keys_set', args: { scene: 's07', layer: 'island', keys: keys.keys, apply: true, planHash: 'abc', expectedDraftVersion: 7 } },
    ]);
  });

  it('says the editor\'s refusal, and a server that does not answer', async () => {
    const refuses = async () => ({ ok: true, status: 200, json: async () => ({ result: { success: false, message: 'Too low: 12 m under the ground at 1.2 s.' } }) });
    expect(await saveFlightToScene(target, keys, refuses)).toEqual({ ok: false, message: 'Too low: 12 m under the ground at 1.2 s.' });
    const forbidden = async () => ({ ok: false, status: 403, json: async () => { throw new Error('not json'); } });
    expect(await saveFlightToScene(target, keys, forbidden)).toEqual({ ok: false, message: 'The editor answered 403.' });
    const same = async () => ({ ok: true, status: 200, json: async () => ({ result: { success: true, message: 'Nothing to change.' } }) });
    expect(await saveFlightToScene(target, keys, same)).toEqual({ ok: true, message: 'Nothing to change.' });
  });

  it('saves keys in the film world as the layer\'s own Blender viewer, lens shift and all', async () => {
    const sent: unknown[] = [];
    const post = async (_url: string, init: { body: string }) => {
      const body = JSON.parse(init.body) as { args: Record<string, unknown> };
      sent.push(body);
      const result = body.args['apply'] ? { success: true, message: 'Applied.' } : { success: true, preview: true, planHash: 'p1', draftVersion: 3 };
      return { ok: true, status: 200, json: async () => ({ result }) };
    };
    const km = { ...keys, keys: [{ ...keys.keys[0]!, fovDeg: 58.7155 }, keys.keys[1]!], shiftY: -0.04 };
    expect(await saveViewToScene(target, km, post)).toEqual({ ok: true, message: 'Applied.' });
    const args = { scene: 's07', layer: 'island', viewer: { kind: 'blender', scene: 'island' }, keys: km.keys, shiftY: -0.04 };
    expect(sent).toEqual([
      { name: 'studio_viewer_set', args },
      { name: 'studio_viewer_set', args: { ...args, apply: true, planHash: 'p1', expectedDraftVersion: 3 } },
    ]);
  });
});
