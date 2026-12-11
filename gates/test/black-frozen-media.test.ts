import { describe, expect, it } from 'vitest';
import { gateBlackFrozen } from '../src/gates/black-frozen.ts';
import { gateMedia } from '../src/gates/media.ts';
import type { MediaInfo } from '../src/types.ts';
import { makeSeries, noise } from './series.ts';

const FPS = 30;
const live = (i: number): number => 4 + noise(i);

describe('black-frozen', () => {
  it('passes a film that moves and never goes dark', () => {
    expect(gateBlackFrozen(makeSeries({ frames: 300, fps: FPS, ydif: live }), FPS, 10).status).toBe('PASS');
  });

  it('fails a black gap in the middle', () => {
    const series = makeSeries({ frames: 300, fps: FPS, ymax: (i) => (i >= 90 && i < 105 ? 16 : 220), ydif: live });
    const r = gateBlackFrozen(series, FPS, 10);
    expect(r.status).toBe('FAIL');
    expect(r.detail[0]).toContain('black');
  });

  it('counts a freeze through the keyframe refreshes of its encode', () => {
    const series = makeSeries({ frames: 450, fps: FPS, ydif: (i) => (i >= 120 && i < 240 ? (i % 30 === 0 ? 0.27 : 0) : live(i)) });
    const r = gateBlackFrozen(series, FPS, 15);
    expect(r.status).toBe('FAIL');
    expect(r.data.longestFrozenS as number).toBeGreaterThan(3.9);
  });

  it('lets a fade-in at the first frame run for a second', () => {
    const fade = makeSeries({ frames: 300, fps: FPS, ymax: (i) => (i < 20 ? 16 : 220), ydif: live });
    expect(gateBlackFrozen(fade, FPS, 10).status).toBe('PASS');
    const longFade = makeSeries({ frames: 300, fps: FPS, ymax: (i) => (i < 60 ? 16 : 220), ydif: live });
    expect(gateBlackFrozen(longFade, FPS, 10).status).toBe('FAIL');
  });

  it('fails a picture that stops for three seconds, unless a hold was asked for', () => {
    const series = makeSeries({ frames: 450, fps: FPS, ydif: (i) => (i >= 120 && i < 240 ? 0 : live(i)) });
    expect(gateBlackFrozen(series, FPS, 15).status).toBe('FAIL');
    expect(gateBlackFrozen(series, FPS, 15, { allowFrozen: [{ fromS: 3.5, toS: 8.5 }] }).status).toBe('PASS');
  });
});

const info = (over: Partial<MediaInfo> = {}): MediaInfo => ({
  durationS: 10,
  sizeBytes: 1000,
  video: { codec: 'h264', width: 1920, height: 1080, fps: 60, durationS: 10, packets: 600 },
  audio: { codec: 'aac', sampleRate: 48000, channels: 2, durationS: 10 },
  subtitleStreams: 0,
  ...over,
});

describe('media', () => {
  const decoded = { frames: 600, lastPtsS: 599 / 60 };

  it('passes a film as promised', () => {
    const r = gateMedia({ info: info(), decoded }, { fps: 60, durationS: 10.2, width: 1920, height: 1080 });
    expect(r.status).toBe('PASS');
  });

  it('fails a film at 25 fps that was promised at 60', () => {
    const r = gateMedia({ info: info({ video: { ...info().video!, fps: 25 } }), decoded: null }, { fps: 60 });
    expect(r.status).toBe('FAIL');
    expect(r.detail[0]).toContain('expected 60');
  });

  it('fails a length that is more than half a second off', () => {
    expect(gateMedia({ info: info(), decoded }, { durationS: 11 }).status).toBe('FAIL');
  });

  it('fails when the sound ends well before the picture', () => {
    const r = gateMedia({ info: info({ audio: { codec: 'aac', sampleRate: 48000, channels: 2, durationS: 8 } }), decoded }, {});
    expect(r.status).toBe('FAIL');
    expect(r.detail.join(' ')).toContain('gap');
  });

  it('fails when frames were lost: the last one is shown later than the rate implies', () => {
    expect(gateMedia({ info: info(), decoded: { frames: 590, lastPtsS: 10 } }, {}).status).toBe('FAIL');
  });

  it('wants sound unless told it may be silent', () => {
    const silent = info({ audio: null });
    expect(gateMedia({ info: silent, decoded }, {}).status).toBe('FAIL');
    expect(gateMedia({ info: silent, decoded }, { soundRequired: false }).status).toBe('PASS');
  });

  it('fails a file with no picture', () => {
    expect(gateMedia({ info: info({ video: null }), decoded: null }, {}).status).toBe('FAIL');
  });
});
