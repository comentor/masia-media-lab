/**
 * When the measuring did not work, no gate may pass. NaN is what a number that was never read looks like, and every
 * comparison with it is false, so a gate that only looks for the bad lets it through.
 */
import { describe, expect, it } from 'vitest';
import { gateBlackFrozen } from '../src/gates/black-frozen.ts';
import { gateCadence } from '../src/gates/cadence.ts';
import { gateFlicker } from '../src/gates/flicker.ts';
import { gateLoudness } from '../src/gates/loudness.ts';
import { gateMedia } from '../src/gates/media.ts';
import type { MediaInfo } from '../src/types.ts';
import { makeSeries } from './series.ts';

const FPS = 30;
const FRAMES = 150;

describe('a picture whose statistics were not read', () => {
  const blind = makeSeries({ frames: FRAMES, fps: FPS, yavg: () => Number.NaN, ymax: () => Number.NaN });

  it('fails every gate that reads it, and says why', () => {
    for (const r of [gateCadence(blind, FPS), gateBlackFrozen(blind, FPS, FRAMES / FPS), gateFlicker(blind, FPS)]) {
      expect(r.status, r.id).toBe('FAIL');
      expect(r.detail.join(' '), r.id).toMatch(/frames without a (mean|peak) luma/);
    }
  });

  it('fails when only some frames have no luma or no time', () => {
    const holes = makeSeries({ frames: FRAMES, fps: FPS, ymax: (i) => (i === 60 ? Number.NaN : 220) });
    expect(gateBlackFrozen(holes, FPS, FRAMES / FPS).status).toBe('FAIL');
    const noTime = { ...makeSeries({ frames: FRAMES, fps: FPS }), t: Array.from({ length: FRAMES }, (_, i) => (i === 7 ? Number.NaN : i / FPS)) };
    const r = gateCadence(noTime, FPS);
    expect(r.status).toBe('FAIL');
    expect(r.detail.join(' ')).toContain('1 frames without a time');
  });

  it('still passes a series that was read', () => {
    const ok = makeSeries({ frames: FRAMES, fps: FPS });
    expect(gateBlackFrozen(ok, FPS, FRAMES / FPS).status).toBe('PASS');
    expect(gateCadence(ok, FPS).status).toBe('PASS');
  });
});

describe('a picture too short to be a film', () => {
  const info: MediaInfo = {
    durationS: 1 / FPS,
    sizeBytes: 1000,
    video: { codec: 'h264', width: 320, height: 180, fps: FPS, durationS: 1 / FPS, packets: 1 },
    audio: null,
    subtitleStreams: 0,
  };

  it('fails a single frame', () => {
    const r = gateMedia({ info, decoded: { frames: 1, lastPtsS: 0 } }, { soundRequired: false });
    expect(r.status).toBe('FAIL');
    expect(r.detail.join(' ')).toContain('1 frame decoded');
  });

  it('fails a last frame that has no time', () => {
    const r = gateMedia({ info: { ...info, durationS: 3, video: { ...info.video!, durationS: 3, packets: 90 } }, decoded: { frames: 90, lastPtsS: Number.NaN } }, { soundRequired: false });
    expect(r.status).toBe('FAIL');
    expect(r.detail.join(' ')).toContain('no presentation time');
  });

  it('passes a film of 90 frames at 30 fps', () => {
    const r = gateMedia({ info: { ...info, durationS: 3, video: { ...info.video!, durationS: 3, packets: 90 } }, decoded: { frames: 90, lastPtsS: 89 / FPS } }, { soundRequired: false });
    expect(r.status).toBe('PASS');
  });
});

describe('sound that was not measured', () => {
  it('fails when the loudness pass ran and printed no summary', () => {
    const r = gateLoudness({ integrated: Number.NaN, range: Number.NaN, truePeak: Number.NaN });
    expect(r.status).toBe('FAIL');
    expect(r.detail.join(' ')).toContain('no EBU R128 summary');
  });
});
