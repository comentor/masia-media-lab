/**
 * An image model on a hosted API, the example of KEYFRAMES.md's «Plug in an image model»: the tests run it against recorded answers
 * (keyframes.test.ts), never a real service. A real one is a file like this in src/adapters/image/<id>.ts; its key comes from the
 * environment, and from nowhere else.
 */
import { readFile } from 'node:fs/promises';
import type { ImageAdapter } from '../../../../src/image-adapter.ts';

type Job = { readonly id: string; readonly base: string };

export default {
  id: 'example-image',
  needsEnv: ['EXAMPLE_IMAGE_KEY'],
  describe: (config) => ({ model: String(config['model'] ?? 'example-image-1'), needs: 'api-key', deterministic: false, what: 'a hosted image model, from the frame\'s picture, its depth and a prompt' }),
  async submit(control, { config, env, seed, prompt, signal }) {
    const base = String(config['url'] ?? 'https://image.example/v1');
    const body = new FormData();
    body.append('image', new Blob([await readFile(control.files.picture)]), 'control.png');
    if (control.files.depth) body.append('depth', new Blob([await readFile(control.files.depth)]), 'depth.png');
    body.append('request', JSON.stringify({ model: config['model'] ?? 'example-image-1', seed, prompt: prompt ?? '', width: control.pack.width, height: control.pack.height }));
    const res = await fetch(`${base}/images`, { method: 'POST', headers: { authorization: `Bearer ${env['EXAMPLE_IMAGE_KEY']}` }, body, signal });
    if (!res.ok) throw new Error(`the service answered ${res.status}`);
    return { id: ((await res.json()) as { id: string }).id, base };
  },
  async poll(job, { env, signal }) {
    const headers = { authorization: `Bearer ${env['EXAMPLE_IMAGE_KEY']}` };
    const s = (await (await fetch(`${job.base}/images/${job.id}`, { headers, signal })).json()) as { status: string; error?: string; image?: string };
    if (s.status === 'failed') return { state: 'failed', error: s.error ?? 'no reason given' };
    if (s.status !== 'done' || !s.image) return { state: 'running' };
    return { state: 'done', image: new Uint8Array(await (await fetch(new URL(s.image, job.base), { headers, signal })).arrayBuffer()) };
  },
} satisfies ImageAdapter<Job>;
