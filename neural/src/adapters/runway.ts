/**
 * Seedance 2.5 Flash through Runway's API (https://docs.dev.runwayml.com), video-to-video with the pack's motion and image-to-video
 * without it. The key is `RUNWAY_API_KEY`, from the environment only; every request carries `X-Runway-Version`.
 *
 *   control on    `POST /v1/video_to_video`, `mode: "edit"`: "edit modifies the input video in place" (the API reference); the input
 *                 is the pack's beauty frames as an mp4, so the camera move, the layout and the outlines are the pack's, and the prompt
 *                 says what to make of them. Edit takes `duration: "auto"` (the input's length) and no ratio; Runway renders it at 720p.
 *   control off   `POST /v1/image_to_video`: the pack's first frame as the first frame (`position: "first"`), the same prompt, the same
 *                 seed, 5 s at 1280:720, the size the edit comes back at.
 *
 * Why this model: of the models the API offers for video-to-video, Seedance 2.5 Flash is one that has an edit mode (the input video
 * kept, not only "a reference"), takes a seed (so both sides of a pair are asked with the same one) and runs image-to-video too, so
 * one model answers both sides. Aleph 2 edits but has no side without a video; HappyWan edits but takes no seed.
 *
 * Price (https://docs.dev.runwayml.com/guides/pricing, 1 credit = $0.01): 720p, 20 credits a second of output plus 10 a second of input
 * video, 52 at least. `duration: "auto"` is billed at the model's maximum up front and the rest refunded when the task finishes (the API
 * reference). The record's cost is the task's own `cost.credits` once it has one, else its `estimatedCost`.
 * Audio is off on both sides (`audio: false`): the gates read pictures.
 */
import { join } from 'node:path';
import type { AdapterConfig, ModelAdapter } from '../adapter.ts';
import { addressOf, beautyVideo, checkPrice, controlOf, dataUri, download, firstFrame, fitClip, maxCostOf, requestJson, targetOf, type ControlSwitch, type Target } from '../hosted.ts';

export const RUNWAY_URL = 'https://api.dev.runwayml.com';
export const RUNWAY_VERSION = '2024-11-06';
export const RUNWAY_MODEL = 'seedance2_5_flash';
/** 720p rates of the model, credits a second (the pricing guide). */
export const RATES = { output: 20, input: 10, minimum: 52 } as const;
/** A data URI may be 5 MB encoded, so 3.3 MB of file (the input guide). */
export const DATA_URI_MAX = 3_300_000;
export const OFF_SECONDS = 5;
export const OFF_RATIO = '1280:720';

/** What a run is priced at before it is sent, in credits: the output's seconds and, with control, the input's. */
export function runwayPrice(control: ControlSwitch, inputSeconds: number, outputSeconds: number): number {
  const credits = RATES.output * outputSeconds + (control === 'on' ? RATES.input * inputSeconds : 0);
  return Math.ceil(Math.max(RATES.minimum, credits));
}

export interface RunwayJob {
  readonly id: string;
  readonly url: string;
  readonly model: string;
  readonly control: ControlSwitch;
  readonly priced: number;
  readonly target: Target;
}

interface Task {
  id: string;
  status: 'PENDING' | 'THROTTLED' | 'RUNNING' | 'SUCCEEDED' | 'FAILED' | 'CANCELLED';
  output?: string[];
  failure?: string;
  failureCode?: string;
  progress?: number;
  estimatedCost?: { credits: number };
  cost?: { credits: number };
}

function configOf(config: AdapterConfig) {
  return { control: controlOf('runway', config), url: addressOf('runway', config, 'url', RUNWAY_URL), max: maxCostOf('runway', config) };
}

const headers = (env: Readonly<Record<string, string>>): Record<string, string> => ({
  authorization: `Bearer ${env['RUNWAY_API_KEY']}`,
  'x-runway-version': RUNWAY_VERSION,
  'content-type': 'application/json',
});

