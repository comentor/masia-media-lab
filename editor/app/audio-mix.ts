/**
 * The preview's whole sound: every clip of `audioTimeline(spec, lang)` (the picked voice takes, the scenes' effects, the video
 * layers' own sound, the bed with its fades and duck), each played by its own HTML audio element that follows the page's clock.
 *
 * The film's picture is a pure function of film time (the player draws frame t, never reads a clock); the sound cannot be: an
 * element plays at its own pace. So the clock is the master. Each `follow(tMs, playing)` puts every clip that sounds at `tMs`
 * where its source should be, moves an element only when it has drifted more than {@link DRIFT_S} (a seek over the network is
 * audible; a few frames of drift are not), sets its volume from the clip's gain and envelope (so the bed ducks and fades as the
 * export mixes it), and pauses the elements of the clips that are silent then. Pause, a seek of the playhead and the pause
 * between scenes silence what is not sounding. While the transport is stopped, the elements of the clips that sound at the
 * playhead (and of those about to) are loaded and wait at their source time, so a start needs no seek and no download.
 * Pure of the page: the elements come from `make`, the URLs from `url`.
 *
 * A monitor, not the master: an element cannot play louder than its file, so a clip above 0 dB plays at full scale here
 * (the export applies the gain), and elements start a few ms apart. The export never reads any of this.
 *
 * Wiring (App.tsx): one `new AudioMix(() => new Audio(), mediaUrl, setBlocked)` for the page, `setTimeline(...)` when the spec,
 * the language or the monitor (track mute, solo, level) changes, `follow(tMs, playing)` on every tick of the page's clock (with
 * the clock's time at that instant, wall time since the press, not the time of the frame just drawn, which a slow page draws late),
 * `setMuted` from the sound button, and `unlock()` on the click that lifts a blocked start. Play calls `follow(tMs, true)` inside
 * the click or key press itself: a browser starts sound only from a person's gesture, and an element started there plays at once.
 */
import { dbToGain, gainAt, timelineClips, type AudioClip, type AudioTimeline } from '@masia-media-lab/spec';

/** How far an element may wander from the clock before it is moved, seconds. */
export const DRIFT_S = 0.25;
/** A clip that starts within this much of the clock gets its element (and its file loading) before it sounds, ms. */
export const PRELOAD_MS = 2000;
/** How close an element waiting to start must sit to its source time, seconds: about a frame. */
export const CUE_S = 0.02;
/** The element is moved this far ahead of the clock when it has to seek while playing, to cover the seek's own latency. */
const LEAD_S = 0.05;

/** The part of an HTML audio element the mix uses (a test passes a fake). */
export interface MixAudioLike {
  src: string;
  currentTime: number;
  playbackRate: number;
  muted: boolean;
  volume: number;
  readonly paused: boolean;
  preload: string;
  play(): Promise<void>;
  pause(): void;
  addEventListener?(type: string, listener: () => void): void;
}

/** Where a clip's element should be at film time `tMs`, or null when the clip is silent then. Pure. */
export function clipStateAt(clip: AudioClip, tMs: number): { sourceS: number; rate: number; volume: number } | null {
  if (clip.muted || tMs < clip.startMs || tMs >= clip.endMs) return null;
  const gain = dbToGain(clip.gainDb) * gainAt(clip.envelope, tMs);
  return { sourceS: (clip.offsetMs + (tMs - clip.startMs) * clip.rate) / 1000, rate: clip.rate, volume: Math.min(1, Math.max(0, gain)) };
}

export interface MixFollowResult {
  /** The clips playing (or asked to play) after this call. */
  sounding: string[];
  /** Of those, the ones started by this call ... */
  started: string[];
  /** ... and the ones moved because they had drifted. */
  seeked: string[];
}

interface Voice {
  readonly el: MixAudioLike;
  url: string;
  starting: boolean;
}

export class AudioMix {
  private clips: AudioClip[] = [];
  private readonly pool = new Map<string, Voice>();
  private readonly broken = new Set<string>();
  /** The browser refused to start sound without a click. */
  blocked = false;
  muted = false;
  private waitingForClick = false;

  constructor(
    private readonly make: () => MixAudioLike = () => new Audio(),
    private readonly url: (src: string) => string = (src) => src,
    private readonly onBlocked: (blocked: boolean) => void = () => undefined,
  ) {}

