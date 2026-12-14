/**
 * The Claude Code runner: the editor's own headless session (`claude -p` with the editor's MCP server and nothing else),
 * one fresh process per task, on the person's Claude Code sign-in. No API key is involved.
 *
 * The session is started through bin/tee-claude.mjs, which copies Claude Code's stream-json to a log in the task folder:
 * the final `result` event there carries the token counts and the model, which the session class does not pass on.
 */
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { ClaudeSession, cliRunner, launchFor } from '@masia-media-lab/editor/src/llm/claude-cli.ts';
import { findOnPath } from '@masia-media-lab/editor/src/llm/modes.ts';
import { PACKAGE_DIR } from '../tasks.ts';
import type { EvalRunner, SessionStats } from './types.ts';

const EDITOR_DIR = dirname(createRequire(import.meta.url).resolve('@masia-media-lab/editor/package.json'));
const MCP_BIN = join(EDITOR_DIR, 'bin', 'mcp.mjs');
const TEE = join(PACKAGE_DIR, 'bin', 'tee-claude.mjs');

/** The `claude` to start: MML_CLAUDE_BIN (as the editor reads it), else the one on PATH. */
export function claudeLaunch(env: NodeJS.ProcessEnv = process.env): string[] {
  const bin = env['MML_CLAUDE_BIN'] || findOnPath('claude', env);
  if (!bin) throw new Error('No `claude` on PATH (and MML_CLAUDE_BIN is not set). Install Claude Code and sign in first.');
  const launch = launchFor(bin);
  return [launch.command, ...launch.args];
}

/** The token counts, cost and model from a Claude Code stream-json log (its last `result` and its `init` event). */
export function statsFromLog(text: string): SessionStats {
  const stats: SessionStats = {};
  for (const line of text.split('\n')) {
    if (!line.trim().startsWith('{')) continue;
    let event: Record<string, any>;
    try {
      event = JSON.parse(line) as Record<string, any>;
    } catch {
      continue;
    }
    if (event['type'] === 'system' && event['subtype'] === 'init' && typeof event['model'] === 'string') stats.model = event['model'];
    if (event['type'] === 'result') {
      const u = (event['usage'] ?? {}) as Record<string, unknown>;
      const n = (k: string): number => (typeof u[k] === 'number' ? (u[k] as number) : 0);
      stats.tokens = { input: n('input_tokens'), output: n('output_tokens'), cacheRead: n('cache_read_input_tokens'), cacheWrite: n('cache_creation_input_tokens') };
      if (typeof event['total_cost_usd'] === 'number') stats.costUsd = event['total_cost_usd'];
    }
  }
  return stats;
}

/** `launch`: the command that starts Claude Code, when not the one on PATH (tests start a scripted stand-in). */
export function claudeCliRunner(opts: { model: string; timeoutMs: number; launch?: string[] }): EvalRunner {
  const launch = opts.launch ?? claudeLaunch();
  return {
    name: 'claude-cli',
    model: opts.model,
    async open(copy) {
      const log = join(copy.dir, 'claude.jsonl');
      const session = new ClaudeSession({
        bin: process.execPath,
        binArgs: [TEE, log, JSON.stringify(launch)],
        // the film file exists already, so the demo name only says which film it is
        mcp: { command: process.execPath, args: [MCP_BIN, '--spec', copy.path, '--demo', copy.film] },
        workDir: join(copy.dir, 'cwd'),
        model: opts.model,
        timeoutMs: opts.timeoutMs,
      });
      return {
        runner: cliRunner(session),
        async finish() {
          await session.close().catch(() => undefined);
          const text = await readFile(log, 'utf8').catch(() => '');
          const pid = Number(await readFile(`${log}.pid`, 'utf8').catch(() => ''));
          if (pid > 0) {
            try {
              process.kill(pid);
            } catch {
              // already gone, as it should be
            }
          }
          return statsFromLog(text);
        },
      };
    },
  };
}
