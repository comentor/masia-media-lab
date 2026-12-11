import { packFakeClip, unpackFakeClip } from '../frames.ts';
import { decodePng, encodePng, type Rgba } from '../png.ts';
import { blendRgba, ridgeFrame, shiftRgba } from '../synthetic.ts';
import {
  ProviderError,
  type CostEstimate,
  type FetchedOutput,
  type JobHandle,
  type JobStatus,
  type Provider,
  type ProviderJob,
} from '../types.ts';

/** What the next `submit` does. After the script runs out every job succeeds. */
export type FakeStep = 'ok' | 'fail-retryable' | 'fail-fatal' | 'submit-error' | 'fetch-error-once' | 'fetch-error-always' | 'no-credit';

export interface FakeOptions {
  id?: string;
  /** Default price: `usdPerCall` + `usdPerSecond` x output seconds. */
  usdPerCall?: number;
  usdPerSecond?: number;
  /** Replace the price rule (the dry-run provider uses the real provider's table here). */
  estimate?: (job: ProviderJob) => CostEstimate;
  /** What the provider "bills" when a job succeeds. Default: the estimate. */
  billed?: (job: ProviderJob, estimate: CostEstimate) => number;
  script?: FakeStep[];
  /** Decide per job (wins over the script when it returns a step). */
  rule?: (job: ProviderJob, callNo: number) => FakeStep | undefined;
  /** `poll` answers "running" this many times before it answers "succeeded". Default 1. */
  pollsUntilDone?: number;
  /** Output size when a job has no input image. Default 320 x 180. */
  size?: { width: number; height: number };
}

/**
 * An in-memory provider with scripted failures. It is the test double for the runner AND the engine of the offline demo:
 * it renders real PNGs (synthetic ridge landscapes) and clips in the fake container, so everything downstream - cache,
 * log, shape score, evidence sheets - sees real bytes. Params it understands:
 *   `frames`  frames in a video (default 2 per output second, 2..24)
 *   `drift`   pixels the picture slides per frame - the stand-in for a model that repaints the landscape
 *   `slide`   total pixels the start image travels over the clip (default: cross-fade start into end instead)
 *   `factor`  frames-in-between multiplier for `interpolate`
 */
export class FakeProvider implements Provider {
  readonly id: string;
  readonly submitted: ProviderJob[] = [];
  polls = 0;
  fetches = 0;
  cancels = 0;
  private readonly opts: FakeOptions;
  private readonly script: FakeStep[];
  private readonly pollCount = new Map<string, number>();
  private readonly fetchCount = new Map<string, number>();

  constructor(opts: FakeOptions = {}) {
    this.opts = opts;
    this.id = opts.id ?? 'fake';
    this.script = [...(opts.script ?? [])];
  }

  /** Queue more scripted outcomes (a test fixes the provider "overnight" by pushing nothing and clearing the script). */
  setScript(steps: FakeStep[]): void {
    this.script.length = 0;
    this.script.push(...steps);
  }

  estimate(job: ProviderJob): CostEstimate {
    if (this.opts.estimate) return this.opts.estimate(job);
    const usd = (this.opts.usdPerCall ?? 0.01) + (this.opts.usdPerSecond ?? 0.1) * (job.outputSeconds ?? 0);
    return { usd: Math.round(usd * 1e6) / 1e6, basis: 'fake price rule' };
  }

  async submit(job: ProviderJob): Promise<JobHandle> {
    this.submitted.push(job);
    const step = this.opts.rule?.(job, this.submitted.length) ?? this.script.shift() ?? 'ok';
    if (step === 'submit-error') throw new ProviderError('fake: submit refused', { retryable: true, status: 503 });
    if (step === 'no-credit') throw new ProviderError('fake: insufficient credit', { retryable: false, status: 402, code: 'NO_CREDIT' });
    return { id: `fake-${this.submitted.length}`, step, job: this.submitted.length - 1 };
  }

  async poll(handle: JobHandle): Promise<JobStatus> {
    this.polls++;
    const n = (this.pollCount.get(handle.id) ?? 0) + 1;
    this.pollCount.set(handle.id, n);
    if (n <= (this.opts.pollsUntilDone ?? 1)) return { state: 'running', progress: 0.5 };
    if (handle['step'] === 'fail-retryable') return { state: 'failed', error: 'fake: transient failure', retryable: true };
    if (handle['step'] === 'fail-fatal') return { state: 'failed', error: 'fake: the model rejected the input', retryable: false };
    const job = this.submitted[handle['job'] as number] as ProviderJob;
    const estimate = this.estimate(job);
    return { state: 'succeeded', costUsd: this.opts.billed ? this.opts.billed(job, estimate) : estimate.usd, computeSec: 1, outputs: [{ name: 'out' }] };
  }

