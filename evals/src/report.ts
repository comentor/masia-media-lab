/** The numbers of a run, and the markdown that shows them: pass rate, calls, tokens, price, and which tool stood in for which. */
import type { RunnerName, Tokens } from './runners/types.ts';
import type { TaskResult } from './run.ts';
import type { Provenance } from './provenance.ts';
import type { Kind } from './tasks.ts';

/** Tools that only read: every edit starts with them, so they say nothing about which edit the model chose. */
export const READ_TOOLS = new Set(['studio_scenes_get', 'studio_frame_scene_read', 'studio_artifacts_get']);

export interface RunFile {
  runner: RunnerName;
  model: string;
  startedAt: string;
  finishedAt: string;
  stoppedEarly: string | null;
  /** Where the run came from. Absent in the records written before it existed. */
  provenance?: Provenance;
  summary: Summary;
  substitutions: Substitution[];
  tasks: TaskResult[];
}

export interface Summary {
  tasks: number;
  ran: number;
  passed: number;
  passRate: number;
  byKind: Record<string, { ran: number; passed: number }>;
  medianCalls: number;
  medianWrites: number;
  medianMs: number;
  tokens: Tokens;
  costUsd: number;
  medianCostUsd: number;
  refusedCalls: number;
}

export interface Substitution {
  /** The write tool the recorded answer used, or "(none)" when the task wanted no write. */
  expected: string;
  /** What the model wrote with instead, or "(nothing)". */
  used: string;
  count: number;
  tasks: string[];
}

