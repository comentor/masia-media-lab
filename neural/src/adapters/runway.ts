/**
 * Runway's API (https://docs.dev.runwayml.com): video-to-video with the pack's motion, image-to-video without it. The key is
 * `RUNWAY_API_KEY`, from the environment or the keys file (adapter.ts); every request carries `X-Runway-Version`. Two pairs (`--set models=`):
 *
 *   aleph (the default)  Runway's own models. Control on: Aleph 2.0 (`aleph2`), `POST /v1/video_to_video` with the pack's beauty
 *                        frames as `videoUri`; it edits the video in context. The input is 2 to 30 s at 30 fps or less (the input
 *                        guide, which also says the output keeps the input's size; an 854x494 input came back 1882x1088).
 *                        Control off: Gen-4.5 (`gen4.5`), `POST /v1/image_to_video` from the pack's first frame. Aleph has no side
 *                        without a video, so the pair is two of Runway's models, the newest image-to-video one for that side.
 *   seedance             Seedance 2.5 Flash on both sides: `POST /v1/video_to_video` with `mode: "edit"` ("edit modifies the input
 *                        video in place", the API reference), `duration: "auto"` (the input's length), rendered at 720p; and image-to-
 *                        video from the first frame. It has an edit mode, takes a seed and does image-to-video, so one model answers
 *                        both sides. Audio is off (`audio: false`): the gates read pictures.
 *
 * Both pairs: the same prompt and seed on each side; without control, 5 s at 1280:720 from the first frame (`position: "first"`).
 * An input under 480p (854x480 for 16:9; the API refused 832x480 for Seedance, and the guide gives Aleph no smallest size) is scaled
 * up to it first, the proportions kept (`runwayInputSize`), so both pairs get the same input; the answer is fitted back to the pack.
 * An input over 3.3 MB goes up first as an ephemeral upload (`POST /v1/uploads`, then a multipart POST of the file to the address it
 * gives) and is sent as its `runway://` address.
 *
 * The answer is fitted to the pack by time, except that a video-to-video answer with exactly the pack's frame count is read frame for
 * frame: Aleph 2.0 answered the 81 frames it was sent (at 16 fps) with 81 frames labelled 24 fps, frame k being frame k of the input.
 * `--set task=<id>` reads a task sent before again (`GET /v1/tasks/<id>` and its output; nothing is generated or paid for again).
 *
 * Price (https://docs.dev.runwayml.com/guides/pricing, 1 credit = $0.01; `RATES`): Aleph 2.0 28 credits a second, 56 at least;
 * Gen-4.5 12 a second; Seedance 2.5 Flash at 720p 20 a second of output plus 10 a second of input video, 52 at least. The price here
 * counts the output in whole seconds up (`runwayPrice`), the most it can be: the API estimated a 5.06 s Seedance edit as 6 s of
 * output and a 5.06 s Aleph edit as 5. The record's cost is the task's own `cost.credits` once it has one, else its `estimatedCost`.
 */
import { join } from 'node:path';
import type { AdapterConfig, ModelAdapter } from '../adapter.ts';
import { addressOf, beautyVideo, checkPrice, controlOf, dataUri, download, firstFrame, fitClip, HttpError, maxCostOf, requestJson, scaledVideo, targetOf, type ControlSwitch, type Target } from '../hosted.ts';

export const RUNWAY_URL = 'https://api.dev.runwayml.com';
export const RUNWAY_VERSION = '2024-11-06';
/** The model asked with control and the one asked without, per pair, and how each is named in a record. */
export const RUNWAY_PAIRS = {
  aleph: { on: 'aleph2', off: 'gen4.5', onName: 'Aleph 2.0', offName: 'Gen-4.5' },
  seedance: { on: 'seedance2_5_flash', off: 'seedance2_5_flash', onName: 'Seedance 2.5 Flash', offName: 'Seedance 2.5 Flash' },
} as const;
export type RunwayPairId = keyof typeof RUNWAY_PAIRS;
export type RunwayModel = (typeof RUNWAY_PAIRS)[RunwayPairId]['on' | 'off'];
/** Credits a second of output and of input video, and the least a generation costs (the pricing guide; Seedance at 720p). */
export const RATES: Readonly<Record<RunwayModel, { output: number; input: number; minimum: number }>> = {
  aleph2: { output: 28, input: 0, minimum: 56 },
  'gen4.5': { output: 12, input: 0, minimum: 0 },
  seedance2_5_flash: { output: 20, input: 10, minimum: 52 },
};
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

/**
 * What a run is priced at before it is sent, in credits: the output's whole seconds and the input video's seconds (0 for image-to-video).
 * The output is counted in whole seconds up: a 5.06 s Seedance edit was estimated by the API at 171 credits, 20 x 6 + 10 x 5.06.
 */
export function runwayPrice(model: RunwayModel, inputVideoSeconds: number, outputSeconds: number): number {
  const r = RATES[model];
  return Math.ceil(Math.max(r.minimum, r.output * Math.ceil(outputSeconds - 1e-9) + r.input * inputVideoSeconds));
}

