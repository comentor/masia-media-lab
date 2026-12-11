/**
 * The prompt box without an API key: one headless Claude Code process (`claude -p`, stream-json in and out) with this
 * editor's MCP server in its config. The prompt goes to the person's own Claude Code sign-in, Claude Code calls the same
 * studio tools over MCP, the tools write the film file, and the page picks the change up through the file watcher, like
 * any other writer.
 *
 * One process serves every prompt of a session, so a follow-up ("now undo the last one") sees the earlier turns, and the
 * model's prompt cache carries over. It starts on the first prompt, not at start-up, so an idle editor costs nothing.
 * Stopping a run kills the process, and a demo reset closes it (its turns describe a film that is gone); either way the
 * next prompt starts a fresh one.
 */
import { spawn, type ChildProcessByStdio } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { Readable, Writable } from 'node:stream';
import type { RunEvent } from './loop';
import type { PromptRunner } from './runner';
import { SYSTEM_PROMPT } from './system-prompt';

/** The MCP server's name in the config: Claude Code prefixes every tool with `mcp__<name>__`. */
export const MCP_NAME = 'mml-editor';
const TOOL_PREFIX = `mcp__${MCP_NAME}__`;

export interface McpLaunch {
  command: string;
  args: string[];
}

export interface CliAnswer {
  turns: number;
  durationMs: number;
  /** What this prompt cost: the session total after it, minus the total before it. */
  costUsd: number;
  totalCostUsd: number;
  answer: string;
}

export interface AskHooks {
  onText?: (text: string) => void;
  onToolCall?: (id: string, name: string, input: unknown) => void;
  onToolResult?: (id: string, name: string, ok: boolean, message: string) => void;
}

export interface SessionOptions {
  /** The `claude` executable (or any process speaking the same stream-json, in tests). */
  bin: string;
  /** Arguments to put before the ones the session adds (a script path, when `bin` is `node`). */
  binArgs?: string[];
  mcp: McpLaunch;
  /** A folder with no project files in it: Claude Code starts here, so nothing of the person's own projects is loaded. */
  workDir: string;
  /** Model name for `--model`; the CLI's own default when absent. */
  model?: string | undefined;
  /** Give up on one prompt after this long. */
  timeoutMs?: number;
}

/** The command line for one session: only this editor's tools are allowed, the file and shell tools are not. */
export function claudeArgs(mcpConfigJson: string, model?: string): string[] {
  return [
    '-p',
    '--input-format', 'stream-json',
    '--output-format', 'stream-json',
    '--verbose',
    '--mcp-config', mcpConfigJson,
    '--strict-mcp-config',
    '--allowed-tools', `${TOOL_PREFIX}*`,
    '--disallowed-tools', 'Glob', 'Grep', 'Read', 'Bash', 'Edit', 'Write', 'WebFetch', 'WebSearch',
    '--append-system-prompt', SYSTEM_PROMPT,
    '--setting-sources', 'project',
    '--no-session-persistence',
    '--max-turns', '40',
    ...(model ? ['--model', model] : []),
  ];
}

/**
 * How to start `bin`. On Windows an npm install leaves a `claude.cmd` shim that node refuses to start without a shell
 * (and a shell mangles the system prompt); the script the shim runs is started with node instead.
 */
export function launchFor(bin: string, platform: NodeJS.Platform = process.platform, exists: (p: string) => boolean = existsSync): { command: string; args: string[] } {
  if (platform === 'win32' && /\.(cmd|bat)$/i.test(bin)) {
    const script = join(dirname(bin), 'node_modules', '@anthropic-ai', 'claude-code', 'cli.js');
    if (exists(script)) return { command: process.execPath, args: [script] };
    throw new Error(`Cannot start ${bin}: it is a shell shim. Set MML_CLAUDE_BIN to claude.exe or to the claude-code cli.js.`);
  }
  return { command: bin, args: [] };
}

type Json = Record<string, any>;

interface Pending {
  hooks: AskHooks;
  resolve: (a: CliAnswer) => void;
  reject: (e: Error) => void;
  /** Tool names by call id, so a result can say which tool answered. */
  names: Map<string, string>;
}

