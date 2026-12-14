/**
 * Topaz's video API (https://developer.topazlabs.com): an upscale, as a third kind of row, for the question "does post-processing keep
 * the geometry?". The key is `TOPAZ_API_KEY`, from the environment or the keys file (adapter.ts; header `X-API-Key`).
 *
 *   control on    the source clip upscaled by Proteus (`prob-4`, the general-purpose precision upscaler, `auto: "Auto"`) by `scale`
 *                 (2), then brought back to the pack's size here (scaled down with Lanczos, `hosted.ts`), so the gates read it at the
 *                 size they read the source at
 *   control off   the source clip as it is: nothing is sent, the same frames are read by the same gates
 *
 * So "on" is "after the upscale" and "off" is "before it": the bench's pair is the post-processing's effect on one clip. The source is
 * `source` (an mp4: another run's output.mp4, at the pass's rate and as many frames as the pack) or, by default, the pack's own beauty
 * frames. The four calls of a run, in order: `POST /video/` (free: the request and its estimate), `PATCH /video/{id}/accept` (reserves
 * the credits and gives an upload address), a `PUT` of the file to it, `PATCH /video/{id}/complete-upload/` with its ETag; then
 * `GET /video/{id}/status` until it is complete and gives a download address. A run whose estimate is over `maxCost` is not accepted
 * (nothing is billed for a request that was only created).
 *
 * Price (https://developer.topazlabs.com/video-models.md): precision upscaling is billed per generated gigapixel, 2 credits a GP, with
 * the scale rounded to a step (1, 2 or 4): GP = (w step)(h step) frames / 1024^3, credits = ceil(2 GP + data), data one credit a GiB of
 * estimated output. 81 frames of 832x480 at step 2 are 0.12 GP: one credit. "The lower bound value of the cost estimate is billed" (the
 * API reference): that is the record's cost.
 */
import { spawn } from 'node:child_process';
import { readFile, stat } from 'node:fs/promises';
import { isAbsolute, join, resolve } from 'node:path';
import type { AdapterConfig, ModelAdapter } from '../adapter.ts';
import { FFMPEG } from '../control.ts';
import { addressOf, beautyVideo, clipInfo, controlOf, download, fitClip, HttpError, maxCostOf, requestJson, targetOf, type ControlSwitch, type Target } from '../hosted.ts';

export const TOPAZ_URL = 'https://api.topazlabs.com';
export const TOPAZ_MODEL = 'prob-4';

/** The billed scale step of a precision upscale (the price list): up to 1.2 is 1, up to 2.4 is 2, above that 4. */
export const scaleStep = (scale: number): number => (scale <= 1.2 ? 1 : scale <= 2.4 ? 2 : 4);

/** Credits of a precision upscale before data: ceil(2 GP), GP = (w step)(h step) frames / 1024^3 (the price list's formula without its data term, which is a GiB's credit for the output file). */
export function topazPrice(width: number, height: number, frames: number, scale: number): number {
  const step = scaleStep(scale);
  return Math.max(1, Math.ceil((2 * (width * step) * (height * step) * frames) / 1024 ** 3));
}

export interface TopazJob {
  readonly mode: 'as-is' | 'upscale';
  readonly url: string;
  readonly id: string | null;
  readonly source: string;
  readonly scale: number;
  readonly estimate: readonly number[] | null;
  readonly target: Target;
}

function configOf(config: AdapterConfig) {
  const scale = Number(config['scale'] ?? 2);
  if (!(scale > 1 && scale <= 4)) throw new Error(`topaz: scale is over 1 and at most 4, got ${String(config['scale'])}`);
  const source = config['source'] === undefined ? null : String(config['source']);
  return { control: controlOf('topaz', config), url: addressOf('topaz', config, 'url', TOPAZ_URL), max: maxCostOf('topaz', config), scale, source };
}

const headers = (env: Readonly<Record<string, string>>, json = false): Record<string, string> => ({ 'x-api-key': env['TOPAZ_API_KEY']!, ...(json ? { 'content-type': 'application/json' } : {}) });

