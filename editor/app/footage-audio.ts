/**
 * The preview's sound: the footage's own audio track, played by an HTML audio element that follows the page's clock.
 *
 * The film's picture is a pure function of film time (the player draws frame t, never reads a clock); the sound cannot be:
 * an element plays at its own pace. So the clock stays the master. Each time the page's time or the film changes, `follow`
 * asks `audioAt` where in the source file the sound should be, and moves the element only when it has drifted
 * more than {@link DRIFT_S} (a seek over the network is audible; a few frames of drift are not). Pause, a seek of the
 * playhead, a pause between scenes and a scene without footage all silence the element. The export never reads any of this.
 */
import type { AudioCue } from '../src/footage';

/** How far the element may wander from the clock before it is moved, seconds. */
export const DRIFT_S = 0.25;
/** The element is moved this far ahead of where the clock is when it has to seek, to cover the seek's own latency. */
const LEAD_S = 0.05;

export interface AudioLike {
  src: string;
  currentTime: number;
  playbackRate: number;
  muted: boolean;
  readonly paused: boolean;
  preload: string;
  play(): Promise<void>;
  pause(): void;
  load?(): void;
  addEventListener?(type: string, listener: () => void): void;
}

export interface FollowResult {
  action: 'silent' | 'started' | 'seeked' | 'steady';
}

export class FootageAudio {
  private loaded = '';
  private broken = new Set<string>();
  /** The browser refused to start sound without a click. */
  blocked = false;
  muted = false;
  private starting = false;
  private waitingForClick = false;

  constructor(
    private readonly el: AudioLike = new Audio(),
    private readonly onBlocked: (blocked: boolean) => void = () => undefined,
  ) {
    this.el.preload = 'auto';
    this.el.addEventListener?.('error', () => {
      if (this.loaded !== '') this.broken.add(this.loaded);
    });
  }

  /** Put the sound where `cue` says it belongs, or silence it. `playing` is the page's transport. */
  follow(cue: AudioCue | null, playing: boolean): FollowResult {
    if (!playing || !cue || this.muted || this.broken.has(cue.src)) {
      if (!this.el.paused) this.el.pause();
      return { action: 'silent' };
    }
    if (this.loaded !== cue.src) {
      this.loaded = cue.src;
      this.el.src = cue.src;
    }
    // a start is in flight, or the browser wants a click first: moving the element now would only restart it
    if (this.el.paused && (this.starting || this.waitingForClick)) return { action: 'silent' };
    const rate = Math.min(4, Math.max(0.25, cue.rate));
    if (this.el.playbackRate !== rate) this.el.playbackRate = rate;
    const want = cue.sourceMs / 1000;
    const drift = Math.abs(this.el.currentTime - want);
    let action: FollowResult['action'] = 'steady';
    if (this.el.paused || drift > DRIFT_S) {
      this.el.currentTime = want + (this.el.paused ? 0 : LEAD_S);
      action = this.el.paused ? 'started' : 'seeked';
    }
    if (this.el.paused) {
      this.starting = true;
      this.el.play().then(
        () => {
          this.starting = false;
          this.setBlocked(false);
        },
        (err: unknown) => {
          this.starting = false;
          // NotAllowedError: no click yet, wait for one. AbortError: paused again before it started. Anything else: unplayable.
          const name = (err as { name?: string })?.name;
          if (name === 'NotAllowedError') {
            this.waitingForClick = true;
            this.setBlocked(true);
          } else if (name !== 'AbortError') this.broken.add(cue.src);
        },
      );
    }
    return { action };
  }

  /** A click happened: the browser will now allow sound, so the next `follow` may start it. */
  unlock(): void {
    this.waitingForClick = false;
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    this.el.muted = muted;
    if (muted && !this.el.paused) this.el.pause();
  }

  stop(): void {
    if (!this.el.paused) this.el.pause();
  }

  private setBlocked(blocked: boolean): void {
    if (this.blocked === blocked) return;
    this.blocked = blocked;
    this.onBlocked(blocked);
  }
}
