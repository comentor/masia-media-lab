/**
 * Sound effects made by code, so a film can carry them without a library or a licence: the same kind, length and seed give the
 * same samples (and so the same WAV bytes) every time.
 *
 *   whoosh   noise through a band-pass filter that sweeps up and back down, swelling and fading: a pass, a cut, a fly-by
 *   chime    a struck bell: four inharmonic partials, each fading at its own rate
 *   tick     a short click with a little body: a step, a counter, a marker
 */
import { seededRandom } from './random.ts';
import type { Pcm } from './wav.ts';

export const SFX_KINDS = ['whoosh', 'chime', 'tick'] as const;
export type SfxKind = (typeof SFX_KINDS)[number];

export interface SfxOptions {
  readonly durMs?: number;
  readonly seed?: number;
  /** Peak level, 0..1 (default 0.7). */
  readonly peak?: number;
  /** Pitch of the chime's lowest partial, Hz (default 880). */
  readonly pitchHz?: number;
  readonly rate?: number;
}

export const SFX_DEFAULT_MS: Record<SfxKind, number> = { whoosh: 1_200, chime: 1_800, tick: 120 };

export function makeSfx(kind: SfxKind, opts: SfxOptions = {}): Pcm {
  const rate = opts.rate ?? 24_000;
  const durMs = opts.durMs ?? SFX_DEFAULT_MS[kind];
  if (!(durMs > 0)) throw new Error(`an effect lasts more than 0 ms, got ${durMs}`);
  const n = Math.round((durMs * rate) / 1000);
  const samples = kind === 'whoosh' ? whoosh(n, rate, opts.seed ?? 1) : kind === 'chime' ? chime(n, rate, opts.pitchHz ?? 880) : tick(n, rate, opts.seed ?? 1);
  return { rate, samples: normalize(samples, opts.peak ?? 0.7) };
}

function whoosh(n: number, rate: number, seed: number): Float32Array {
  const rand = seededRandom(`whoosh:${seed}`);
  const out = new Float32Array(n);
  // a band-pass biquad (RBJ cookbook, constant 0 dB peak gain), its centre swept on a raised sine from 250 Hz to 2.5 kHz and back
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  const q = 2.2;
  for (let i = 0; i < n; i += 1) {
    const p = i / n;
    const fc = 250 * 10 ** (Math.sin(Math.PI * p) ** 1.5);
    const w = (2 * Math.PI * fc) / rate;
    const alpha = Math.sin(w) / (2 * q);
    const a0 = 1 + alpha;
    const b0 = alpha / a0;
    const b2 = -alpha / a0;
    const a1 = (-2 * Math.cos(w)) / a0;
    const a2 = (1 - alpha) / a0;
    const x = rand() * 2 - 1;
    const y = b0 * x + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1;
    x1 = x;
    y2 = y1;
    y1 = y;
    // swell to 40% of the length, fade out after it
    const env = p < 0.4 ? Math.sin((Math.PI / 2) * (p / 0.4)) ** 2 : Math.cos((Math.PI / 2) * ((p - 0.4) / 0.6)) ** 2;
    out[i] = y * env;
  }
  return out;
}

function chime(n: number, rate: number, f0: number): Float32Array {
  const partials = [
    { ratio: 1, amp: 1, decayS: 0.9 },
    { ratio: 2.756, amp: 0.55, decayS: 0.5 },
    { ratio: 5.404, amp: 0.3, decayS: 0.28 },
    { ratio: 8.933, amp: 0.15, decayS: 0.16 },
  ];
  const out = new Float32Array(n);
  const attack = Math.round(0.004 * rate);
  for (let i = 0; i < n; i += 1) {
    const t = i / rate;
    let s = 0;
    for (const p of partials) s += p.amp * Math.exp(-t / p.decayS) * Math.sin(2 * Math.PI * f0 * p.ratio * t);
    // a 4 ms strike, and the last 10% faded to silence so the file ends at zero
    const tail = Math.min(1, (n - i) / (0.1 * n));
    out[i] = s * Math.min(1, i / attack) * tail;
  }
  return out;
}

function tick(n: number, rate: number, seed: number): Float32Array {
  const rand = seededRandom(`tick:${seed}`);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i += 1) {
    const t = i / rate;
    out[i] = Math.exp(-t / 0.012) * (0.6 * Math.sin(2 * Math.PI * 1_800 * t) + 0.4 * (rand() * 2 - 1));
  }
  return out;
}

function normalize(samples: Float32Array, peak: number): Float32Array {
  let max = 0;
  for (const s of samples) max = Math.max(max, Math.abs(s));
  if (max === 0) return samples;
  const k = peak / max;
  for (let i = 0; i < samples.length; i += 1) samples[i] = samples[i]! * k;
  return samples;
}
