import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ClaudeSession, claudeArgs, cliRunner, launchFor, toolAnswer } from '../src/llm/claude-cli';
import type { RunEvent } from '../src/llm/loop';

const FAKE = fileURLToPath(new URL('./fake-claude.mjs', import.meta.url));

let dir = '';
let session: ClaudeSession | undefined;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'mml-claude-'));
});
afterEach(async () => {
  await session?.close();
  session = undefined;
  // On Windows a killed child can hold its working directory for a moment (EBUSY), so the removal retries.
  await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

const start = (timeoutMs = 20_000): ClaudeSession =>
  (session = new ClaudeSession({ bin: process.execPath, binArgs: [FAKE], mcp: { command: 'node', args: ['mcp.mjs'] }, workDir: join(dir, 'work'), timeoutMs }));

describe('the headless Claude Code session', () => {
  it('runs a prompt: text, the editor\'s tool call and its answer, then the cost of that prompt', async () => {
    const s = start();
    const seen: string[] = [];
    const answer = await s.ask('edit the film', {
      onText: (t) => seen.push(`text:${t}`),
      onToolCall: (id, name) => seen.push(`call:${name}`),
      onToolResult: (id, name, ok, message) => seen.push(`result:${name}:${ok}:${message}`),
    });
    expect(seen).toEqual(['text:Looking at the film.', 'call:studio_scene_set', 'result:studio_scene_set:true:Scene s01 updated.', 'text:Done.']);
    expect(answer).toMatchObject({ turns: 3, durationMs: 1234, answer: 'Done.' });
    expect(answer.costUsd).toBeCloseTo(0.0125, 6);
    expect(s.model()).toBe('fake-model-1');
  });

  it('keeps one process for the whole session: the second prompt costs its own share of the total', async () => {
    const s = start();
    await s.ask('first');
    const second = await s.ask('second');
    expect(second.totalCostUsd).toBeCloseTo(0.025, 6);
    expect(second.costUsd).toBeCloseTo(0.0125, 6);
  });

  it('reports a refused tool call as not ok', async () => {
    const s = start();
    const results: boolean[] = [];
    await s.ask('refuse this', { onToolResult: (_id, _name, ok) => void results.push(ok) });
    expect(results).toEqual([false]);
  });

  it('stops a run when told to, and starts a fresh process for the next prompt', async () => {
    const s = start();
    const controller = new AbortController();
    const hung = s.ask('hang forever', {}, controller.signal);
    setTimeout(() => controller.abort(), 150);
    await expect(hung).rejects.toMatchObject({ name: 'AbortError' });
    const next = await s.ask('after the stop');
    expect(next.answer).toBe('Done.');
    // the fresh process counts its cost from zero, so this prompt is not shown as free
    expect(next.costUsd).toBeCloseTo(0.0125, 6);
  });

  it('forgets the conversation on request: the next prompt runs in a fresh process and pays its own cost', async () => {
    const s = start();
    await s.ask('first');
    await s.ask('second');
    await s.forget();
    const after = await s.ask('after the reset');
    expect(after.answer).toBe('Done.');
    expect(after.totalCostUsd).toBeCloseTo(0.0125, 6);
    expect(after.costUsd).toBeCloseTo(0.0125, 6);
  });

  it('says so when Claude Code exits instead of answering', async () => {
    const s = start();
    await expect(s.ask('crash now')).rejects.toThrow(/exited \(code 3\)/);
    await expect(s.ask('and again')).resolves.toMatchObject({ answer: 'Done.' });
  });

  it('gives up on a prompt that takes too long', async () => {
    const s = start(300);
    await expect(s.ask('hang')).rejects.toThrow(/did not finish within/);
  });

  it('says so when the command cannot be started', async () => {
    session = new ClaudeSession({ bin: join(dir, 'no-such-claude'), mcp: { command: 'node', args: [] }, workDir: join(dir, 'work') });
    await expect(session.ask('hello')).rejects.toThrow(/Could not start/);
  });
});

describe('the prompt box runner over that session', () => {
  it('turns the session into the run events the page already draws', async () => {
    const runner = cliRunner(start());
    const events: RunEvent[] = [];
    await runner.run({ prompt: 'edit the film', runId: 'r1', onEvent: (e) => events.push(e), signal: new AbortController().signal });
    expect(events.map((e) => e.type)).toEqual(['start', 'text', 'tool_call', 'tool_result', 'text', 'done']);
    // two text blocks with a tool call between them stay two steps; the tool's name has lost its MCP prefix
    expect(events[2]).toMatchObject({ type: 'tool_call', name: 'studio_scene_set', input: { scene: 's01', title: 'x' } });
    expect(events[3]).toMatchObject({ type: 'tool_result', ok: true, message: 'Scene s01 updated.' });
    expect(events.at(-1)).toMatchObject({ type: 'done', stopReason: 'end_turn', turns: 3 });
    expect((events.at(-1) as { costUsd: number }).costUsd).toBeCloseTo(0.0125, 6);
    expect(runner.mode).toBe('cli');
  });

  it('never throws: a failure is an error event followed by done', async () => {
    const runner = cliRunner(start());
    const events: RunEvent[] = [];
    await runner.run({ prompt: 'crash', runId: 'r2', onEvent: (e) => events.push(e), signal: new AbortController().signal });
    expect(events.map((e) => e.type)).toEqual(['start', 'error', 'done']);
    expect(events.at(-1)).toMatchObject({ stopReason: 'error' });
  });
});

describe('how Claude Code is started', () => {
  it('allows only this editor\'s tools, in a config of its own, and nothing from the person\'s projects', () => {
    const args = claudeArgs('{"mcpServers":{}}', 'some-model');
    expect(args).toEqual(expect.arrayContaining(['-p', '--strict-mcp-config', '--no-session-persistence']));
    expect(args[args.indexOf('--allowed-tools') + 1]).toBe('mcp__mml-editor__*');
    // "" switches every built-in tool off (shell, files, web, subagents), so the allow-list is the whole surface
    expect(args[args.indexOf('--tools') + 1]).toBe('');
    expect(args).not.toContain('--disallowed-tools');
    expect(args[args.indexOf('--model') + 1]).toBe('some-model');
    expect(claudeArgs('{}')).not.toContain('--model');
  });

  it('starts a plain executable as it is, and a Windows shim through the script it runs', () => {
    expect(launchFor('/usr/bin/claude', 'linux')).toEqual({ command: '/usr/bin/claude', args: [] });
    expect(launchFor('C:\\bin\\claude.exe', 'win32')).toEqual({ command: 'C:\\bin\\claude.exe', args: [] });
    const found = launchFor('C:\\npm\\claude.cmd', 'win32', () => true);
    expect(found.command).toBe(process.execPath);
    expect(found.args[0]).toMatch(/claude-code[\\/]cli\.js$/);
    expect(() => launchFor('C:\\npm\\claude.cmd', 'win32', () => false)).toThrow(/MML_CLAUDE_BIN/);
  });

  it('reads a tool\'s answer out of MCP text content, or takes plain text as it is', () => {
    expect(toolAnswer([{ type: 'text', text: '{"success":false,"message":"no"}' }])).toEqual({ ok: false, message: 'no' });
    expect(toolAnswer('{"success":true,"message":"yes"}')).toEqual({ ok: true, message: 'yes' });
    expect(toolAnswer('plain words')).toEqual({ ok: true, message: 'plain words' });
  });
});
