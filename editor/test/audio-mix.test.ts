import { describe, expect, it, vi } from 'vitest';
import { AUDIO_TIMELINE_FORMAT, dbToGain, type AudioClip, type AudioTimeline } from '@masia-media-lab/spec';
import { AudioMix, clipStateAt, CUE_S, DRIFT_S, PRELOAD_MS, type MixAudioLike } from '../app/audio-mix';

class FakeAudio implements MixAudioLike {
  src = '';
  /** Every set of `currentTime` is a seek, even to where the element is. */
  seeks = 0;
  private at = 0;
  get currentTime(): number {
    return this.at;
  }
  set currentTime(s: number) {
    this.seeks++;
    this.at = s;
  }
  playbackRate = 1;
  volume = 1;
  muted = false;
  paused = true;
  preload = '';
  plays = 0;
  next: 'start' | 'refuse' | 'hang' = 'start';
  private listeners = new Map<string, () => void>();

  play(): Promise<void> {
    this.plays++;
    if (this.next === 'refuse') return Promise.reject(Object.assign(new Error('no user gesture'), { name: 'NotAllowedError' }));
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

const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

function clip(id: string, extra: Partial<AudioClip>): AudioClip {
  return { id, track: 'sfx', src: `${id}.wav`, startMs: 0, endMs: 1000, offsetMs: 0, rate: 1, gainDb: 0, ...extra };
}

/** A take at 1..3 s, a bed that ducks 12 dB from 1 s to 3 s, a muted video, and a retimed one at 5..7 s. */
function timeline(): AudioTimeline {
  const low = dbToGain(-12);
  const tracks: AudioTimeline['tracks'] = [
    { kind: 'voice', clips: [clip('voice:s01:s01.1:en:t1', { track: 'voice', src: 'vo.wav', startMs: 1000, endMs: 3000, gainDb: -3 })] },
    { kind: 'sfx', clips: [] },
    {
      kind: 'footage',
      clips: [
        clip('footage:s01:clip', { track: 'footage', src: 'clip.mp4', startMs: 0, endMs: 4000, muted: true }),
        clip('footage:s02:fast', { track: 'footage', src: 'fast.mp4', startMs: 5000, endMs: 7000, offsetMs: 2000, rate: 2, gainDb: 6 }),
      ],
    },
    {
      kind: 'bed',
      clips: [clip('bed', { track: 'bed', src: 'bed.wav', startMs: 0, endMs: 8000, gainDb: -10, envelope: [{ tMs: 800, gain: 1 }, { tMs: 1000, gain: low }, { tMs: 3000, gain: low }, { tMs: 3500, gain: 1 }] })],
    },
  ];
  return { format: AUDIO_TIMELINE_FORMAT, lang: 'en', durationMs: 8000, tracks, duckWindows: [{ startMs: 1000, endMs: 3000 }] };
}

function mix(onBlocked?: (b: boolean) => void): { m: AudioMix; els: FakeAudio[] } {
  const els: FakeAudio[] = [];
  const m = new AudioMix(() => {
    const el = new FakeAudio();
    els.push(el);
    return el;
  }, (src) => `/media/${src}`, onBlocked);
  m.setTimeline(timeline());
  return { m, els };
}

describe('a clip at a film time', () => {
  it('is where its source should be, at its gain times its envelope, and silent outside it or muted', () => {
    const tl = timeline();
    const [voice, bed, fast, muted] = [tl.tracks[0]!.clips[0]!, tl.tracks[3]!.clips[0]!, tl.tracks[2]!.clips[1]!, tl.tracks[2]!.clips[0]!];
    expect(clipStateAt(voice, 1500)).toEqual({ sourceS: 0.5, rate: 1, volume: dbToGain(-3) });
    expect(clipStateAt(bed, 2000)!.volume).toBeCloseTo(dbToGain(-22), 9);
    expect(clipStateAt(bed, 500)!.volume).toBeCloseTo(dbToGain(-10), 9);
    // a retimed video: 0.5 s into the clip at x2 is 1 s into the source after its 2 s offset; +6 dB plays at full scale
    expect(clipStateAt(fast, 5500)).toEqual({ sourceS: 3, rate: 2, volume: 1 });
    expect(clipStateAt(voice, 3000)).toBeNull();
    expect(clipStateAt(muted, 1000)).toBeNull();
  });
});

describe('the preview mix follows the clock', () => {
  it('starts every clip that sounds, each at its source time and volume, and never makes an element for a muted clip', async () => {
    const { m } = mix();
    const r = m.follow(1500, true);
    expect(r.started.sort()).toEqual(['bed', 'voice:s01:s01.1:en:t1']);
    await settle();
    const els = m.elements() as ReadonlyMap<string, FakeAudio>;
    expect([...els.keys()].sort()).toEqual(['bed', 'voice:s01:s01.1:en:t1']);
    const voice = els.get('voice:s01:s01.1:en:t1')!;
    expect(voice.src).toBe('/media/vo.wav');
    expect(voice.currentTime).toBe(0.5);
    expect(voice.volume).toBeCloseTo(dbToGain(-3), 9);
    expect(voice.paused).toBe(false);
    expect(els.get('bed')!.volume).toBeCloseTo(dbToGain(-22), 9);
  });

  it('leaves an element alone within the drift, moves it past it, and follows the duck back up', async () => {
    const { m } = mix();
    m.follow(1500, true);
    await settle();
    const voice = m.elements().get('voice:s01:s01.1:en:t1') as FakeAudio;
    voice.currentTime = 0.5 + DRIFT_S / 2;
    expect(m.follow(1500, true).seeked).toEqual([]);
    voice.currentTime = 0.5 + DRIFT_S * 2;
    expect(m.follow(1500, true).seeked).toEqual(['voice:s01:s01.1:en:t1']);
    expect(voice.currentTime).toBeCloseTo(0.55, 9);
    m.follow(3200, true);
    expect(voice.paused).toBe(true);
    expect(m.elements().get('bed')!.volume).toBeCloseTo(dbToGain(-10) * (dbToGain(-12) + (1 - dbToGain(-12)) * 0.4), 9);
  });

  it('plays a retimed video at its rate, and pauses everything when the transport stops', async () => {
    const { m } = mix();
    expect(m.follow(5500, true).sounding.sort()).toEqual(['bed', 'footage:s02:fast']);
    await settle();
    const fast = m.elements().get('footage:s02:fast') as FakeAudio;
    expect([fast.currentTime, fast.playbackRate, fast.volume]).toEqual([3, 2, 1]);
    m.follow(5600, false);
    expect([...m.elements().values()].every((e) => e.paused)).toBe(true);
  });

  it('loads a clip that is about to sound before it does, without playing it', () => {
    const { m } = mix();
    m.follow(1000 - PRELOAD_MS / 2, true);
    const voice = m.elements().get('voice:s01:s01.1:en:t1') as FakeAudio;
    expect(voice.src).toBe('/media/vo.wav');
    expect(voice.plays).toBe(0);
    expect(m.elements().has('footage:s02:fast')).toBe(false);
  });

  it('while stopped, loads the clips that sound at the playhead and waits there; Play then starts them without a seek', async () => {
    const { m } = mix();
    expect(m.follow(1500, false).sounding).toEqual([]);
    const els = m.elements() as ReadonlyMap<string, FakeAudio>;
    expect([...els.keys()].sort()).toEqual(['bed', 'voice:s01:s01.1:en:t1']);
    const voice = els.get('voice:s01:s01.1:en:t1')!;
    expect([voice.src, voice.currentTime, voice.plays, voice.paused]).toEqual(['/media/vo.wav', 0.5, 0, true]);
    expect(voice.volume).toBeCloseTo(dbToGain(-3), 9);
    // a step of the playhead under a frame leaves it; a seek moves it while stopped
    m.follow(1500 + (CUE_S * 1000) / 2, false);
    expect(voice.currentTime).toBe(0.5);
    m.follow(2000, false);
    expect(voice.currentTime).toBe(1);
    const seeks = [...els.values()].map((e) => e.seeks);
    expect(m.follow(2000, true).started.sort()).toEqual(['bed', 'voice:s01:s01.1:en:t1']);
    expect([...els.values()].map((e) => e.seeks)).toEqual(seeks);
    expect([...els.values()].map((e) => e.plays)).toEqual([1, 1]);
    await settle();
    expect([...els.values()].every((e) => !e.paused)).toBe(true);
    // a clip about to sound is loaded while stopped too, and nothing while muted
    const quiet = mix().m;
    quiet.setMuted(true);
    quiet.follow(1500, false);
    expect(quiet.elements().size).toBe(0);
    const before = mix().m;
    before.follow(1000 - PRELOAD_MS / 2, false);
    expect((before.elements().get('voice:s01:s01.1:en:t1') as FakeAudio).plays).toBe(0);
  });

  it('waits for a click when the browser refuses to start, then starts', async () => {
    const onBlocked = vi.fn();
    const { m, els } = mix(onBlocked);
    m.follow(1500, false);
    m.follow(1000 - 1, true); // makes the elements (preload), plays the bed
    for (const el of els) el.next = 'refuse';
    m.follow(1500, true);
    await settle();
    expect(m.blocked).toBe(true);
    expect(onBlocked).toHaveBeenCalledWith(true);
    const plays = els.map((e) => e.plays);
    m.follow(1520, true);
    expect(els.map((e) => e.plays)).toEqual(plays);
    for (const el of els) el.next = 'start';
    m.unlock();
    m.follow(1540, true);
    await settle();
    expect(m.blocked).toBe(false);
    expect(els.every((e) => !e.paused)).toBe(true);
  });

  it('gives up on a file that cannot be played, and drops the clips a new timeline no longer has', async () => {
    const { m } = mix();
    m.follow(1500, true);
    await settle();
    const voice = m.elements().get('voice:s01:s01.1:en:t1') as FakeAudio;
    voice.fail();
    voice.pause();
    expect(m.follow(1600, true).sounding).toEqual(['bed']);
    const bed = m.elements().get('bed') as FakeAudio;
    const tl = timeline();
    tl.tracks[3]!.clips = [];
    m.setTimeline(tl);
    expect(bed.paused).toBe(true);
    expect(m.elements().has('bed')).toBe(false);
  });

  it('is silent while muted', async () => {
    const { m } = mix();
    m.follow(1500, true);
    await settle();
    m.setMuted(true);
    expect([...m.elements().values()].every((e) => e.paused && e.muted)).toBe(true);
    expect(m.follow(1600, true).sounding).toEqual([]);
  });
});
