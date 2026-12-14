/**
 * LTX-Video 13B 0.9.7 on Replicate (https://replicate.com), with the pack's motion as control and without it. The key is
 * `REPLICATE_API_TOKEN`, from the environment or the keys file (adapter.ts).
 *
 *   control on    `lucataco/ltx-video-iclora`: LTX-Video 13B 0.9.7 with Lightricks' IC-LoRA for depth, canny or pose. It takes a
 *                 reference video and makes the control from it itself (its own depth estimator or edge detector): it is given the
 *                 pack's beauty frames, so the camera move, the layout and the outlines are the pack's. It takes no first frame.
 *   control off   `lightricks/ltx-video-0.9.7-distilled`: the same 13B 0.9.7 distilled weights from text alone (it would take a first
 *                 frame, but the model with control takes none, so neither side gets one and the one difference is the control).
 *
 * Both are run by version (a version is a fixed build: the same request is the same model next month), on Replicate's H100s, billed by
 * the second of processing (`metrics.predict_time`) at the H100 price of Replicate's price list: that product is the record's cost.
 * The answer is an mp4 at the model's own size and 24 fps, fitted to the pack (`hosted.ts`). The two deployments differ in more than
 * the control: the IC-LoRA one samples 7 steps at guidance 1, the distilled one its own two-stage schedule at guidance 3, each at its
 * defaults. Whether the size matches is said on the record (`fitClip`).
 *
 * `frames: pack` asks for as many frames as the pack covers (`ltxFramesOf`) instead of 121: what a step of a steered clip (steer.ts) runs
 * with, 25 frames for a step of 16 new frames at 16 fps. Neither model is given a first frame, so a step does not start on the frame the
 * step before ended on: it follows the control alone, and the seam to the step before is what the gates read.
 *
 * API: https://replicate.com/docs/reference/http (create a prediction, get it, cancel it, create a file).
 */
import { join } from 'node:path';
import type { AdapterConfig, ModelAdapter } from '../adapter.ts';
import { addressOf, beautyVideo, checkPrice, controlOf, dataUri, download, fitClip, maxCostOf, requestJson, targetOf, type ControlSwitch, type Target } from '../hosted.ts';

export const REPLICATE_URL = 'https://api.replicate.com';
/** The two builds, pinned. */
export const LTX_ICLORA = { model: 'lucataco/ltx-video-iclora', version: '4cb7ff7f0a3cf4cb577ebc641c82b3160f6821f5f312133472933cf267c7880c' } as const;
export const LTX_DISTILLED = { model: 'lightricks/ltx-video-0.9.7-distilled', version: 'e7f2778ec419047c564a6620b2d9bf7d6c64673411bf2ae13e628ee2b2c0b5b1' } as const;
/** Replicate's price of an H100, dollars a second (https://replicate.com/pricing), which both models run on. */
export const H100_USD_PER_S = 0.001525;
/** The frames and rate asked for: 121 at 24 fps (5.04 s, LTX's 8k + 1 frames), which covers 81 pack frames at 16 fps. */
export const LTX_FRAMES = 121;
export const LTX_FPS = 24;
/** The frames to ask for to cover `n` pack frames at `fps`: the last one's time at 24 fps, up to LTX's 8k + 1 (81 at 16 fps: 121; 17: 25). */
export const ltxFramesOf = (n: number, fps: number): number => 8 * Math.max(1, Math.ceil((((n - 1) / fps) * LTX_FPS) / 8)) + 1;
/** A reference video up to this size goes in the request as a data URI; a larger one is uploaded first (`POST /v1/files`). `inlineMax` sets another. */
export const INLINE_MAX = 1_000_000;
export const CONTROL_TYPES = ['depth', 'canny', 'pose'] as const;

export interface ReplicateJob {
  readonly id: string;
  readonly url: string;
  readonly model: string;
  readonly version: string;
  readonly control: ControlSwitch;
  readonly controlType: string | null;
  /** The pack's picture and length, to fit the answer to. */
  readonly target: Target;
}

