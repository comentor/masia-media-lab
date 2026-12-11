import { afterEach, describe, expect, it, vi } from 'vitest';
import { post } from '../app/api';

const answer = (status: number, body: string) => vi.fn(async () => new Response(body, { status, headers: { 'content-type': 'application/json' } }));

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('the page talking to the editor server', () => {
  it('hands back an answer the server gives on purpose, even with a 4xx status', async () => {
    vi.stubGlobal('fetch', answer(409, JSON.stringify({ ok: false, help: 'Stop the running prompt first.' })));
    await expect(post('/api/reset', {})).resolves.toEqual({ ok: false, help: 'Stop the running prompt first.' });
  });

  it('throws a failed request with the server message, so the page can say what went wrong', async () => {
    vi.stubGlobal('fetch', answer(500, JSON.stringify({ error: 'The film file is locked by another writer.' })));
    await expect(post('/api/tool', { name: 'studio_scenes_get', args: {} })).rejects.toThrow('locked by another writer');
    vi.stubGlobal('fetch', answer(502, 'Bad gateway'));
    await expect(post('/api/tool', {})).rejects.toThrow('answered 502');
  });

  it('returns a successful body as it is', async () => {
    vi.stubGlobal('fetch', answer(200, JSON.stringify({ result: { success: true, message: 'ok' } })));
    await expect(post('/api/tool', {})).resolves.toEqual({ result: { success: true, message: 'ok' } });
  });
});