  async fetch(handle: JobHandle): Promise<FetchedOutput[]> {
    this.fetches++;
    const n = (this.fetchCount.get(handle.id) ?? 0) + 1;
    this.fetchCount.set(handle.id, n);
    if (handle['step'] === 'fetch-error-always' || (handle['step'] === 'fetch-error-once' && n === 1)) {
      throw new ProviderError('fake: download failed', { retryable: true, status: 502 });
    }
    return this.render(this.submitted[handle['job'] as number] as ProviderJob);
  }

  async cancel(): Promise<void> {
    this.cancels++;
  }

  private render(job: ProviderJob): FetchedOutput[] {
    const first = (...keys: string[]): Rgba | null => {
      for (const k of keys) {
        const f = job.files[k];
        if (f) return decodePng(f.data);
      }
      return null;
    };
    const size = this.opts.size ?? { width: 320, height: 180 };
    const seed = job.seed ?? 1;
    const num = (k: string, d: number) => (typeof job.params[k] === 'number' ? (job.params[k] as number) : d);

    if (job.kind === 'image') {
      const src = first('image', 'start_image');
      const out = src ? shiftRgba(src, num('drift', 0)) : ridgeFrame({ ...size, seed });
      return [{ name: 'image.png', data: encodePng(out), mime: 'image/png' }];
    }
    if (job.kind === 'matte') {
      const src = first('image');
      if (!src) throw new ProviderError('fake: matte needs an image', { retryable: false });
      const out = new Uint8Array(src.data.length);
      for (let i = 0; i < src.data.length; i += 4) {
        const luma = 0.299 * (src.data[i] as number) + 0.587 * (src.data[i + 1] as number) + 0.114 * (src.data[i + 2] as number);
        out[i] = out[i + 1] = out[i + 2] = 255;
        out[i + 3] = luma < 140 ? 255 : 0; // everything darker than the sky is "object"
      }
      return [{ name: 'matte.png', data: encodePng({ width: src.width, height: src.height, data: out }), mime: 'image/png' }];
    }
    if (job.kind === 'interpolate') {
      const clip = job.files['video'];
      if (!clip) throw new ProviderError('fake: interpolate needs a video', { retryable: false });
      const frames = unpackFakeClip(clip.data);
      const factor = Math.max(1, Math.round(num('factor', 2)));
      const out: Rgba[] = [];
      for (let i = 0; i < frames.length; i++) {
        const a = frames[i] as Rgba;
        const b = frames[Math.min(frames.length - 1, i + 1)] as Rgba;
        for (let k = 0; k < factor; k++) out.push(i === frames.length - 1 ? a : blendRgba(a, b, k / factor));
      }
      return [{ name: 'clip.mmlfake', data: packFakeClip(out), mime: 'application/x-mml-fake-clip' }];
    }
    // video
    const start = first('start_image', 'image') ?? ridgeFrame({ ...size, seed });
    const end = first('end_image');
    const count = Math.max(2, Math.min(24, Math.round(num('frames', (job.outputSeconds ?? 2) * 2))));
    const drift = num('drift', 0);
    const slide = typeof job.params['slide'] === 'number' ? (job.params['slide'] as number) : null;
    const frames: Rgba[] = [];
    for (let i = 0; i < count; i++) {
      const t = i / (count - 1);
      if (slide !== null) { frames.push(shiftRgba(start, slide * t + drift * i)); continue; }
      const moved = shiftRgba(start, drift * i);
      frames.push(end && end.width === start.width && end.height === start.height ? blendRgba(moved, end, t) : moved);
    }
    return [{ name: 'clip.mmlfake', data: packFakeClip(frames), mime: 'application/x-mml-fake-clip' }];
  }
}

/**
 * The dry run: the real provider's price (so the cost report and the cap behave exactly as in a live run) with fake
 * output. Its id is `<real>:dry`, so a dry-run blob can never be mistaken for a paid one in a shared cache.
 */
export function dryRunProvider(real: Provider, opts: Omit<FakeOptions, 'id' | 'estimate'> = {}): FakeProvider {
  return new FakeProvider({ pollsUntilDone: 0, ...opts, id: `${real.id}:dry`, estimate: (job) => real.estimate(job) });
}
