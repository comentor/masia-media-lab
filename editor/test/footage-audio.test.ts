import { describe, expect, it, vi } from 'vitest';
import { DRIFT_S, FootageAudio, type AudioLike } from '../app/footage-audio';

class FakeAudio implements AudioLike {
  src = '';
  currentTime = 0;
  playbackRate = 1;
  muted = false;
  paused = true;
  preload = '';
  plays = 0;
  seeks: number[] = [];
  /** What `play()` does next: start, be refused for want of a click, or never settle (a start in flight). */
  next: 'start' | 'refuse' | 'hang' = 'start';
  private listeners = new Map<string, () => void>();

  play(): Promise<void> {
    this.plays++;
    if (this.next === 'refuse') return Promise.reject(Object.assign(new Error('play() failed: no user gesture'), { name: 'NotAllowedError' }));
    if (this.next === 'hang') return new Promise(() => undefined);
    this.paused = false;
    return Promise.resolve();
  }
  pause(): void {
    this.paused = true;
  }
  addEventListener(type: string, listener: () => void): void {
    this.listeners.set(type, listener);
  }
  fail(): void {
    this.listeners.get('error')?.();
  }
}

const cue = (sourceMs: number, extra: Partial<{ src: string; rate: number }> = {}) => ({ src: 'https://cut.example/a.mp4', sourceMs, rate: 1, ...extra });
const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

describe('the preview sound follows the clock', () => {
  it('starts at the source time the cue gives, and is silent when paused or when there is no cue', async () => {
    const el = new FakeAudio();
    const audio = new FootageAudio(el);
    expect(audio.follow(cue(12_500), false)).toEqual({ action: 'silent' });
    expect(el.plays).toBe(0);
    expect(audio.follow(cue(12_500), true)).toEqual({ action: 'started' });
    await settle();
    expect(el).toMatchObject({ src: 'https://cut.example/a.mp4', currentTime: 12.5, paused: false, preload: 'auto' });
    expect(audio.follow(null, true)).toEqual({ action: 'silent' });
    expect(el.paused).toBe(true);
    expect(audio.follow(cue(13_000), false)).toEqual({ action: 'silent' });
  });

  it('leaves the element alone while it is within a quarter second of the clock, and moves it when it is not', async () => {
    const el = new FakeAudio();
    const audio = new FootageAudio(el);
    audio.follow(cue(10_000), true);
    await settle();
    el.currentTime = 10.1; // the element runs on its own between the clock's ticks
    expect(audio.follow(cue(10_000 + (DRIFT_S - 0.1) * 1000 + 100 - 100), true)).toEqual({ action: 'steady' });
    expect(el.currentTime).toBe(10.1);
    expect(audio.follow(cue(60_000), true)).toEqual({ action: 'seeked' });
    expect(el.currentTime).toBeGreaterThanOrEqual(60);
    expect(el.currentTime).toBeLessThan(60.2);
  });

  it('follows a change of speed and of source', async () => {
    const el = new FakeAudio();
    const audio = new FootageAudio(el);
    audio.follow(cue(1000, { rate: 0.5 }), true);
    await settle();
    expect(el.playbackRate).toBe(0.5);
    audio.follow(cue(1000, { src: 'https://cut.example/b.mp4' }), true);
    expect(el.src).toBe('https://cut.example/b.mp4');
    audio.follow(cue(1000, { rate: 99 }), true);
    expect(el.playbackRate).toBe(4);
  });

  it('when the browser wants a click first: says so once, waits, and starts after the click', async () => {
    const el = new FakeAudio();
    el.next = 'refuse';
    const onBlocked = vi.fn();
    const audio = new FootageAudio(el, onBlocked);
    audio.follow(cue(5000), true);
    await settle();
    expect(audio.blocked).toBe(true);
    expect(onBlocked).toHaveBeenCalledExactlyOnceWith(true);
    // the clock keeps ticking: no new attempt, no restart storm, until the person has clicked
    for (let i = 0; i < 20; i++) audio.follow(cue(5000 + i * 16), true);
    await settle();
    expect(el.plays).toBe(1);
    el.next = 'start';
    audio.unlock();
    audio.follow(cue(5400), true);
    await settle();
    expect(el.plays).toBe(2);
    expect(el.paused).toBe(false);
    expect(audio.blocked).toBe(false);
    expect(onBlocked).toHaveBeenLastCalledWith(false);
  });

  it('does not start a second time while the first start is still in flight', async () => {
    const el = new FakeAudio();
    el.next = 'hang';
    const audio = new FootageAudio(el);
    audio.follow(cue(0), true);
    for (let i = 1; i < 10; i++) audio.follow(cue(i * 16), true);
    expect(el.plays).toBe(1);
  });

  it('is silent while muted, and again after it is unmuted', async () => {
    const el = new FakeAudio();
    const audio = new FootageAudio(el);
    audio.follow(cue(2000), true);
    await settle();
    audio.setMuted(true);
    expect(el.paused).toBe(true);
    expect(el.muted).toBe(true);
    expect(audio.follow(cue(2100), true)).toEqual({ action: 'silent' });
    audio.setMuted(false);
    expect(audio.follow(cue(2200), true)).toEqual({ action: 'started' });
  });

  it('gives up on a source that cannot be played instead of retrying it every frame', async () => {
    const el = new FakeAudio();
    const audio = new FootageAudio(el);
    audio.follow(cue(0), true);
    await settle();
    el.fail();
    const plays = el.plays;
    expect(audio.follow(cue(500), true)).toEqual({ action: 'silent' });
    expect(el.plays).toBe(plays);
    // a different source is still tried
    expect(audio.follow(cue(500, { src: 'https://cut.example/other.mp4' }), true).action).not.toBe('silent');
  });
});