/**
 * How many frames a clip has: ffmpeg copies the stream without decoding and says the count it wrote. An ffmpeg before 7 prints no
 * frame count for a copied stream, so there the clip is decoded once and the count read from that.
 */
export async function countFrames(file: string): Promise<number> {
  const run = (copy: boolean): Promise<{ code: number | null; err: string }> =>
    new Promise((done, fail) => {
      const child = spawn(FFMPEG, ['-hide_banner', '-nostdin', '-i', file, '-map', '0:v:0', ...(copy ? ['-c', 'copy'] : []), '-f', 'null', '-'], { stdio: ['ignore', 'ignore', 'pipe'] });
      let err = '';
      child.stderr.on('data', (d: Buffer) => {
        err += d.toString('utf8');
      });
      child.on('error', (e) => fail(e));
      child.on('close', (code) => done({ code, err }));
    });
  const read = (r: { code: number | null; err: string }): number | null => {
    const all = [...r.err.matchAll(/frame=\s*(\d+)/g)];
    return r.code !== 0 || all.length === 0 ? null : Number(all[all.length - 1]![1]);
  };
  const copied = await run(true);
  const fast = read(copied);
  if (fast !== null) return fast;
  const decoded = await run(false);
  const slow = read(decoded);
  if (slow === null) throw new Error(`${file}: ffmpeg could not count its frames: ${decoded.err.trim().split('\n').slice(-2).join(' | ')}`);
  return slow;
}

/** The source clip's file: `source` as given (relative to the working folder), or the pack's beauty frames encoded into the model's folder. */
async function sourceFile(c: ReturnType<typeof configOf>, pack: Parameters<ModelAdapter['submit']>[0], fps: number, out: string): Promise<string> {
  if (c.source === null) {
    const file = join(out, 'source.mp4');
    await beautyVideo(pack, fps, file);
    return file;
  }
  const file = isAbsolute(c.source) ? c.source : resolve(c.source);
  const s = await stat(file).catch(() => null);
  if (!s?.isFile()) throw new Error(`topaz: the source ${file} is not a file`);
  return file;
}

