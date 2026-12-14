/**
 * Who answers the prompt box, decided at start-up and again when the Keys panel changes the Anthropic key:
 *
 *   api  there is an Anthropic key (ANTHROPIC_API_KEY in the environment, or one saved in ⋯ → Keys): the editor's own tool-use
 *        loop over the API (src/llm/loop.ts).
 *   cli  no key, but the Claude Code CLI is on PATH: the prompt goes through `claude -p` with this editor's MCP server in
 *        its config (src/llm/claude-cli.ts), on the person's own Claude Code sign-in.
 *   off  neither: the box says which command to run.
 *
 * Pure apart from the PATH lookup, which tests replace.
 */
import { existsSync, statSync } from 'node:fs';
import { delimiter, extname, join } from 'node:path';

export type PromptMode = 'api' | 'cli' | 'off';

export interface ModeEnv {
  ANTHROPIC_API_KEY?: string | undefined;
  /** Force a mode: `api`, `cli` or `off` (a forced mode that cannot run falls back to `off` with its own help). */
  MML_PROMPT_MODE?: string | undefined;
  /** The Claude Code binary, when it is not called `claude` on PATH. */
  MML_CLAUDE_BIN?: string | undefined;
  PATH?: string | undefined;
  Path?: string | undefined;
  PATHEXT?: string | undefined;
}

export interface ModeChoice {
  mode: PromptMode;
  /** For `cli`: the executable to start. */
  bin?: string;
  /** Why the box is off, with the exact commands that turn it on. */
  help?: string;
}

/** What the box says when nothing can answer it: the two ways to turn it on, as commands to copy. */
export const OFF_HELP =
  'The prompt box is off: there is no Anthropic key and no `claude` command on PATH. Turn it on with one of these:\n' +
  '1. With a Claude Code account: `npm install -g @anthropic-ai/claude-code`, run `claude` once to sign in, then restart `pnpm dev`. No key needed.\n' +
  '2. With an API key: save it under ⋯ → Keys on this page (kept outside the project, in your user config folder; no restart), or set ANTHROPIC_API_KEY in the environment and restart.\n' +
  'Everything else works without either: the page, the tools, and the MCP server.';

/** What the box says when MML_PROMPT_MODE=api finds no key. */
export const API_KEY_HELP = 'MML_PROMPT_MODE=api needs an Anthropic key: save it under ⋯ → Keys on this page, or set ANTHROPIC_API_KEY in the environment and restart `pnpm dev`.';

/**
 * The first executable called `name` on PATH, or null. On Windows only the PATHEXT extensions count, as they do for the
 * shell: an npm install leaves an extensionless sh script next to `claude.cmd`, and that script cannot be started.
 */
export function findOnPath(name: string, env: ModeEnv = process.env, platform: NodeJS.Platform = process.platform): string | null {
  const path = env.PATH ?? env.Path ?? '';
  const pathext = (env.PATHEXT ?? '.EXE;.CMD;.BAT').toLowerCase().split(';').filter(Boolean);
  const exts = platform === 'win32' && extname(name) === '' ? pathext : [''];
  for (const dir of path.split(delimiter)) {
    if (dir === '') continue;
    for (const ext of exts) {
      const candidate = join(dir, name + ext);
      try {
        if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
      } catch {
        // unreadable entry on PATH: skip it
      }
    }
  }
  return null;
}

export function selectMode(env: ModeEnv, find: (name: string) => string | null = (name) => findOnPath(name, env)): ModeChoice {
  const forced = env.MML_PROMPT_MODE?.trim().toLowerCase();
  if (forced === 'off') return { mode: 'off', help: 'The prompt box is switched off (MML_PROMPT_MODE=off). Remove that variable and restart to turn it back on.' };
  const key = env.ANTHROPIC_API_KEY?.trim();
  if (forced !== 'cli' && key) return { mode: 'api' };
  if (forced === 'api') return { mode: 'off', help: API_KEY_HELP };
  const bin = env.MML_CLAUDE_BIN?.trim() || find('claude');
  if (bin) return { mode: 'cli', bin };
  return { mode: 'off', help: OFF_HELP };
}
