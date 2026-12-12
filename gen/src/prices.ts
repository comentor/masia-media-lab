import type { CostEstimate, ProviderJob } from './types.ts';
import { roundUsd } from './hash.ts';

/**
 * Price rules for the models the film used, read off the providers' model pages in September-October 2026 (check the page
 * before you trust a number for a new run). Hosted video models bill per second of OUTPUT, not per second of GPU, so the
 * estimate is exact before the job starts - which is what a hard cap needs.
 */
export type PriceRule =
  | { kind: 'perOutputSecond'; usd: number; byMode?: Record<string, number>; minSec: number; maxSec: number }
  | { kind: 'flat'; usd: number }
  | { kind: 'gpuSecond'; usd: number; assumedSec: number };

export const PRICES: Record<string, PriceRule> = {
  'bytedance/seedance-1.5-pro': { kind: 'perOutputSecond', usd: 0.026, minSec: 2, maxSec: 12 }, // 720p, no audio
  'kwaivgi/kling-v3-video': { kind: 'perOutputSecond', usd: 0.168, byMode: { standard: 0.168, pro: 0.224 }, minSec: 3, maxSec: 15 },
  'kwaivgi/kling-v3-omni-video': { kind: 'perOutputSecond', usd: 0.224, byMode: { standard: 0.168, pro: 0.224 }, minSec: 3, maxSec: 15 },
  'wan-video/wan-2.7-i2v': { kind: 'perOutputSecond', usd: 0.1, minSec: 2, maxSec: 15 },
  'men1scus/birefnet': { kind: 'flat', usd: 0.01 }, // background matte, ~5 s of GPU, rounded up
  'google/nano-banana-pro': { kind: 'flat', usd: 0.15 }, // image edit, 2K
  'zsxkib/film-frame-interpolation-for-large-motion': { kind: 'gpuSecond', usd: 0.0014, assumedSec: 60 },
};

/** The seconds a hosted model will really bill: a whole number inside the model's range, rounded up. */
export function billedSeconds(model: string, requestedSec: number): number {
  const rule = PRICES[model];
  if (!rule || rule.kind !== 'perOutputSecond') return requestedSec;
  return Math.min(rule.maxSec, Math.max(rule.minSec, Math.ceil(requestedSec - 1e-6)));
}

export class UnknownPrice extends Error {
  constructor(model: string) {
    super(`no price for model "${model}": add it to PRICES or pass estimateUsd on the request - a capped run cannot start an unpriced job`);
    this.name = 'UnknownPrice';
  }
}

/** Seconds from a number, or from text such as `5` or `5s`; undefined when there is none; an error when there is one that is no length. */
function secondsOf(value: unknown, what: string): number | undefined {
  if (value === undefined || value === null) return undefined;
  const sec = typeof value === 'string' ? (/^\s*(\d+(?:\.\d+)?)\s*s?\s*$/i.exec(value)?.[1] ?? Number.NaN) : value;
  const n = Number(sec);
  if (typeof sec === 'boolean' || !Number.isFinite(n) || n <= 0) throw new Error(`${what} ${typeof value === 'string' ? JSON.stringify(value) : String(value)} is not a number of seconds, so the job cannot be priced`);
  return n;
}

export function estimateFromTable(job: Pick<ProviderJob, 'model' | 'params' | 'outputSeconds' | 'estimateUsd'>): CostEstimate {
  if (job.estimateUsd !== undefined) return { usd: roundUsd(job.estimateUsd), basis: 'quoted on the request' };
  if (job.model.startsWith('local/')) return { usd: 0, basis: 'local GPU: no cash cost' };
  const rule = PRICES[job.model];
  if (!rule) throw new UnknownPrice(job.model);
  if (rule.kind === 'flat') return { usd: rule.usd, basis: 'flat per call' };
  if (rule.kind === 'gpuSecond') return { usd: roundUsd(rule.usd * rule.assumedSec), basis: `${rule.assumedSec} GPU s x $${rule.usd}` };
  const mode = typeof job.params['mode'] === 'string' ? job.params['mode'] : undefined;
  const perSec = (mode !== undefined ? rule.byMode?.[mode] : undefined) ?? rule.usd;
  const requested = secondsOf(job.outputSeconds, 'the output seconds') ?? secondsOf(job.params['duration'], 'the duration') ?? rule.minSec;
  const sec = billedSeconds(job.model, requested);
  return { usd: roundUsd(perSec * sec), basis: `${sec} s x $${perSec}/s${mode ? ` (${mode})` : ''}` };
}