interface Prediction {
  id: string;
  status: 'starting' | 'processing' | 'succeeded' | 'failed' | 'canceled';
  output?: unknown;
  error?: unknown;
  metrics?: { predict_time?: number };
}

function configOf(config: AdapterConfig) {
  const control = controlOf('replicate', config);
  const controlType = String(config['controlType'] ?? 'depth');
  if (!(CONTROL_TYPES as readonly string[]).includes(controlType)) throw new Error(`replicate: controlType is ${CONTROL_TYPES.join(', ')}, got "${controlType}"`);
  const inlineMax = Number(config['inlineMax'] ?? INLINE_MAX);
  if (!(inlineMax >= 0)) throw new Error(`replicate: inlineMax is a number of bytes, 0 or more, got ${String(config['inlineMax'])}`);
  const frames = String(config['frames'] ?? 'clip');
  if (frames !== 'clip' && frames !== 'pack') throw new Error(`replicate: frames is clip (121, the bench's) or pack (as many as the pack covers), got "${frames}"`);
  return { frames, control, controlType, inlineMax, url: addressOf('replicate', config, 'url', REPLICATE_URL), max: maxCostOf('replicate', config), negative: config['negative'] === undefined ? undefined : String(config['negative']) };
}

const headers = (env: Readonly<Record<string, string>>, json = true): Record<string, string> => ({
  authorization: `Bearer ${env['REPLICATE_API_TOKEN']}`,
  ...(json ? { 'content-type': 'application/json' } : {}),
});

/** The closest of the distilled model's aspect ratios, and its height (480 or 720, the one nearer the pack's). */
export function distilledFrame(width: number, height: number): { aspect_ratio: string; resolution: number } {
  const r = width / height;
  const aspect = [['16:9', 16 / 9], ['1:1', 1], ['9:16', 9 / 16]] as const;
  const best = aspect.reduce((a, b) => (Math.abs(Math.log(b[1] / r)) < Math.abs(Math.log(a[1] / r)) ? b : a));
  return { aspect_ratio: best[0], resolution: Math.min(width, height) > 600 ? 720 : 480 };
}

/** A file as a prediction input: inline when small, else uploaded to the account's files (they expire on their own). */
async function fileInput(bytes: Uint8Array, name: string, mime: string, url: string, inlineMax: number, env: Readonly<Record<string, string>>, signal: AbortSignal): Promise<string> {
  if (bytes.length <= inlineMax) return dataUri(bytes, mime);
  const form = new FormData();
  form.append('content', new Blob([bytes], { type: mime }), name);
  form.append('filename', name);
  form.append('type', mime);
  const file = await requestJson<{ urls?: { get?: string } }>('replicate: uploading the reference video', `${url}/v1/files`, { method: 'POST', headers: headers(env, false), body: form, signal });
  if (!file.urls?.get) throw new Error('replicate: the upload answered without a file address');
  return file.urls.get;
}