export interface RunwayJob {
  readonly id: string;
  readonly url: string;
  readonly model: RunwayModel;
  readonly control: ControlSwitch;
  readonly priced: number;
  /** The input video's size when it was scaled up from the pack's, else null. */
  readonly scaledTo: string | null;
  /** A task sent before, read again (`--set task=`): nothing was sent for it this time. */
  readonly reread: boolean;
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
  const pairId = String(config['models'] ?? 'aleph');
  if (!(pairId in RUNWAY_PAIRS)) throw new Error(`runway: models is ${Object.keys(RUNWAY_PAIRS).join(' or ')}, got ${pairId}`);
  const pair = RUNWAY_PAIRS[pairId as RunwayPairId];
  const control = controlOf('runway', config);
  const task = config['task'] === undefined ? null : String(config['task']);
  if (task !== null && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(task)) throw new Error(`runway: task is the id of a task sent before, got ${task}`);
  return { control, pairId, pair, model: control === 'on' ? pair.on : pair.off, url: addressOf('runway', config, 'url', RUNWAY_URL), max: maxCostOf('runway', config), inlineMax, task };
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
      model: `${c.model}${c.control === 'on' ? '+edit' : '+first-frame'}`,
      needs: 'api-key',
      deterministic: false,
      what: c.control === 'on'
        ? `${c.pair.onName} through Runway, video-to-video on the pack's beauty frames, ${c.pairId === 'seedance' ? 'edit mode, 720p' : 'which it edits in context'}`
        : `${c.pair.offName} through Runway, image-to-video from the pack's first frame, ${OFF_SECONDS} s at ${OFF_RATIO}`,
    };
  },
  async submit(pack, opts) {
    const c = configOf(opts.config);
    const input = runwayInputSize(pack.width, pack.height);
    const scaled = c.control === 'on' && (input.width !== pack.width || input.height !== pack.height) ? `${input.width}x${input.height}` : null;
    if (c.task !== null) {
      opts.progress(`runway: reading the task ${c.task} again (sent before); nothing is sent`);
      return { id: c.task, url: c.url, model: c.model, control: c.control, priced: 0, scaledTo: scaled, reread: true, target: targetOf(pack) };
    }
    const seconds = pack.written.length / opts.fps;
    const priced = c.control === 'on' ? runwayPrice(c.model, seconds, seconds) : runwayPrice(c.model, 0, OFF_SECONDS);
    checkPrice('runway', priced, 'credits', c.max);
    const promptText = opts.prompt ?? 'a slow cinematic camera flight';
    let path: string;
    let body: Record<string, unknown>;
    if (c.control === 'on') {
      let video = await beautyVideo(pack, opts.fps, join(opts.out, 'input-pack.mp4'));
      if (scaled !== null) {
        video = await scaledVideo(join(opts.out, 'input-pack.mp4'), join(opts.out, 'input.mp4'), input.width, input.height);
        opts.progress(`runway: the input is scaled up from ${pack.width}x${pack.height} to ${scaled}, the smallest Runway takes`);
      }
      path = '/v1/video_to_video';
      const uri = await videoInput(video, 'input.mp4', c, opts.env, opts.signal);
      body = c.pairId === 'seedance'
        ? { model: c.model, promptVideo: uri, promptText, mode: 'edit', duration: 'auto', seed: opts.seed, audio: false }
        : { model: c.model, videoUri: uri, promptText, seed: opts.seed };
    } else {
      path = '/v1/image_to_video';
      const promptImage = [{ uri: dataUri(await firstFrame(pack), 'image/png'), position: 'first' }];
      body = { model: c.model, promptImage, promptText, ratio: OFF_RATIO, duration: OFF_SECONDS, seed: opts.seed, ...(c.pairId === 'seedance' ? { audio: false } : {}) };
    }
    opts.progress(`runway: ${c.model} ${path}, seed ${opts.seed}, priced at ${priced} credits`);
    const t = await requestJson<{ id: string; estimatedCost?: { credits: number } }>(`runway: ${path}`, `${c.url}${path}`, { method: 'POST', headers: headers(opts.env), body: JSON.stringify(body), signal: opts.signal });
    if (t.estimatedCost) opts.progress(`runway: the task ${t.id} is estimated at ${t.estimatedCost.credits} credits`);
    return { id: t.id, url: c.url, model: c.model, control: c.control, priced, scaledTo: scaled, reread: false, target: targetOf(pack) };
  },
  async poll(job, opts) {
    const t = await requestJson<Task>('runway: asking about the task', `${job.url}/v1/tasks/${encodeURIComponent(job.id)}`, { headers: headers(opts.env), signal: opts.signal });
    if (t.status === 'FAILED' || t.status === 'CANCELLED') return { state: 'failed', error: `${t.status}${t.failureCode ? ` ${t.failureCode}` : ''}: ${t.failure ?? 'no reason given'}` };
    if (t.status !== 'SUCCEEDED') return { state: 'running', ...(t.progress !== undefined ? { progress: t.progress } : {}) };
    const out = t.output?.[0];
    if (!out) return { state: 'failed', error: 'the task succeeded without an output address' };
    const fitted = await fitClip(await download('runway: downloading the clip', out, opts.signal), job.target, opts.fps, opts.out, { frameForFrame: job.control === 'on' });
    const credits = t.cost?.credits ?? t.estimatedCost?.credits;
    return {
      state: 'done',
      frames: fitted.frames,
      notes: [`runway task ${t.id} (${job.model}, ${job.control === 'on' ? 'video_to_video' : 'image_to_video'}), ${job.reread ? 'read again: it was sent and paid for before, and nothing was sent this time' : `priced at ${job.priced} credits before it was sent`}`, ...(job.scaledTo ? [`the input video was scaled up to ${job.scaledTo} (Runway's smallest)`] : []), fitted.note],
      ...(credits !== undefined ? { cost: { amount: credits, unit: 'credits' as const, basis: t.cost ? "the task's cost.credits" : "the task's estimatedCost.credits (no cost.credits on it)" } } : {}),
    };
  },
  async cancel(job, opts) {
    if (job.reread) return; // a task read again is not this run's to cancel
    const res = await fetch(`${job.url}/v1/tasks/${encodeURIComponent(job.id)}`, { method: 'DELETE', headers: headers(opts.env), signal: opts.signal });
    await res.arrayBuffer().catch(() => undefined);
  },
};

export default runway;