export class ClaudeSession {
  private child: ChildProcessByStdio<Writable, Readable, Readable> | null = null;
  private pending: Pending | null = null;
  private buffer = '';
  private stderr = '';
  private modelName = '';
  private costBefore = 0;
  private totalCost = 0;

  constructor(private readonly opts: SessionOptions) {}

  /** The model Claude Code reported at start-up ('' before the first prompt). */
  model(): string {
    return this.modelName;
  }

  /** Send one prompt, resolve when Claude Code finishes it. One prompt at a time. */
  async ask(text: string, hooks: AskHooks = {}, signal?: AbortSignal): Promise<CliAnswer> {
    if (this.pending) throw new Error('Claude Code is still working on the previous prompt.');
    if (signal?.aborted) throw abortError();
    const child = await this.start();
    return new Promise<CliAnswer>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.kill();
        fail(new Error(`Claude Code did not finish within ${Math.round((this.opts.timeoutMs ?? 300_000) / 1000)} s.`));
      }, this.opts.timeoutMs ?? 300_000);
      const onAbort = (): void => {
        this.kill();
        fail(abortError());
      };
      signal?.addEventListener('abort', onAbort, { once: true });
      const cleanup = (): void => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
        this.pending = null;
      };
      const fail = (err: Error): void => this.pending?.reject(err);
      this.pending = {
        hooks,
        names: new Map(),
        resolve: (a) => {
          cleanup();
          resolve(a);
        },
        reject: (e) => {
          cleanup();
          reject(e);
        },
      };
      this.costBefore = this.totalCost;
      child.stdin.write(`${JSON.stringify({ type: 'user', message: { role: 'user', content: text } })}\n`);
    });
  }

  /** Close the process so the next prompt starts a fresh conversation (the earlier turns no longer match the film). */
  async forget(): Promise<void> {
    await this.close();
    this.child = null;
  }

  async close(): Promise<void> {
    const child = this.child;
    if (!child) return;
    child.stdin.end();
    const exited = once(child, 'exit');
    const timeout = setTimeout(() => child.kill(), 5_000);
    await exited;
    clearTimeout(timeout);
  }

  private kill(): void {
    const child = this.child;
    this.child = null;
    child?.kill();
  }

  private async start(): Promise<ChildProcessByStdio<Writable, Readable, Readable>> {
    if (this.child) return this.child;
    await mkdir(this.opts.workDir, { recursive: true });
    const mcpConfig = JSON.stringify({ mcpServers: { [MCP_NAME]: { command: this.opts.mcp.command, args: this.opts.mcp.args } } });
    const launch = launchFor(this.opts.bin);
    const child = spawn(launch.command, [...launch.args, ...(this.opts.binArgs ?? []), ...claudeArgs(mcpConfig, this.opts.model)], {
      cwd: this.opts.workDir,
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });
    this.child = child;
    this.buffer = '';
    this.stderr = '';
    // Claude Code reports cost as a running total per process, so a new process counts from zero.
    this.totalCost = 0;
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk: string) => {
      this.stderr = (this.stderr + chunk).slice(-2000);
    });
    child.stdin.on('error', () => undefined);
    child.stdout.on('data', (chunk: string) => this.feed(chunk));
    child.once('error', (err) => this.ended(child, `Could not start ${this.opts.bin}: ${err.message}`));
    child.once('exit', (code) => this.ended(child, `Claude Code exited (code ${String(code)}) before answering.${this.stderr.trim() ? ` ${this.stderr.trim().split('\n').pop()}` : ''}`));
    return child;
  }

  private ended(child: ChildProcessByStdio<Writable, Readable, Readable>, why: string): void {
    if (this.child === child) this.child = null;
    const p = this.pending;
    if (p && !this.child) p.reject(new Error(why));
  }

  private feed(chunk: string): void {
    this.buffer += chunk;
    for (let nl = this.buffer.indexOf('\n'); nl >= 0; nl = this.buffer.indexOf('\n')) {
      const line = this.buffer.slice(0, nl).trim();
      this.buffer = this.buffer.slice(nl + 1);
      if (line === '') continue;
      let event: Json;
      try {
        event = JSON.parse(line) as Json;
      } catch {
        continue;
      }
      this.handle(event);
    }
  }

  private handle(event: Json): void {
    if (event['type'] === 'system' && event['subtype'] === 'init') {
      this.modelName = String(event['model'] ?? '');
      return;
    }
    const p = this.pending;
    if (!p) return;
    if (event['type'] === 'assistant') {
      for (const block of (event['message']?.content ?? []) as Json[]) {
        if (block['type'] === 'text' && String(block['text'] ?? '').trim() !== '') p.hooks.onText?.(String(block['text']));
        else if (block['type'] === 'tool_use' && String(block['name']).startsWith(TOOL_PREFIX)) {
          const name = String(block['name']).slice(TOOL_PREFIX.length);
          p.names.set(String(block['id']), name);
          p.hooks.onToolCall?.(String(block['id']), name, block['input']);
        }
      }
    } else if (event['type'] === 'user') {
      const content = event['message']?.content;
      for (const block of (Array.isArray(content) ? content : []) as Json[]) {
        if (block['type'] !== 'tool_result') continue;
        const id = String(block['tool_use_id']);
        const name = p.names.get(id);
        if (name === undefined) continue;
        const answer = toolAnswer(block['content']);
        p.hooks.onToolResult?.(id, name, block['is_error'] === true ? false : answer.ok, answer.message);
      }
    } else if (event['type'] === 'result') {
      this.totalCost = Number(event['total_cost_usd'] ?? this.totalCost);
      if (event['is_error']) p.reject(new Error(`Claude Code reported an error: ${String(event['result'] ?? event['subtype'] ?? 'unknown')}`));
      else {
        p.resolve({
          turns: Number(event['num_turns'] ?? 0),
          durationMs: Number(event['duration_ms'] ?? 0),
          totalCostUsd: this.totalCost,
          costUsd: Math.max(0, this.totalCost - this.costBefore),
          answer: String(event['result'] ?? ''),
        });
      }
      this.pending = null;
    }
  }
}

