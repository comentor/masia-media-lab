/**
 * A model on a hosted API, the example of the README's «Plug in your model»: the tests run it against recorded answers (pass.test.ts), never
 * a real service. A real one is a file like this in src/adapters/<id>.ts; its key comes from the environment, and from nowhere else.
 */
import { readFile } from 'node:fs/promises';
import type { ModelAdapter } from '../../../src/adapter.ts';
import { framePath } from '../../../src/pack.ts';

type Job = { readonly id: string; readonly base: string };

export default {
  id: 'example-cloud',
  needsEnv: ['EXAMPLE_VIDEO_KEY'],
  describe: (config) => ({ model: String(config['model'] ?? 'example-video-1'), needs: 'api-key', deterministic: false, what: 'a hosted video model, from the first frame and a prompt' }),
  async submit(pack, { config, env, seed, prompt, signal }) {
    const base = String(config['url'] ?? 'https://video.example/v1');
    const body = new FormData();
    body.append('image', new Blob([await readFile(framePath(pack, 'frames', pack.written[0]!))]), 'first.png');
    body.append('request', JSON.stringify({ model: config['model'] ?? 'example-video-1', seed, prompt: prompt ?? '', frames: pack.written.length }));
    const res = await fetch(`${base}/jobs`, { method: 'POST', headers: { authorization: `Bearer ${env['EXAMPLE_VIDEO_KEY']}` }, body, signal });
    if (!res.ok) throw new Error(`the service answered ${res.status}`);
    return { id: ((await res.json()) as { id: string }).id, base };
  },
  async poll(job, { env, signal }) {
    const headers = { authorization: `Bearer ${env['EXAMPLE_VIDEO_KEY']}` };
    const s = (await (await fetch(`${job.base}/jobs/${job.id}`, { headers, signal })).json()) as { status: string; error?: string; video?: string };
    if (s.status === 'failed') return { state: 'failed', error: s.error ?? 'no reason given' };
    if (s.status !== 'done' || !s.video) return { state: 'running' };
    return { state: 'done', video: new Uint8Array(await (await fetch(new URL(s.video, job.base), { headers, signal })).arrayBuffer()) };
  },
} satisfies ModelAdapter<Job>;
