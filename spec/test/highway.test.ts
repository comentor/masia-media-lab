import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  HIGHWAY_BOLT, highwayAt, highwayBoltAt, highwayBoltFrom, highwayBoltLight, highwayHeading, highwayMarks, highwayTimes, highwayWithStopLine,
  makeHighway, type HighwayLanes, type HighwayMarkings, type HighwayPlay,
} from '../src/index.ts';

// Scene 2 of the lore film: what import-published.mjs read from the published shots document (its traffic layer), and where it
// laid the road picture (the `marks` layer's params).
const published = JSON.parse(readFileSync(new URL('../scripts/lore-12-published.json', import.meta.url), 'utf8'));
const s02 = published.scenes[1];
const input = s02.highway as { size: { w: number; h: number }; lanes: HighwayLanes; markings: HighwayMarkings; play: HighwayPlay; sprites: unknown[] };
const road = s02.layers.find((l: { id: string }) => l.id === 'marks').params as { k: number; left0: number; left1: number; top: number; spanMs: number };
const ASPECT = 16 / 9;
/** A road px at scene ms t, in frame fractions. */
const toFrame = (x: number, y: number, t: number): [number, number] => {
  const left = road.left0 + ((road.left1 - road.left0) * t) / road.spanMs;
  return [(left + x * road.k) / ASPECT, road.top + y * road.k];
};
const lanes = highwayWithStopLine(input.lanes, input.markings, input.play.masiaScale ?? 1);
const make = () => makeHighway({ ...input.play, otherSprites: input.sprites.length - 1 }, lanes);
const h = make();
const masia = (t: number) => highwayAt(h, t)[0]!;