const replicate: ModelAdapter<ReplicateJob> = {
  id: 'replicate',
  needsEnv: ['REPLICATE_API_TOKEN'],
  describe(config) {
    const c = configOf(config);
    const m = c.control === 'on' ? LTX_ICLORA : LTX_DISTILLED;
    return {
      model: c.control === 'on' ? `ltx-video-13b-0.9.7+iclora-${c.controlType}` : 'ltx-video-13b-0.9.7-distilled',
      needs: 'api-key',
      deterministic: false,
      ...(c.frames === 'pack' ? { steps: { start: false, minNew: 6, multipleOf: 1 } } : {}),
      what: c.control === 'on'
        ? `${m.model} on Replicate: the pack's beauty frames as the reference video, ${c.controlType} control made from them by the model, no first frame`
        : `${m.model} on Replicate: text only, no control and no first frame`,
    };
  },
  async submit(pack, opts) {
    const c = configOf(opts.config);
    // the price before anything is sent: a run is at most a few minutes of an H100; maxCost is checked against 5 minutes
    checkPrice('replicate', Math.round(300 * H100_USD_PER_S * 100) / 100, 'usd (5 min of an H100)', c.max);
    if (!Number.isInteger(opts.seed) || opts.seed < 1) throw new Error(`replicate: the seed is 1 or more (the IC-LoRA model takes 0 as "random"), got ${opts.seed}`);
    const prompt = opts.prompt ?? 'a slow cinematic camera flight';
    const numFrames = c.frames === 'pack' ? ltxFramesOf(pack.written.length, opts.fps) : LTX_FRAMES;
    const negative = c.negative !== undefined ? { negative_prompt: c.negative } : {};
    let body: { version: string; input: Record<string, unknown> };
    if (c.control === 'on') {
      const video = await beautyVideo(pack, opts.fps, join(opts.out, 'reference.mp4'), LTX_FPS);
      const reference = await fileInput(video, 'reference.mp4', 'video/mp4', c.url, c.inlineMax, opts.env, opts.signal);
      body = { version: LTX_ICLORA.version, input: { reference_video: reference, control_type: c.controlType, prompt, ...negative, num_frames: numFrames, fps: LTX_FPS, seed: opts.seed, aspect_ratio: 'match_input_video' } };
    } else {
      body = { version: LTX_DISTILLED.version, input: { prompt, ...negative, num_frames: numFrames, fps: LTX_FPS, seed: opts.seed, ...distilledFrame(pack.width, pack.height) } };
    }
    const m = c.control === 'on' ? LTX_ICLORA : LTX_DISTILLED;
    opts.progress(`replicate: ${m.model}, seed ${opts.seed}, ${numFrames} frames at ${LTX_FPS} fps`);
    const p = await requestJson<Prediction>('replicate: creating the prediction', `${c.url}/v1/predictions`, { method: 'POST', headers: headers(opts.env), body: JSON.stringify(body), signal: opts.signal });
    return { id: p.id, url: c.url, model: m.model, version: m.version, control: c.control, controlType: c.control === 'on' ? c.controlType : null, target: targetOf(pack) };
  },
  async poll(job, opts) {
    const p = await requestJson<Prediction>('replicate: asking about the prediction', `${job.url}/v1/predictions/${encodeURIComponent(job.id)}`, { headers: headers(opts.env), signal: opts.signal });
    if (p.status === 'failed' || p.status === 'canceled') return { state: 'failed', error: `${p.status}: ${typeof p.error === 'string' ? p.error : JSON.stringify(p.error ?? null)}` };
    if (p.status !== 'succeeded') return { state: 'running' };
    const output = Array.isArray(p.output) ? p.output[p.output.length - 1] : p.output;
    if (typeof output !== 'string') return { state: 'failed', error: `the prediction succeeded without a video address: ${JSON.stringify(p.output ?? null).slice(0, 200)}` };
    const fitted = await fitClip(await download('replicate: downloading the clip', output, opts.signal), job.target, opts.fps, opts.out);
    const seconds = p.metrics?.predict_time ?? null;
    return {
      state: 'done',
      frames: fitted.frames,
      notes: [`replicate prediction ${p.id} (${job.model}, version ${job.version.slice(0, 12)})`, fitted.note],
      ...(seconds !== null ? { cost: { amount: Math.round(seconds * H100_USD_PER_S * 10000) / 10000, unit: 'usd' as const, basis: `predict_time ${seconds.toFixed(1)} s x the H100 price, $${H100_USD_PER_S}/s` } } : {}),
    };
  },
  async cancel(job, opts) {
    await requestJson('replicate: cancelling the prediction', `${job.url}/v1/predictions/${encodeURIComponent(job.id)}/cancel`, { method: 'POST', headers: headers(opts.env), signal: opts.signal });
  },
};

export default replicate;
