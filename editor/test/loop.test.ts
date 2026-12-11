import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_MODEL, runPrompt, type RunEvent } from '../src/llm/loop';
import { REGISTRY } from '@masia-media-lab/studio-tools';
import { scripted, type ScriptedTurn } from './fake-client';
import { bench, type Bench } from './helpers';

let b: Bench;
beforeEach(async () => {
  b = await bench();
});
afterEach(async () => {
  await b.cleanup();
});

async function run(turns: ScriptedTurn[], prompt = 'shorten the last scene') {
  const client = scripted(turns);
  const events: RunEvent[] = [];
  await runPrompt({ client, model: DEFAULT_MODEL, prompt, registry: REGISTRY, store: b.store, runId: 'run-1', onEvent: (e) => events.push(e) });
  return { client, events };
}

describe('prompt loop (scripted model, no network)', () => {
  it('reads, edits, and answers; every step is an event and a log entry', async () => {
    const { events } = await run([
      { calls: [{ name: 'studio_scenes_get', input: {} }] },
      { calls: [{ name: 'studio_scene_set', input: { scene: 's04', pauseMs: 400, expectedDraftVersion: 0 } }] },
      { text: 'Scene s04 now holds its last frame for 400 ms.' },
    ]);
    expect(events.map((e) => e.type)).toEqual(['start', 'tool_call', 'tool_result', 'tool_call', 'tool_result', 'text', 'done']);
    expect(events.at(-1)).toMatchObject({ type: 'done', stopReason: 'end_turn', turns: 3, usage: { input: 300, output: 60 } });
    expect((await b.spec()).scenes[3]!.pauseMs).toBe(400);
    const log = await b.store.readLog();
    expect(log.map((e) => `${e.actor}:${e.tool}:${e.mode}`)).toEqual(['llm:studio_scenes_get:read', 'llm:studio_scene_set:write']);
    expect(log.every((e) => e.runId === 'run-1')).toBe(true);
  });

  it('hands a refusal back to the model as an error result and lets it try again', async () => {
    const { client, events } = await run([
      { calls: [{ name: 'studio_scene_set', input: { scene: 's01', durMs: 100 } }] },
      { calls: [{ name: 'studio_scene_set', input: { scene: 's01', durMs: 7500, title: 'Retry' } }] },
      { text: 'Done.' },
    ]);
    const results = events.filter((e) => e.type === 'tool_result');
    expect(results.map((e) => e.type === 'tool_result' && e.ok)).toEqual([false, true]);
    const second = client.requests[1]!.messages.at(-1)!;
    expect(JSON.stringify(second)).toContain('SCENE_DUR_BELOW_MATERIAL');
    expect(JSON.stringify(second)).toContain('"is_error":true');
  });

  it('runs tool calls of one turn one after another, so each sees the previous write', async () => {
    const { events } = await run([
      {
        calls: [
          { name: 'studio_scene_set', input: { scene: 's01', title: 'one' } },
          { name: 'studio_scene_set', input: { scene: 's01', title: 'two' } },
        ],
      },
      { text: 'ok' },
    ]);
    expect(events.filter((e) => e.type === 'tool_result').every((e) => e.type === 'tool_result' && e.ok)).toBe(true);
    expect((await b.spec()).draft.version).toBe(2);
  });

  it('never runs a step cut off at max_tokens', async () => {
    const { events } = await run([{ calls: [{ name: 'studio_scene_set', input: { scene: 's01', title: 'half' } }], stopReason: 'max_tokens' }]);
    expect(events.some((e) => e.type === 'tool_call')).toBe(false);
    expect(events.some((e) => e.type === 'error')).toBe(true);
    expect(await b.version()).toBe(0);
  });

  it('stops on a refusal stop reason', async () => {
    const { events } = await run([{ text: 'no', stopReason: 'refusal' }]);
    expect(events.at(-1)).toMatchObject({ type: 'done', stopReason: 'refusal' });
  });

  it('gives up after the turn limit instead of looping forever', async () => {
    const client = scripted([{ calls: [{ name: 'studio_scenes_get', input: {} }] }]);
    const events: RunEvent[] = [];
    await runPrompt({ client, model: 'm', prompt: 'x', registry: REGISTRY, store: b.store, runId: 'r', onEvent: (e) => events.push(e), maxTurns: 3 });
    expect(events.at(-1)).toMatchObject({ type: 'done', stopReason: 'max_turns' });
    expect(events.filter((e) => e.type === 'tool_call')).toHaveLength(3);
  });

  it('sends the request the way the API wants it: model, effort, fallback beta, streamed tool inputs', async () => {
    const { client } = await run([{ text: 'hi' }]);
    const req = client.requests[0] as unknown as Record<string, unknown>;
    expect(req['model']).toBe('claude-opus-5-5');
    expect(req['output_config']).toEqual({ effort: 'medium' });
    expect(req['betas']).toEqual(['server-side-fallback-2026-07-01']);
    expect(req['thinking']).toBeUndefined();
  });

  it('reports an API failure as a run error, not a crash', async () => {
    const failing = { beta: { messages: { stream: () => { throw new Error('connection refused'); } } } };
    const events: RunEvent[] = [];
    await runPrompt({ client: failing as never, model: 'm', prompt: 'x', registry: REGISTRY, store: b.store, runId: 'r', onEvent: (e) => events.push(e) });
    expect(events.find((e) => e.type === 'error')).toBeTruthy();
    expect(events.at(-1)).toMatchObject({ type: 'done', stopReason: 'error' });
  });
});