const runway: ModelAdapter<RunwayJob> = {
  id: 'runway',
  needsEnv: ['RUNWAY_API_KEY'],
  describe(config) {
    const c = configOf(config);
    return {
      model: `${RUNWAY_MODEL}${c.control === 'on' ? '+edit' : '+first-frame'}`,
      needs: 'api-key',
      deterministic: false,
      what: c.control === 'on'
        ? `Seedance 2.5 Flash through Runway, video-to-video in edit mode on the pack's beauty frames, 720p`
        : `Seedance 2.5 Flash through Runway, image-to-video from the pack's first frame, ${OFF_SECONDS} s at ${OFF_RATIO}`,
    };
  },
  async submit(pack, opts) {
    const c = configOf(opts.config);
    const seconds = pack.written.length / opts.fps;
    const priced = runwayPrice(c.control, seconds, c.control === 'on' ? seconds : OFF_SECONDS);
    checkPrice('runway', priced, 'credits', c.max);
    const promptText = opts.prompt ?? 'a slow cinematic camera flight';
    let path: string;
    let body: Record<string, unknown>;
    if (c.control === 'on') {
      const video = await beautyVideo(pack, opts.fps, join(opts.out, 'input.mp4'));
      if (video.length > DATA_URI_MAX) throw new Error(`runway: the input video is ${video.length} bytes, over the ${DATA_URI_MAX} a data URI may carry: nothing was sent`);
      path = '/v1/video_to_video';
      body = { model: RUNWAY_MODEL, promptVideo: dataUri(video, 'video/mp4'), promptText, mode: 'edit', duration: 'auto', seed: opts.seed, audio: false };
    } else {
      path = '/v1/image_to_video';
      body = { model: RUNWAY_MODEL, promptImage: [{ uri: dataUri(await firstFrame(pack), 'image/png'), position: 'first' }], promptText, ratio: OFF_RATIO, duration: OFF_SECONDS, seed: opts.seed, audio: false };
    }
    opts.progress(`runway: ${RUNWAY_MODEL} ${path}, seed ${opts.seed}, priced at ${priced} credits`);
    const t = await requestJson<{ id: string; estimatedCost?: { credits: number } }>(`runway: ${path}`, `${c.url}${path}`, { method: 'POST', headers: headers(opts.env), body: JSON.stringify(body), signal: opts.signal });
    if (t.estimatedCost) opts.progress(`runway: the task ${t.id} is estimated at ${t.estimatedCost.credits} credits`);
    return { id: t.id, url: c.url, model: RUNWAY_MODEL, control: c.control, priced, target: targetOf(pack) };
  },
  async poll(job, opts) {
    const t = await requestJson<Task>('runway: asking about the task', `${job.url}/v1/tasks/${encodeURIComponent(job.id)}`, { headers: headers(opts.env), signal: opts.signal });
    if (t.status === 'FAILED' || t.status === 'CANCELLED') return { state: 'failed', error: `${t.status}${t.failureCode ? ` ${t.failureCode}` : ''}: ${t.failure ?? 'no reason given'}` };
    if (t.status !== 'SUCCEEDED') return { state: 'running', ...(t.progress !== undefined ? { progress: t.progress } : {}) };
    const out = t.output?.[0];
    if (!out) return { state: 'failed', error: 'the task succeeded without an output address' };
    const fitted = await fitClip(await download('runway: downloading the clip', out, opts.signal), job.target, opts.fps, opts.out);
    const credits = t.cost?.credits ?? t.estimatedCost?.credits;
    return {
      state: 'done',
      frames: fitted.frames,
      notes: [`runway task ${t.id} (${job.model}, ${job.control === 'on' ? 'video_to_video edit' : 'image_to_video'}), priced at ${job.priced} credits before it was sent`, fitted.note],
      ...(credits !== undefined ? { cost: { amount: credits, unit: 'credits' as const, basis: t.cost ? "the task's cost.credits" : "the task's estimatedCost.credits (no cost.credits on it)" } } : {}),
    };
  },
  async cancel(job, opts) {
    const res = await fetch(`${job.url}/v1/tasks/${encodeURIComponent(job.id)}`, { method: 'DELETE', headers: headers(opts.env), signal: opts.signal });
    await res.arrayBuffer().catch(() => undefined);
  },
};

export default runway;
