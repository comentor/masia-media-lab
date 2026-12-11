import { frameAtMs, frameIndexAt } from './frame-grid.ts';

/**
 * The film's virtual clock: time moves exactly as far as the caller moves it. It holds a frame index, never reads
 * wall time, and maps the frame to the engine's whole-millisecond instant (`frameAtMs`). The export steps it once per
 * captured frame; tests step it by hand.
 */
export class VirtualClock {
  readonly fps: number;
  #frame = 0;

  constructor(opts: { fps: number; startFrame?: number }) {
    if (!(opts.fps > 0)) throw new Error(`VirtualClock: fps must be > 0 (got ${opts.fps})`);
    this.fps = opts.fps;
    this.#frame = opts.startFrame ?? 0;
  }

  get frame(): number {
    return this.#frame;
  }

  /** The current instant, whole milliseconds on the film clock. */
  get nowMs(): number {
    return frameAtMs(this.#frame, this.fps);
  }

  /** Move forward `n` frames (default one); returns the new instant. */
  step(n = 1): number {
    this.#frame += n;
    return this.nowMs;
  }

  seekFrame(frame: number): number {
    this.#frame = frame;
    return this.nowMs;
  }

  /** Seek to the frame that contains `ms`. */
  seekMs(ms: number): number {
    this.#frame = frameIndexAt(ms, this.fps);
    return this.nowMs;
  }
}

/**
 * Real-time playback for the dev page, the ONE place a wall clock may enter: the caller hands in a timestamp (the
 * `requestAnimationFrame` argument) and the clock turns it into film time. No hidden reads; with the same inputs it
 * returns the same film time, so playback is testable without a browser.
 */
export class PlaybackClock {
  #filmMs = 0;
  #lastWall: number | null = null;
  playing = false;
  /** Playback speed multiplier (1 = real time). */
  speed = 1;

  constructor(readonly totalMs: number) {}

  get filmMs(): number {
    return this.#filmMs;
  }

  play(): void {
    this.playing = true;
    this.#lastWall = null;
    if (this.#filmMs >= this.totalMs) this.#filmMs = 0;
  }

  pause(): void {
    this.playing = false;
    this.#lastWall = null;
  }

  seek(filmMs: number): void {
    this.#filmMs = Math.min(this.totalMs, Math.max(0, filmMs));
    this.#lastWall = null;
  }

  /** Advance by the wall time since the previous call. Returns the film time to render. */
  update(wallMs: number): number {
    if (this.playing) {
      if (this.#lastWall !== null) this.#filmMs += (wallMs - this.#lastWall) * this.speed;
      this.#lastWall = wallMs;
      if (this.#filmMs >= this.totalMs) {
        this.#filmMs = this.totalMs;
        this.pause();
      }
    }
    return this.#filmMs;
  }
}
