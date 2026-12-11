import { describe, expect, it } from 'vitest';
import { cadenceOfRate, cadenceOfSamples, clipRateAt, clipTimeMs, predictFilmCadence, type FilmSpec } from '../src/engine.ts';
import { loadMini } from './helpers/fixture.ts';

describe('retime', () => {
  it('a constant rate scales time', () => {
    expect(clipTimeMs(undefined, 1000)).toBe(1000);
    expect(clipTimeMs({ rate: 2 }, 1000)).toBe(2000);
    expect(clipTimeMs({ rate: 0.5 }, 1000)).toBe(500);
  });

  it('piecewise segments integrate the rate and stay continuous', () => {
    const video = { rate: 1, segments: [{ fromMs: 1000, toMs: 2000, rate: 0.5 }, { fromMs: 3000, toMs: 4000, rate: 2 }] };
    expect(clipTimeMs(video, 1000)).toBe(1000);
    expect(clipTimeMs(video, 2000)).toBe(1500); // half speed for a second
    expect(clipTimeMs(video, 3000)).toBe(2500); // then full speed
    expect(clipTimeMs(video, 4000)).toBe(4500); // then double speed
    expect(clipTimeMs(video, 5000)).toBe(5500);
    expect(clipTimeMs(video, 1500)).toBe(1250);
    expect(Math.abs(clipTimeMs(video, 2000.001) - clipTimeMs(video, 1999.999))).toBeLessThan(0.01);
  });

  it('the earlier segment wins an overlap', () => {
    const video = { rate: 1, segments: [{ fromMs: 0, toMs: 1000, rate: 2 }, { fromMs: 500, toMs: 1500, rate: 4 }] };
    expect(clipTimeMs(video, 1000)).toBe(2000);
    expect(clipTimeMs(video, 1500)).toBe(2000 + 500 * 4);
  });

  it('reports the instantaneous rate', () => {
    const video = { rate: 1, segments: [{ fromMs: 1000, toMs: 2000, rate: 0.5 }] };
    expect(clipRateAt(video, 500)).toBe(1);
    expect(clipRateAt(video, 1500)).toBe(0.5);
  });
});

describe('cadence prediction', () => {
  it('a clip at the film rate steps one frame per film frame: even', () => {
    const v = cadenceOfRate({ clipFps: 30, filmFps: 30, rate: 1 });
    expect(v.advance).toEqual({ mean: 1, min: 1, max: 1 });
    expect(v.irregular).toBe(false);
    expect(v.pattern).toBe('1/1');
  });

  it('a 24 fps clip at x1.12 on a 25 fps film steps 1-1-...-2: irregular', () => {
    const v = cadenceOfRate({ clipFps: 24, filmFps: 25, rate: 1.12 });
    expect(v.advance.min).toBe(1);
    expect(v.advance.max).toBe(2);
    expect(v.advance.mean).toBeCloseTo(1.075, 2);
    expect(v.irregular).toBe(true);
  });

  it('the same clip on a 60 fps grid never double-steps, but holds frames 2-2-3: pulldown judder is flagged too', () => {
    const v = cadenceOfRate({ clipFps: 24, filmFps: 60, rate: 1.12 });
    expect(v.advance.max).toBe(1);
    expect(v.advance.mean).toBeCloseTo(0.448, 2);
    expect(v.pattern).toBe('1/2');
    expect(v.irregular).toBe(true);
  });

  it('a 30 fps clip at x1.047 on a 25 fps film jolts; on 60 fps it holds 2-2-2', () => {
    expect(cadenceOfRate({ clipFps: 30, filmFps: 25, rate: 1.047 }).irregular).toBe(true);
    const calm = cadenceOfRate({ clipFps: 30, filmFps: 60, rate: 1 });
    expect(calm.irregular).toBe(false);
    expect(calm.pattern).toBe('1/2');
  });

  it('a loop wrap or a gap restarts the run instead of counting as a hitch', () => {
    const samples: [number, number][] = [];
    for (let k = 0; k < 30; k += 1) samples.push([k, k]);
    for (let k = 30; k < 60; k += 1) samples.push([k, k - 30]); // wrapped to the start
    expect(cadenceOfSamples(samples, 30).irregular).toBe(false);
  });

  it('predicts a whole spec by walking the film grid, listing clips it cannot measure', () => {
    const spec = loadMini();
    const withVideo: FilmSpec = {
      ...spec,
      scenes: [
        {
          ...spec.scenes[0]!,
          layers: [{ id: 'v', kind: 'video', src: 'a.mp4', startMs: 0, endMs: 4000, z: 1, opacity: 1, video: { rate: 1 } }],
        },
        {
          ...spec.scenes[1]!,
          layers: [{ id: 'w', kind: 'video', src: 'unknown.mp4', startMs: 0, endMs: 4000, z: 1, opacity: 1 }],
        },
      ],
    };
    const known = (src: string) => (src === 'a.mp4' ? { fps: 30, durationS: 10 } : undefined);
    const at30 = predictFilmCadence({ ...withVideo, fps: 30 }, { clipOf: known });
    expect(at30.layers).toHaveLength(1);
    expect(at30.layers[0]).toMatchObject({ sceneId: 's01', layerId: 'v' });
    expect(at30.unknown).toEqual(['unknown.mp4']);
    expect(at30.layers[0]!.irregular).toBe(false); // 30 on 30: every film frame is a new clip frame
    const at60 = predictFilmCadence({ ...withVideo, fps: 60 }, { clipOf: known });
    expect(at60.layers[0]!.irregular).toBe(false); // 30 on 60: each frame held for exactly two film frames
    expect(at60.layers[0]!.advance.max).toBe(1);
  });
});
