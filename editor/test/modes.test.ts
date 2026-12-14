import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { API_KEY_HELP, OFF_HELP, findOnPath, selectMode } from '../src/llm/modes';

const nothing = (): string | null => null;
const claudeAt = (name: string): string | null => (name === 'claude' ? '/usr/local/bin/claude' : null);

describe('who answers the prompt box', () => {
  it('uses the API key when there is one, even if Claude Code is installed too', () => {
    expect(selectMode({ ANTHROPIC_API_KEY: 'sk-test' }, claudeAt)).toEqual({ mode: 'api' });
    expect(selectMode({ ANTHROPIC_API_KEY: 'sk-test' }, nothing)).toEqual({ mode: 'api' });
  });

  it('uses the claude command when there is no key', () => {
    expect(selectMode({}, claudeAt)).toEqual({ mode: 'cli', bin: '/usr/local/bin/claude' });
    // an empty or blank key is no key
    expect(selectMode({ ANTHROPIC_API_KEY: '  ' }, claudeAt)).toMatchObject({ mode: 'cli' });
    expect(selectMode({ ANTHROPIC_API_KEY: '' }, claudeAt)).toMatchObject({ mode: 'cli' });
  });

  it('takes MML_CLAUDE_BIN over a lookup', () => {
    expect(selectMode({ MML_CLAUDE_BIN: '/opt/claude' }, nothing)).toEqual({ mode: 'cli', bin: '/opt/claude' });
  });

  it('is off with the exact commands to run when neither is there', () => {
    const off = selectMode({}, nothing);
    expect(off.mode).toBe('off');
    expect(off.help).toBe(OFF_HELP);
    expect(OFF_HELP).toContain('npm install -g @anthropic-ai/claude-code');
    // the key goes to the Keys panel (outside the project) or the environment: no longer to a file inside the project
    expect(OFF_HELP).toContain('⋯ → Keys');
    expect(OFF_HELP).toContain('ANTHROPIC_API_KEY');
    expect(OFF_HELP).not.toContain('editor/.env');
  });

  it('can be forced: off, cli over a key, and api without one', () => {
    expect(selectMode({ MML_PROMPT_MODE: 'off', ANTHROPIC_API_KEY: 'sk-test' }, claudeAt).mode).toBe('off');
    expect(selectMode({ MML_PROMPT_MODE: 'cli', ANTHROPIC_API_KEY: 'sk-test' }, claudeAt).mode).toBe('cli');
    const api = selectMode({ MML_PROMPT_MODE: 'api' }, claudeAt);
    expect(api.mode).toBe('off');
    expect(api.help).toBe(API_KEY_HELP);
    expect(api.help).toContain('⋯ → Keys');
  });
});

describe('looking for a command on PATH', () => {
  let dir = '';
  afterEach(async () => {
    if (dir) await rm(dir, { recursive: true, force: true });
    dir = '';
  });

  it('finds an executable file by name, and nothing for a name that is not there', async () => {
    dir = await mkdtemp(join(tmpdir(), 'mml-path-'));
    const name = process.platform === 'win32' ? 'fake-claude.exe' : 'fake-claude';
    await writeFile(join(dir, name), 'x');
    const env = { PATH: ['/nonexistent', dir].join(delimiter), PATHEXT: '.EXE;.CMD' };
    expect(findOnPath('fake-claude', env)).toBe(join(dir, name));
    expect(findOnPath('no-such-command', env)).toBeNull();
    expect(findOnPath('fake-claude', { PATH: '' })).toBeNull();
  });

  it('on Windows skips the extensionless script npm leaves next to claude.cmd, and takes the shim', async () => {
    dir = await mkdtemp(join(tmpdir(), 'mml-path-'));
    await writeFile(join(dir, 'claude'), '#!/bin/sh');
    await writeFile(join(dir, 'claude.cmd'), '@echo off');
    const env = { PATH: dir, PATHEXT: '.EXE;.CMD' };
    expect(findOnPath('claude', env, 'win32')).toBe(join(dir, 'claude.cmd'));
    expect(findOnPath('claude', env, 'linux')).toBe(join(dir, 'claude'));
    expect(findOnPath('claude.cmd', env, 'win32')).toBe(join(dir, 'claude.cmd'));
  });
});
