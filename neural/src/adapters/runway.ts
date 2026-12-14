/**
 * Seedance 2.5 Flash through Runway's API (https://docs.dev.runwayml.com), video-to-video with the pack's motion and image-to-video
 * without it. The key is `RUNWAY_API_KEY`, from the environment only; every request carries `X-Runway-Version`.
 *
 *   control on    `POST /v1/video_to_video`, `mode: "edit"`: "edit modifies the input video in place" (the API reference); the input
 *                 is the pack's beauty frames as an mp4, so the camera move, the layout and the outlines are the pack's, and the prompt
 *                 says what to make of them. Edit takes `duration: "auto"` (the input's length) and no ratio; Runway renders it at 720p
 *                 (an input up to 720p; the input guide). An input under 480p (854x480 for 16:9; the API refuses 832x480) is scaled up
 *                 to it first, the proportions kept (`runwayInputSize`); the answer is fitted back to the pack. An input over 3.3 MB goes up first as an ephemeral upload (`POST /v1/uploads`,
 *                 then a multipart POST of the file to the address it gives) and is sent as its `runway://` address.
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
import { addressOf, beautyVideo, checkPrice, controlOf, dataUri, download, firstFrame, fitClip, HttpError, maxCostOf, requestJson, scaledVideo, targetOf, type ControlSwitch, type Target } from '../hosted.ts';

export const RUNWAY_URL = 'https://api.dev.runwayml.com';
export const RUNWAY_VERSION = '2024-11-06';
export const RUNWAY_MODEL = 'seedance2_5_flash';
/** 720p rates of the model, credits a second (the pricing guide). */
export const RATES = { output: 20, input: 10, minimum: 52 } as const;
/** A data URI may be 5 MB encoded, so 3.3 MB of file (the input guide); a larger input is uploaded. `inlineMax` sets another. */
export const DATA_URI_MAX = 3_300_000;
/** The smallest input video: 854 on the long side and 480 on the short one ("at least 480p, e.g. 854x480", the API's answer). */
export const MIN_INPUT = { long: 854, short: 480 } as const;
export const OFF_SECONDS = 5;

/** The pack's size, or the smallest one at its proportions that Runway takes, in even pixels. */
export function runwayInputSize(width: number, height: number): { width: number; height: number } {
  const f = Math.max(1, MIN_INPUT.long / Math.max(width, height), MIN_INPUT.short / Math.min(width, height));
  if (f === 1) return { width, height };
  const even = (n: number): number => Math.ceil(n / 2) * 2;
  return { width: even(Math.ceil(width * f)), height: even(Math.ceil(height * f)) };
}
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
  /** The input video's size when it was scaled up from the pack's, else null. */
  readonly scaledTo: string | null;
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
  const inlineMax = Math.min(DATA_URI_MAX, Number(config['inlineMax'] ?? DATA_URI_MAX));
  if (!(inlineMax >= 0)) throw new Error(`runway: inlineMax is a number of bytes, 0 or more, got ${String(config['inlineMax'])}`);
  return { control: controlOf('runway', config), url: addressOf('runway', config, 'url', RUNWAY_URL), max: maxCostOf('runway', config), inlineMax };
}

const headers = (env: Readonly<Record<string, string>>): Record<string, string> => ({
  authorization: `Bearer ${env['RUNWAY_API_KEY']}`,
  'x-runway-version': RUNWAY_VERSION,
  'content-type': 'application/json',
});

/** A file as an input: a data URI when it is small enough, else an ephemeral upload's `runway://` address (valid for 24 hours). */
async function videoInput(bytes: Uint8Array, name: string, c: ReturnType<typeof configOf>, env: Readonly<Record<string, string>>, signal: AbortSignal): Promise<string> {
  if (bytes.length <= c.inlineMax) return dataUri(bytes, 'video/mp4');
  const up = await requestJson<{ uploadUrl?: string; fields?: Record<string, string>; runwayUri?: string }>('runway: starting the upload', `${c.url}/v1/uploads`, { method: 'POST', headers: headers(env), body: JSON.stringify({ filename: name, type: 'ephemeral' }), signal });
  if (!up.uploadUrl || !up.runwayUri) throw new Error('runway: the upload answered without an address to put the file to');
  const form = new FormData();
  for (const [k, v] of Object.entries(up.fields ?? {})) form.append(k, v);
  form.append('file', new Blob([bytes], { type: 'video/mp4' }), name);
  const res = await fetch(up.uploadUrl, { method: 'POST', body: form, signal });
  if (!res.ok) throw new HttpError('runway: uploading the input video', res.status, await res.text().catch(() => ''));
  await res.arrayBuffer().catch(() => undefined);
  return up.runwayUri;
}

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
    let scaledTo: string | null = null;
    if (c.control === 'on') {
      const size = runwayInputSize(pack.width, pack.height);
      let video = await beautyVideo(pack, opts.fps, join(opts.out, 'input-pack.mp4'));
      if (size.width !== pack.width || size.height !== pack.height) {
        video = await scaledVideo(join(opts.out, 'input-pack.mp4'), join(opts.out, 'input.mp4'), size.width, size.height);
        scaledTo = `${size.width}x${size.height}`;
        opts.progress(`runway: the input is scaled up from ${pack.width}x${pack.height} to ${scaledTo}, the smallest Runway takes`);
      }
      path = '/v1/video_to_video';
      body = { model: RUNWAY_MODEL, promptVideo: await videoInput(video, 'input.mp4', c, opts.env, opts.signal), promptText, mode: 'edit', duration: 'auto', seed: opts.seed, audio: false };
    } else {
      path = '/v1/image_to_video';
      body = { model: RUNWAY_MODEL, promptImage: [{ uri: dataUri(await firstFrame(pack), 'image/png'), position: 'first' }], promptText, ratio: OFF_RATIO, duration: OFF_SECONDS, seed: opts.seed, audio: false };
    }
    opts.progress(`runway: ${RUNWAY_MODEL} ${path}, seed ${opts.seed}, priced at ${priced} credits`);
    const t = await requestJson<{ id: string; estimatedCost?: { credits: number } }>(`runway: ${path}`, `${c.url}${path}`, { method: 'POST', headers: headers(opts.env), body: JSON.stringify(body), signal: opts.signal });
    if (t.estimatedCost) opts.progress(`runway: the task ${t.id} is estimated at ${t.estimatedCost.credits} credits`);
    return { id: t.id, url: c.url, model: RUNWAY_MODEL, control: c.control, priced, scaledTo, target: targetOf(pack) };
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
      notes: [`runway task ${t.id} (${job.model}, ${job.control === 'on' ? 'video_to_video edit' : 'image_to_video'}), priced at ${job.priced} credits before it was sent`, ...(job.scaledTo ? [`the input video was scaled up to ${job.scaledTo} (Runway's smallest)`] : []), fitted.note],
      ...(credits !== undefined ? { cost: { amount: credits, unit: 'credits' as const, basis: t.cost ? "the task's cost.credits" : "the task's estimatedCost.credits (no cost.credits on it)" } } : {}),
    };
  },
  async cancel(job, opts) {
    const res = await fetch(`${job.url}/v1/tasks/${encodeURIComponent(job.id)}`, { method: 'DELETE', headers: headers(opts.env), signal: opts.signal });
    await res.arrayBuffer().catch(() => undefined);
  },
};

export default runway;