function abortError(): Error {
  const err = new Error('The run was stopped.');
  err.name = 'AbortError';
  return err;
}

/** A studio tool's answer as MCP carries it: text content holding the tool's JSON result. */
export function toolAnswer(content: unknown): { ok: boolean; message: string } {
  const text = typeof content === 'string' ? content : Array.isArray(content) ? content.map((c) => String((c as Json)['text'] ?? '')).join('') : '';
  try {
    const parsed = JSON.parse(text) as { success?: boolean; message?: string };
    return { ok: parsed.success !== false, message: String(parsed.message ?? text) };
  } catch {
    return { ok: true, message: text };
  }
}

/** The prompt box's runner over one Claude Code session. */
export function cliRunner(session: ClaudeSession): PromptRunner {
  return {
    mode: 'cli',
    label: 'Claude Code',
    async run({ prompt, runId, onEvent, signal }) {
      let wroteText = false;
      const emit = (event: RunEvent): void => {
        wroteText = event.type === 'text';
        onEvent(event);
      };
      onEvent({ type: 'start', runId, prompt, model: session.model() || 'Claude Code' });
      try {
        const answer = await session.ask(
          prompt,
          {
            onText: (text) => emit({ type: 'text', runId, delta: wroteText ? `\n\n${text}` : text }),
            onToolCall: (id, name, input) => emit({ type: 'tool_call', runId, id, name, input }),
            onToolResult: (id, name, ok, message) => emit({ type: 'tool_result', runId, id, name, ok, message, entryId: '' }),
          },
          signal,
        );
        onEvent({ type: 'done', runId, stopReason: 'end_turn', turns: answer.turns, usage: { input: 0, output: 0 }, costUsd: answer.costUsd });
      } catch (err) {
        onEvent({ type: 'error', runId, message: err instanceof Error ? err.message : String(err) });
        onEvent({ type: 'done', runId, stopReason: 'error', turns: 0, usage: { input: 0, output: 0 } });
      }
    },
    forget: () => session.forget(),
    close: () => session.close(),
  };
}