const topaz: ModelAdapter<TopazJob> = {
  id: 'topaz',
  needsEnv: ['TOPAZ_API_KEY'],
  describe(config) {
    const c = configOf(config);
    return {
      model: c.control === 'on' ? `topaz-${TOPAZ_MODEL}-x${c.scale}` : 'topaz-source-as-is',
      needs: 'api-key',
      deterministic: false,
      what: c.control === 'on'
        ? `Topaz Proteus (${TOPAZ_MODEL}) x${c.scale} upscale of ${c.source ?? "the pack's beauty frames"}, brought back to the pack's size`
        : `the source clip as it is, before any upscale (${c.source ?? "the pack's beauty frames"}): nothing is sent`,
    };
  },
  async submit(pack, opts) {
    const c = configOf(opts.config);
    const file = await sourceFile(c, pack, opts.fps, opts.out);
    const target = targetOf(pack);
    if (c.control === 'off') return { mode: 'as-is', url: c.url, id: null, source: file, scale: c.scale, estimate: null, target };
    const info = await clipInfo(file);
    const frames = await countFrames(file);
    const frameRate = info.fps ?? opts.fps;
    const size = (await stat(file)).size;
    const priced = topazPrice(info.width, info.height, frames, c.scale);
    if (c.max !== null && priced > c.max) throw new Error(`topaz: this run is priced at ${priced} credits, over maxCost ${c.max}: nothing was sent`);
    const even = (n: number): number => Math.round(n / 2) * 2;
    const body = {
      source: { resolution: { width: info.width, height: info.height }, container: 'mp4', size, duration: Math.round((frames / frameRate) * 1000) / 1000, frameRate, frameCount: frames },
      filters: [{ model: TOPAZ_MODEL, auto: 'Auto' }],
      output: { resolution: { width: even(info.width * c.scale), height: even(info.height * c.scale) }, frameRate, audioTransfer: 'Copy', audioCodec: 'AAC', dynamicCompressionLevel: 'High', container: 'mp4' },
    };
    const created = await requestJson<{ requestId: string; estimates?: { cost?: number[] } }>('topaz: creating the request', `${c.url}/video/`, { method: 'POST', headers: headers(opts.env, true), body: JSON.stringify(body), signal: opts.signal });
    const estimate = created.estimates?.cost ?? null;
    opts.progress(`topaz: request ${created.requestId}, estimate ${estimate ? estimate.join('..') : 'none'} credits (priced here at ${priced})`);
    if (c.max !== null && estimate && estimate[0]! > c.max) throw new Error(`topaz: the estimate is ${estimate.join('..')} credits, over maxCost ${c.max}: the request was not accepted, nothing is billed`);
    const accepted = await requestJson<{ urls?: string[] }>('topaz: accepting the request', `${c.url}/video/${encodeURIComponent(created.requestId)}/accept`, { method: 'PATCH', headers: headers(opts.env), signal: opts.signal });
    const put = accepted.urls?.[0];
    if (!put || accepted.urls!.length !== 1) throw new Error(`topaz: expected one upload address for a ${size}-byte clip, got ${accepted.urls?.length ?? 0}`);
    const up = await fetch(put, { method: 'PUT', headers: { 'content-type': 'video/mp4' }, body: await readFile(file), signal: opts.signal });
    if (!up.ok) throw new HttpError('topaz: uploading the clip', up.status, await up.text().catch(() => ''));
    const eTag = up.headers.get('etag');
    if (!eTag) throw new Error('topaz: the upload answered without an ETag');
    await requestJson('topaz: completing the upload', `${c.url}/video/${encodeURIComponent(created.requestId)}/complete-upload/`, { method: 'PATCH', headers: headers(opts.env, true), body: JSON.stringify({ uploadResults: [{ partNum: 1, eTag }] }), signal: opts.signal });
    return { mode: 'upscale', url: c.url, id: created.requestId, source: file, scale: c.scale, estimate, target };
  },
  async poll(job, opts) {
    if (job.mode === 'as-is') {
      const fitted = await fitClip(new Uint8Array(await readFile(job.source)), job.target, opts.fps, opts.out);
      return { state: 'done', frames: fitted.frames, notes: ['the source as it is: no request was sent', fitted.note] };
    }
    const s = await requestJson<{ status?: string; progress?: number; download?: { url?: string }; message?: string }>('topaz: asking about the request', `${job.url}/video/${encodeURIComponent(job.id!)}/status`, { headers: headers(opts.env), signal: opts.signal });
    const status = String(s.status ?? '').toLowerCase();
    if (status === 'failed' || status === 'canceled' || status === 'cancelled') return { state: 'failed', error: `${status}: ${s.message ?? JSON.stringify(s).slice(0, 300)}` };
    if (status !== 'complete') return { state: 'running', ...(typeof s.progress === 'number' ? { progress: s.progress } : {}) };
    if (!s.download?.url) return { state: 'failed', error: 'the request is complete without a download address' };
    const fitted = await fitClip(await download('topaz: downloading the clip', s.download.url, opts.signal), job.target, opts.fps, opts.out);
    return {
      state: 'done',
      frames: fitted.frames,
      notes: [`topaz request ${job.id} (${TOPAZ_MODEL} x${job.scale})`, fitted.note],
      ...(job.estimate ? { cost: { amount: job.estimate[0]!, unit: 'credits' as const, basis: `the estimate's lower bound (${job.estimate.join('..')}), which the API reference says is billed` } } : {}),
    };
  },
  async cancel(job, opts) {
    if (job.mode !== 'upscale' || job.id === null) return;
    const res = await fetch(`${job.url}/video/${encodeURIComponent(job.id)}`, { method: 'DELETE', headers: headers(opts.env), signal: opts.signal });
    await res.arrayBuffer().catch(() => undefined);
  },
};

export default topaz;