describe('highway: the left-turn jam of the lore film, scene 2', () => {
  it('stops her behind the painted stop line, her front edge just short of it', () => {
    const stop = lanes.mineLeft.stop!;
    expect(stop[0]).toBeCloseTo(1152.19, 1);
    expect(stop[1]).toBeCloseTo(579.34, 1);
    expect(stop[1]).toBeGreaterThan(input.markings.stopMineY);
    // the document's own stop point is past the line; the film's painter puts her by the painted line, as the cut shows
    expect(input.lanes.mineLeft.stop![1]).toBeLessThan(input.markings.stopMineY);
  });

  it('times her on the sentences: at her line at 0.8 of the first, off the road at 0.15 of the third', () => {
    const t = highwayTimes(h);
    expect(t.arriveMs).toBeCloseTo(2800, 6);
    expect(t.boltMs).toBeCloseTo(11428, 6);
    expect(t.boltEndMs).toBeCloseTo(13450.4, 6);
    expect(t.resumeMs).toBeCloseTo(14398.4, 6);
  });

  it('puts her where the published cut shows her: waiting at the line, creeping, then the bolt into the sky', () => {
    // measured on the cut (scene 2 starts at 11.22 s): her centre at 3.5 s and 8 s, the head of the bolt's trail at 12 s
    const near = (t: number, want: [number, number], tol: number) => {
      const m = masia(t);
      const [cx, cy] = toFrame(m.x, m.y, t);
      expect(Math.abs(cx - want[0]), `${t} ms x`).toBeLessThan(tol);
      expect(Math.abs(cy - want[1]), `${t} ms y`).toBeLessThan(tol);
    };
    near(3500, [0.691, 0.625], 0.006);
    near(8000, [0.672, 0.574], 0.006);
    near(12000, [0.672, 0.278], 0.012);
    expect(masia(3500).lane).toBe('mineLeft');
    expect(masia(12000).lane).toBe('sky');
  });

  it('plays the jam: oncoming batches that keep their room in each lane, two creeps, two ahead of her, three queued behind, the right lane flowing', () => {
    expect(h.jam.ships).toHaveLength(59);
    expect(h.jam.creeps).toHaveLength(2);
    expect(h.jam.creeps.map((c) => Math.round(c.t0))).toEqual([4048, 8641]);
    expect(h.actors.map((a) => a.id)).toEqual(['ahead-0', 'ahead-1', 'behind-0', 'behind-1', 'behind-2', ...Array.from({ length: 11 }, (_, i) => `right-${i}`)]);
    for (let t = 0; t <= 16800; t += 700) {
      const all = highwayAt(h, t);
      for (const lane of ['oncomingInner', 'oncomingOuter'] as const) {
        const s = all.filter((a) => a.lane === lane).map((a) => a.s).sort((a, b) => a - b);
        for (let i = 1; i < s.length; i += 1) expect(s[i]! - s[i - 1]!, `${lane} at ${t} ms`).toBeGreaterThan(0.85 - 1e-6);
      }
      // the queue behind her never runs into her
      const m = all[0]!;
      if (t < highwayTimes(h).resumeMs && m.lane === 'mineLeft') for (const a of all.filter((x) => x.lane === 'mineLeft' && x.kind === 'other' && x.s < m.s)) expect(m.s - a.s, `${a.id} at ${t} ms`).toBeGreaterThan(0.45);
    }
  });

  it('is the same traffic every time: seeded, no clock', () => {
    const again = make();
    for (const t of [0, 2800, 6000, 11500, 16799]) expect(highwayAt(again, t)).toEqual(highwayAt(h, t));
  });

  it('flies her from where she stands to the target in the sky, shrinking and fading, with a flash and a twinkle', () => {
    const times = highwayTimes(h);
    const from = highwayBoltFrom(h);
    expect(from.x).toBeCloseTo(1114.09, 1);
    expect(from.y).toBeCloseTo(506.64, 1);
    expect(highwayBoltAt(from, times, times.boltMs)).toMatchObject({ x: from.x, y: from.y, e: 0, depthScale: 1 });
    const gone = highwayBoltAt(from, times, times.boltEndMs);
    expect(gone.x).toBeCloseTo(HIGHWAY_BOLT.target.x, 6);
    expect(gone.y).toBeCloseTo(HIGHWAY_BOLT.target.y, 6);
    expect(gone.depthScale).toBeCloseTo(0, 9);
    expect(masia(times.boltEndMs).opacity).toBe(0);
    const span = times.boltEndMs - times.boltMs;
    expect(highwayBoltLight(times, times.boltMs + 0.08 * span).flash).toBeCloseTo(1, 6);
    expect(highwayBoltLight(times, times.boltMs + 0.2 * span).flash).toBe(0);
    expect(highwayBoltLight(times, times.boltEndMs).twinkle).toBeGreaterThan(0.5);
    expect(highwayBoltLight(times, times.resumeMs)).toEqual({ flash: 0, twinkle: 0 });
    expect(highwayBoltLight(times, times.boltMs - 1)).toEqual({ flash: 0, twinkle: 0 });
  });

  it('paints our side: the stop line, two arrows (the left one with its branch and head), the give-way triangle with its centre cut out', () => {
    const shapes = highwayMarks(input.markings);
    expect(shapes).toHaveLength(7);
    expect(shapes.map((s) => s.hole)).toEqual([false, false, false, false, false, false, true]);
    const rows = shapes[0]!.points.map(([, y]) => y);
    expect(Math.min(...rows)).toBeLessThan(input.markings.stopMineY);
    expect(Math.max(...rows)).toBeGreaterThan(input.markings.stopMineY);
    for (const s of shapes) {
      for (const [x, y] of s.points) {
        expect(x).toBeGreaterThan(0);
        expect(x).toBeLessThan(input.size.w);
        expect(y).toBeGreaterThan(input.markings.vanishY);
        expect(y).toBeLessThan(input.size.h);
      }
    }
  });

  it('turns the others up the road, towards the horizon, in every lane', () => {
    for (const a of highwayAt(h, 6000).slice(1)) expect(Math.abs(highwayHeading(h, a)), a.id).toBeLessThan(Math.PI / 2);
    expect(highwayHeading(h, { lane: 'sky', s: 0 })).toBe(0);
  });

  it('only does the jam the film plays', () => {
    expect(() => makeHighway({ ...input.play, preset: 'free-flow' }, lanes)).toThrow(/left-turn jam/);
    expect(() => makeHighway({ ...input.play, spanMs: [5000, 5000] }, lanes)).toThrow(/3 sentences/);
  });
});
