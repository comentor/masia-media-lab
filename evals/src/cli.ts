/**
 * pnpm --filter @masia-media-lab/evals eval -- --runner <fake|claude-cli|api> [--only id,id] [--jobs n] [--model name]
 *                                               [--timeout s] [--work dir] [--out dir]
 * pnpm --filter @masia-media-lab/evals eval -- --report runs/<dir>      (rewrite summary.md from its results.json)
 *
 * Writes runs/<time>-<runner>/results.json and summary.md. The recorded runner (`fake`) is the CI check: it exits 1 when
 * any task fails. A live run exits 0 whatever the model did: its failures are the result.
 */
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { DEFAULT_MODEL } from '@masia-media-lab/editor/src/llm/loop.ts';
import { provenance as runProvenance, type Provenance } from './provenance.ts';
import { markdown, substitutions, summarize, type RunFile } from './report.ts';
import { runAll, writeJson, type TaskResult } from './run.ts';
import { apiEvalRunner } from './runners/api.ts';
import { claudeCliRunner } from './runners/claude-cli.ts';
import { fakeRunner } from './runners/fake.ts';
import { RUNNERS, type EvalRunner, type RunnerName } from './runners/types.ts';
import { loadRecording, loadTasks, PACKAGE_DIR, recordedTools, TASKS_DIR } from './tasks.ts';

function parseArgs(argv: string[]): Map<string, string> {
  const args = argv[0] === '--' ? argv.slice(1) : argv;
  const out = new Map<string, string>();
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (!a.startsWith('--')) throw new Error(`Unexpected argument "${a}".`);
    const next = args[i + 1];
    if (next === undefined || next.startsWith('--')) out.set(a.slice(2), 'true');
    else {
      out.set(a.slice(2), next);
      i++;
    }
  }
  return out;
}

function stamp(d: Date): string {
  return d.toISOString().replace(/[:]/g, '').replace(/\.\d+Z$/, 'Z');
}

async function expectedTools(ids: readonly string[]): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  for (const id of ids) out.set(id, recordedTools(await loadRecording(id)));
  return out;
}

export async function buildRunFile(runner: EvalRunner, results: TaskResult[], startedAt: Date, finishedAt: Date, stoppedEarly: string | null, provenance?: Provenance): Promise<RunFile> {
  const models = [...new Set(results.filter((r) => r.ran).map((r) => r.model))];
  return {
    runner: runner.name,
    model: models.length > 0 ? models.join(', ') : runner.model,
    startedAt: startedAt.toISOString(),
    finishedAt: finishedAt.toISOString(),
    stoppedEarly,
    ...(provenance ? { provenance } : {}),
    summary: summarize(results),
    substitutions: substitutions(results, await expectedTools(results.map((r) => r.id))),
    tasks: results,
  };
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));

  const report = args.get('report');
  if (report) {
    const dir = resolve(PACKAGE_DIR, report);
    const run = JSON.parse(await readFile(join(dir, 'results.json'), 'utf8')) as RunFile;
    run.summary = summarize(run.tasks);
    run.substitutions = substitutions(run.tasks, await expectedTools(run.tasks.map((t) => t.id)));
    await writeJson(join(dir, 'results.json'), run);
    await writeFile(join(dir, 'summary.md'), markdown(run));
    console.log(`wrote ${join(dir, 'summary.md')}`);
    return;
  }

  const name = (args.get('runner') ?? 'fake') as RunnerName;
  if (!RUNNERS.includes(name)) throw new Error(`--runner is one of ${RUNNERS.join(', ')}.`);
  const model = args.get('model') ?? DEFAULT_MODEL;
  const timeoutMs = Number(args.get('timeout') ?? 300) * 1000;
  const only = args.get('only')?.split(',').map((s) => s.trim()).filter(Boolean);
  const jobs = Number(args.get('jobs') ?? 1);

  if (name === 'claude-cli') process.env['MML_FOOTAGE'] = 'off'; // the MCP server must not look for the published cut
  const runner: EvalRunner = name === 'fake' ? fakeRunner() : name === 'api' ? apiEvalRunner(model) : claudeCliRunner({ model, timeoutMs });

  const tasks = await loadTasks(only);
  const startedAt = new Date();
  const id = `${stamp(startedAt)}-${name}`;
  const workDir = resolve(args.get('work') ?? join(PACKAGE_DIR, '.work'), id);
  const outDir = resolve(args.get('out') ?? join(PACKAGE_DIR, 'runs', id));
  // taken before the run writes anything, over the whole task set (not only --only)
  const provenance = await runProvenance({ tasksDir: TASKS_DIR, films: (await loadTasks()).map((t) => t.film), outputDirs: [outDir, workDir], cwd: PACKAGE_DIR });
  console.log(`${tasks.length} task(s), runner ${name}${name === 'fake' ? '' : `, model ${model}`}; films in ${workDir}`);

  const { results, stoppedEarly } = await runAll({
    runner,
    tasks,
    workDir,
    jobs,
    onTask: (r, i, n) => {
      const mark = r.pass ? 'pass' : 'FAIL';
      const cost = r.costUsd === null ? '' : ` $${r.costUsd.toFixed(3)}`;
      console.log(`[${String(i).padStart(2)}/${n}] ${mark} ${r.id} · ${r.calls.length} call(s) · ${(r.ms / 1000).toFixed(1)} s${cost}${r.pass ? '' : `\n        ${r.reason}`}`);
    },
  });

  const run = await buildRunFile(runner, results, startedAt, new Date(), stoppedEarly, provenance);
  await mkdir(outDir, { recursive: true });
  await writeJson(join(outDir, 'results.json'), run);
  await writeFile(join(outDir, 'summary.md'), markdown(run));
  const s = run.summary;
  console.log(`\n${s.passed}/${s.ran} passed (${(s.passRate * 100).toFixed(0)} %)${stoppedEarly ? ` · ${stoppedEarly}` : ''} · median ${s.medianCalls} call(s) · $${s.costUsd.toFixed(3)} · ${outDir}`);
  if (name === 'fake' && s.passed !== s.tasks) process.exitCode = 1;
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
});