export function median(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

const writes = (r: TaskResult): number => r.calls.filter((c) => !READ_TOOLS.has(c.name)).length;

export function summarize(results: readonly TaskResult[]): Summary {
  const ran = results.filter((r) => r.ran);
  const passed = ran.filter((r) => r.pass);
  const byKind: Record<string, { ran: number; passed: number }> = {};
  for (const r of ran) {
    const k = (byKind[r.kind] ??= { ran: 0, passed: 0 });
    k.ran++;
    if (r.pass) k.passed++;
  }
  const tokens: Tokens = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  for (const r of ran) {
    if (!r.tokens) continue;
    tokens.input += r.tokens.input;
    tokens.output += r.tokens.output;
    tokens.cacheRead += r.tokens.cacheRead;
    tokens.cacheWrite += r.tokens.cacheWrite;
  }
  const costs = ran.map((r) => r.costUsd ?? 0);
  return {
    tasks: results.length,
    ran: ran.length,
    passed: passed.length,
    passRate: ran.length === 0 ? 0 : passed.length / ran.length,
    byKind,
    medianCalls: median(ran.map((r) => r.calls.length)),
    medianWrites: median(ran.map(writes)),
    medianMs: median(ran.map((r) => r.ms)),
    tokens,
    costUsd: costs.reduce((a, b) => a + b, 0),
    medianCostUsd: median(costs),
    refusedCalls: ran.reduce((n, r) => n + r.calls.filter((c) => c.ok === false).length, 0),
  };
}

/**
 * For every task that ran: the write tools the recorded answer used that the model did not, against the write tools the
 * model used that the recording did not. One pair per (missing, extra); a missing tool with no extra one pairs with
 * "(nothing)", an extra write where none was expected pairs with "(none)".
 */
export function substitutions(results: readonly TaskResult[], expected: ReadonlyMap<string, readonly string[]>): Substitution[] {
  const pairs = new Map<string, Substitution>();
  const add = (exp: string, used: string, task: string): void => {
    const key = `${exp}\u0000${used}`;
    const s = pairs.get(key) ?? { expected: exp, used, count: 0, tasks: [] };
    s.count++;
    if (!s.tasks.includes(task)) s.tasks.push(task);
    pairs.set(key, s);
  };
  for (const r of results) {
    if (!r.ran) continue;
    const exp = new Set((expected.get(r.id) ?? []).filter((t) => !READ_TOOLS.has(t)));
    const used = new Set(r.calls.map((c) => c.name).filter((t) => !READ_TOOLS.has(t)));
    const missing = [...exp].filter((t) => !used.has(t));
    const extra = [...used].filter((t) => !exp.has(t));
    for (const m of missing) {
      if (extra.length === 0) add(m, '(nothing)', r.id);
      else for (const e of extra) add(m, e, r.id);
    }
    if (missing.length === 0) for (const e of extra) add(exp.size === 0 ? '(none)' : '(in addition)', e, r.id);
  }
  return [...pairs.values()].sort((a, b) => b.count - a.count || a.expected.localeCompare(b.expected) || a.used.localeCompare(b.used));
}

const pct = (n: number): string => `${(n * 100).toFixed(0)} %`;
const usd = (n: number): string => `$${n.toFixed(n < 1 ? 3 : 2)}`;
const short = (t: string): string => t.replace(/^studio_/, '');
const cell = (s: string): string => s.replace(/\|/g, '\\|').replace(/\s+/g, ' ');

export function markdown(run: RunFile): string {
  const s = run.summary;
  const lines: string[] = [];
  lines.push(`# Eval run: ${run.runner}, ${run.model}`, '');
  lines.push(`${run.startedAt} → ${run.finishedAt} · ${s.ran} of ${s.tasks} tasks ran${run.stoppedEarly ? ` · **${run.stoppedEarly}**` : ''}`, '');
  lines.push('| | |', '|---|---|');
  lines.push(`| passed | **${s.passed} / ${s.ran} (${pct(s.passRate)})** |`);
  for (const [kind, k] of Object.entries(s.byKind)) lines.push(`| ${kind} | ${k.passed} / ${k.ran} |`);
  lines.push(`| tool calls per task (median) | ${s.medianCalls} (writes and previews: ${s.medianWrites}) |`);
  lines.push(`| refused tool calls | ${s.refusedCalls} |`);
  lines.push(`| tokens in / out | ${s.tokens.input.toLocaleString('en-US')} / ${s.tokens.output.toLocaleString('en-US')} |`);
  lines.push(`| cache read / write | ${s.tokens.cacheRead.toLocaleString('en-US')} / ${s.tokens.cacheWrite.toLocaleString('en-US')} |`);
  lines.push(`| price, all tasks | ${usd(s.costUsd)} (median ${usd(s.medianCostUsd)} per task) |`);
  lines.push(`| time per task (median) | ${(s.medianMs / 1000).toFixed(1)} s |`, '');

  lines.push('## Tasks', '', '| task | kind | film | pass | calls | price | s | why |', '|---|---|---|---|---|---|---|---|');
  for (const r of run.tasks) {
    const why = !r.ran ? r.reason : r.pass ? '' : r.reason;
    lines.push(`| ${r.id} | ${r.kind} | ${r.film} | ${!r.ran ? '–' : r.pass ? 'yes' : '**no**'} | ${r.calls.map((c) => `${short(c.name)}${c.ok === false ? '✗' : ''}`).join(' ') || '–'} | ${r.costUsd === null ? '–' : usd(r.costUsd)} | ${(r.ms / 1000).toFixed(0)} | ${cell(why).slice(0, 220)} |`);
  }
  lines.push('');

  lines.push('## Which tool stood in for which', '', 'Write tools only. "(nothing)": the recorded answer wrote with it and the model wrote nothing in its place; "(none)": the task wanted no write at all; "(in addition)": the model used every tool of the recorded answer and this one too.', '');
  if (run.substitutions.length === 0) lines.push('Every task used the write tools of its recorded answer.');
  else {
    lines.push('| expected | used instead | times | tasks |', '|---|---|---|---|');
    for (const x of run.substitutions) lines.push(`| ${short(x.expected)} | ${short(x.used)} | ${x.count} | ${x.tasks.join(', ')} |`);
  }
  lines.push('');
  return `${lines.join('\n')}\n`;
}
