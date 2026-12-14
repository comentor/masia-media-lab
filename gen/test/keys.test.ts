/**
 * A live run's Replicate key: REPLICATE_API_TOKEN from the environment when it is set, else the one saved in the keys file that the
 * editor's Keys panel writes (keys/). It goes out in the auth header of the provider's API calls only. Made-up keys; no network.
 */
import { randomInt } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { saveKey } from '@masia-media-lab/keys';
import { buildProviders, replicateToken } from '../src/cli.ts';
import type { ProviderJob } from '../src/types.ts';
import { keysTestRoot } from '../../keys/test/where.ts';

// made up at each run (the gitleaks allowlist's shape)
const KEY = `recorded-replicate-key-${randomInt(1000, 10000)}`;
const OTHER = `recorded-replicate-key-${randomInt(1000, 10000)}`;

let dir: string;
let env: Record<string, string>;
beforeEach(async () => {
  dir = await mkdtemp(join(keysTestRoot(), 'mml-gen-keys-'));
  env = { MML_KEYS_FILE: join(dir, 'masia-media-lab', 'keys.json') };
});
afterEach(async () => {
  vi.unstubAllGlobals();
  await rm(dir, { recursive: true, force: true });
});

const job: ProviderJob = {
  id: 'j', kind: 'video', model: 'example/video-model', prompt: 'a ridge', params: { duration: 5 }, seed: 7,
  files: { start_image: { sha256: 'a'.repeat(64), data: new Uint8Array([1, 2, 3]) } }, outputSeconds: 5,
};

describe('the key of a live run', () => {
  it('is the saved one when the environment has none, and the environment\'s when it has one', async () => {
    expect(await replicateToken(env)).toBeUndefined();
    await saveKey(env['MML_KEYS_FILE']!, 'REPLICATE_API_TOKEN', KEY);
    expect(await replicateToken(env)).toBe(KEY);
    expect(await replicateToken({ ...env, REPLICATE_API_TOKEN: OTHER })).toBe(OTHER);
  });

  it('goes to the live replicate provider and out in the auth header of its API calls only', async () => {
    const calls: Array<{ url: string; auth: string | undefined }> = [];
    vi.stubGlobal('fetch', (async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      calls.push({ url, auth: (init?.headers as Record<string, string> | undefined)?.['Authorization'] });
      if (url.endsWith('/files')) return Response.json({ id: 'f1', urls: { get: 'https://files.example.test/f1' } }, { status: 201 });
      return Response.json({ id: 'p1', status: 'starting' }, { status: 201 });
    }) as typeof fetch);
    await saveKey(env['MML_KEYS_FILE']!, 'REPLICATE_API_TOKEN', KEY);
    const providers = buildProviders(true, 'jobs', await replicateToken(env));
    expect((await providers['replicate']!.submit(job)).id).toBe('p1');
    expect(calls.length).toBeGreaterThan(0);
    for (const c of calls) {
      expect(c.auth).toBe(`Bearer ${KEY}`);
      expect(c.url).not.toContain(KEY);
    }
  });

  it('says where to put one when there is none', async () => {
    const saved = process.env['REPLICATE_API_TOKEN'];
    delete process.env['REPLICATE_API_TOKEN'];
    try {
      const providers = buildProviders(true, 'jobs', await replicateToken(env));
      await expect(providers['replicate']!.submit(job)).rejects.toMatchObject({
        code: 'NO_TOKEN',
        message: expect.stringMatching(/REPLICATE_API_TOKEN .*environment.*Keys/),
      });
    } finally {
      if (saved !== undefined) process.env['REPLICATE_API_TOKEN'] = saved;
    }
  });
});