  /** The clips to play; null silences everything. A clip that is gone has its element paused and dropped. */
  setTimeline(tl: AudioTimeline | null): void {
    this.clips = tl ? timelineClips(tl).filter((c) => !c.muted) : [];
    const ids = new Set(this.clips.map((c) => c.id));
    for (const [id, v] of this.pool) {
      if (ids.has(id)) continue;
      if (!v.el.paused) v.el.pause();
      this.pool.delete(id);
    }
  }

  /** Elements made so far, by clip id (for a test or a debug view). */
  elements(): ReadonlyMap<string, MixAudioLike> {
    return new Map([...this.pool].map(([id, v]) => [id, v.el]));
  }

  follow(tMs: number, playing: boolean): MixFollowResult {
    const result: MixFollowResult = { sounding: [], started: [], seeked: [] };
    for (const clip of this.clips) {
      const url = this.url(clip.src);
      const here = !this.muted && !this.broken.has(url) ? clipStateAt(clip, tMs) : null;
      const state = playing ? here : null;
      if (!state) {
        const v = this.pool.get(clip.id);
        if (v && !v.el.paused) v.el.pause();
        if (here) {
          // paused on a clip that sounds here: its element waits at the playhead, loaded, so Play starts it with the first frame
          const w = this.voice(clip.id, url);
          w.el.volume = here.volume;
          if (!w.starting && Math.abs(w.el.currentTime - here.sourceS) > CUE_S) w.el.currentTime = here.sourceS;
          continue;
        }
        // load what is about to sound, so its first words are not late
        if (!this.muted && !v && clip.startMs > tMs && clip.startMs - tMs <= PRELOAD_MS && !this.broken.has(url)) this.voice(clip.id, url);
        continue;
      }
      const v = this.voice(clip.id, url);
      v.el.volume = state.volume;
      // a start is in flight, or the browser wants a click first: moving the element now would only restart it
      if (v.el.paused && (v.starting || this.waitingForClick)) continue;
      const rate = Math.min(4, Math.max(0.25, state.rate));
      if (v.el.playbackRate !== rate) v.el.playbackRate = rate;
      const drift = Math.abs(v.el.currentTime - state.sourceS);
      if (v.el.paused) {
        // an element already waiting at the playhead is not moved: a seek, even to where it is, would delay its start
        if (drift > CUE_S) v.el.currentTime = state.sourceS;
        result.started.push(clip.id);
        this.start(v);
      } else if (drift > DRIFT_S) {
        v.el.currentTime = state.sourceS + LEAD_S;
        result.seeked.push(clip.id);
      }
      result.sounding.push(clip.id);
    }
    return result;
  }

  /** A click happened: the browser will now allow sound, so the next `follow` may start it. */
  unlock(): void {
    this.waitingForClick = false;
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    for (const v of this.pool.values()) {
      v.el.muted = muted;
      if (muted && !v.el.paused) v.el.pause();
    }
  }

  stop(): void {
    for (const v of this.pool.values()) if (!v.el.paused) v.el.pause();
  }

  private voice(id: string, url: string): Voice {
    let v = this.pool.get(id);
    if (!v) {
      const el = this.make();
      el.preload = 'auto';
      el.muted = this.muted;
      const made: Voice = { el, url: '', starting: false };
      el.addEventListener?.('error', () => {
        if (made.url !== '') this.broken.add(made.url);
      });
      this.pool.set(id, made);
      v = made;
    }
    if (v.url !== url) {
      v.url = url;
      v.el.src = url;
    }
    return v;
  }

  private start(v: Voice): void {
    v.starting = true;
    const url = v.url;
    v.el.play().then(
      () => {
        v.starting = false;
        this.setBlocked(false);
      },
      (err: unknown) => {
        v.starting = false;
        // NotAllowedError: no click yet, wait for one. AbortError: paused again before it started. Anything else: unplayable.
        const name = (err as { name?: string })?.name;
        if (name === 'NotAllowedError') {
          this.waitingForClick = true;
          this.setBlocked(true);
        } else if (name !== 'AbortError') this.broken.add(url);
      },
    );
  }

  private setBlocked(blocked: boolean): void {
    if (this.blocked === blocked) return;
    this.blocked = blocked;
    this.onBlocked(blocked);
  }
}
