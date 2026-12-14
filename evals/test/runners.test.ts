/** The Claude Code runner end to end against a scripted stand-in (no network), and the numbers of a run. */
import { randomInt } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { median, substitutions, summarize } from '../src/report.ts';
import { runAll, type TaskResult } from '../src/run.ts';
import { saveKey } from '@masia-media-lab/keys';
import { evalClient } from '../src/runners/api.ts';
import { claudeCliRunner, statsFromLog } from '../src/runners/claude-cli.ts';
import { latestValues } from '../src/runners/fake.ts';
import type { Task } from '../src/tasks.ts';
import { keysTestRoot } from '../../keys/test/where.ts';

const EDITOR_DIR = dirname(createRequire(import.meta.url).resolve('@masia-media-lab/editor/package.json'));
const dirs: string[] = [];
afterAll(async () => {
  for (const d of dirs) await rm(d, { recursive: true, force: true });
});

describe('claude-cli runner', () => {
  it('runs a task through the editor session and reads model, cost and calls from the stream', async () => {
    const work = await mkdtemp(join(tmpdir(), 'mml-evals-cli-'));
    dirs.push(work);
    const runner = claudeCliRunner({ model: 'fake-model', timeoutMs: 20_000, launch: [process.execPath, join(EDITOR_DIR, 'test', 'fake-claude.mjs')] });
    const task: Task = { id: 'scripted', film: 'hello-film', kind: 'read', prompt: 'Rename it.', expect: [{ check: 'unchanged' }] };
    const [result] = (await runAll({ runner, tasks: [task], workDir: work })).results;
    expect(result!.model).toBe('fake-model-1');
    expect(result!.costUsd).toBeCloseTo(0.0125);
    expect(result!.calls.map((c) => [c.name, c.ok])).toEqual([['studio_scene_set', true]]);
    expect(result!.answer).toContain('Done.');
    // the stand-in only pretends to call the tool: the film file is untouched
    expect(result!.pass).toBe(true);
  });

  it('takes the token counts from the last result event', () => {
    const log = [
      JSON.stringify({ type: 'system', subtype: 'init', model: 'claude-opus-5-5' }),
      JSON.stringify({ type: 'result', usage: { input_tokens: 12, output_tokens: 340, cache_read_input_tokens: 9000, cache_creation_input_tokens: 2100 }, total_cost_usd: 0.031 }),
      '',
    ].join('\n');
    expect(statsFromLog(log)).toEqual({ model: 'claude-opus-5-5', tokens: { input: 12, output: 340, cacheRead: 9000, cacheWrite: 2100 }, costUsd: 0.031 });
  });
});

describe('fake runner', () => {
  it('fills the placeholders from the latest tool answers', () => {
    const messages = [
      { role: 'user' as const, content: 'x' },
      { role: 'user' as const, content: [{ type: 'tool_result' as const, tool_use_id: 'a', content: JSON.stringify({ success: true, draftVersion: 3, planHash: 'p1' }) }] },
      { role: 'user' as const, content: [{ type: 'tool_result' as const, tool_use_id: 'b', content: JSON.stringify({ success: true, draftVersion: 4 }) }] },
    ];
    expect(latestValues(messages)).toEqual({ draftVersion: 4, planHash: 'p1' });
  });
});

describe('report', () => {
  const result = (id: string, pass: boolean, calls: string[]): TaskResult => ({
    id, film: 'lore-12', kind: 'edit', prompt: '', ran: true, pass, reason: '', checks: [], answer: '', tokens: { input: 10, output: 5, cacheRead: 0, cacheWrite: 0 },
    costUsd: 0.01, ms: 1000, turns: 2, stopReason: 'end_turn', model: 'm', calls: calls.map((name) => ({ name, input: {}, ok: true, message: '' })),
  });

  it('counts pass rate, median calls and the tool that stood in for the recorded one', () => {
    const results = [
      result('a', true, ['studio_scenes_get', 'studio_scene_set']),
      result('b', false, ['studio_scenes_get', 'studio_frame_scene_set', 'studio_frame_scene_set']),
      result('c', false, ['studio_scenes_get']),
      result('d', false, ['studio_scenes_get', 'studio_scene_park']),
    ];
    const s = summarize(results);
    expect(s.passed).toBe(1);
    expect(s.passRate).toBe(0.25);
    expect(s.medianCalls).toBe(2);
    expect(s.costUsd).toBeCloseTo(0.04);
    const expected = new Map([
      ['a', ['studio_scenes_get', 'studio_scene_set']],
      ['b', ['studio_scenes_get', 'studio_camera_keys_set']],
      ['c', ['studio_scenes_get', 'studio_scenes_relay']],
      ['d', ['studio_scenes_get']],
    ]);
    expect(substitutions(results, expected)).toEqual([
      { expected: '(none)', used: 'studio_scene_park', count: 1, tasks: ['d'] },
      { expected: 'studio_camera_keys_set', used: 'studio_frame_scene_set', count: 1, tasks: ['b'] },
      { expected: 'studio_scenes_relay', used: '(nothing)', count: 1, tasks: ['c'] },
    ]);
    expect(median([3, 1, 2, 10])).toBe(2.5);
  });
});

describe('api runner key', () => {
  it("talks on the environment's Anthropic key, else on the one saved in the editor's Keys panel", async () => {
    const dir = await mkdtemp(join(keysTestRoot(), 'mml-evals-keys-'));
    dirs.push(dir);
    const file = join(dir, 'keys.json');
    // made up at each run: no call is made, the client is only built
    const key = `recorded-anthropic-key-${randomInt(1000, 10000)}`;
    await saveKey(file, 'ANTHROPIC_API_KEY', key);
    expect((await evalClient({ MML_KEYS_FILE: file })).apiKey).toBe(key);
    expect((await evalClient({ MML_KEYS_FILE: file, ANTHROPIC_API_KEY: `${key}0` })).apiKey).toBe(`${key}0`);
  });
});
