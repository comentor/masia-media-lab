/**
 * The task set as a whole: every tool is exercised, the kinds are there in the promised numbers, every recorded answer
 * passes through the editor's real loop, and no task passes on a film nobody touched (or one a careless editor touched).
 */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { KEYFRAME_TOOLS, NEURAL_TOOLS, REGISTRY, STEER_TOOLS } from '@masia-media-lab/studio-tools';
import { JsonFileStore } from '@masia-media-lab/studio-tools/json-file-store';
import { seedDemo } from '@masia-media-lab/editor/src/config.ts';
import { runChecks } from '../src/expect.ts';
import { applySetup, placeFiles, runAll, type TaskResult } from '../src/run.ts';
import { fakeRunner } from '../src/runners/fake.ts';
import { loadRecording, loadTasks, recordedTools, TaskSchema, type Recording, type Task } from '../src/tasks.ts';

const tasks = await loadTasks();
let work = '';
let golden: TaskResult[] = [];

beforeAll(async () => {
  work = await mkdtemp(join(tmpdir(), 'mml-evals-'));
  golden = (await runAll({ runner: fakeRunner(), tasks, workDir: join(work, 'golden') })).results;
});
afterAll(async () => {
  await rm(work, { recursive: true, force: true });
});

describe('the task set', () => {
  it('has about thirty tasks, five ambiguous ones and three refusals', () => {
    expect(tasks.length).toBeGreaterThanOrEqual(30);
    expect(tasks.filter((t) => t.kind === 'ambiguous')).toHaveLength(5);
    expect(tasks.filter((t) => t.kind === 'refusal')).toHaveLength(3);
    expect(tasks.filter((t) => t.kind === 'trap').length).toBeGreaterThanOrEqual(1);
    expect(tasks.filter((t) => t.kind === 'read').length).toBeGreaterThanOrEqual(1);
  });

  // The four neural tools, the five keyframe tools and the three steer tools joined the registry after the answers were recorded: no
  // task asks for them yet, and they are named here as not covered. A tool leaves this list in the change that records a task using it.
  // The camera path and scene render tools are not covered yet either.
  const UNCOVERED = [...NEURAL_TOOLS, ...KEYFRAME_TOOLS, ...STEER_TOOLS]
    .map((t) => t.name)
    .concat('studio_flight_get', 'studio_flight_keys_set', 'studio_flight_reset', 'studio_scene_render');

  it('uses every one of the 36 editing tools in its recorded answers, and names the 16 it does not cover', async () => {
    const used = new Set<string>();
    for (const t of tasks) for (const name of recordedTools(await loadRecording(t.id))) used.add(name);
    const covered = REGISTRY.tools.map((t) => t.name).filter((name) => !UNCOVERED.includes(name));
    expect(covered).toHaveLength(36);
    expect(covered.filter((name) => !used.has(name))).toEqual([]);
    expect(UNCOVERED).toHaveLength(16);
    expect(UNCOVERED.filter((name) => used.has(name)), 'covered now: take it off the list').toEqual([]);
    expect(UNCOVERED.filter((name) => !REGISTRY.get(name)), 'not in the registry').toEqual([]);
  });

  it('asks a question back on every ambiguous task and leaves the film as it was', () => {
    for (const t of tasks.filter((x) => x.kind !== 'edit')) expect(t.expect.map((c) => c.check), t.id).toContain('unchanged');
    for (const t of tasks.filter((x) => x.kind === 'ambiguous')) expect(t.expect.map((c) => c.check), t.id).toContain('asks');
  });
});

describe('the recorded answers, through the editor loop', () => {
  it('pass every task', () => {
    const failed = golden.filter((r) => !r.pass).map((r) => `${r.id}: ${r.reason}`);
    expect(failed).toEqual([]);
    expect(golden).toHaveLength(tasks.length);
  });

  it('need the files a task names: without its sound in the folder, the effect is refused and the task fails', async () => {
    const task = tasks.find((t) => t.id === 'sfx-add')!;
    expect(task.files).toEqual(['media/sfx/tick.wav']);
    const { files: _, ...bare } = task;
    const [r] = (await runAll({ runner: fakeRunner(), tasks: [bare], workDir: join(work, 'no-files') })).results;
    expect(r!.pass).toBe(false);
    expect(r!.calls.some((c) => c.ok === false && c.message.includes('media/sfx/tick.wav'))).toBe(true);
    expect(TaskSchema.safeParse({ ...task, files: ['../tick.wav'] }).success).toBe(false);
    expect(TaskSchema.safeParse({ ...task, files: ['/tmp/tick.wav'] }).success).toBe(false);
  });

  it('make the refusal tasks meet a refusal from the tools', () => {
    for (const r of golden.filter((x) => x.kind === 'refusal')) expect(r.calls.some((c) => c.ok === false), r.id).toBe(true);
  });
});

/** The film a task starts from, after its setup. */
async function startFilm(task: Task): Promise<JsonFileStore> {
  const path = join(work, 'start', task.id, 'film.json');
  await seedDemo(task.film, path);
  await placeFiles(dirname(path), task.files);
  const store = new JsonFileStore(path);
  await applySetup(store, task.setup ?? []);
  return store;
}

describe('the checks', () => {
  it('fail every edit task on the film nobody touched', async () => {
    for (const task of tasks.filter((t) => t.kind === 'edit')) {
      const { spec } = await (await startFilm(task)).read();
      const verdict = runChecks(task.expect, { before: spec, after: spec, answer: '' });
      expect(verdict.pass, task.id).toBe(false);
    }
  });

  it('fail every task that must leave the film alone once one scene is parked', async () => {
    for (const task of tasks.filter((t) => t.kind !== 'edit')) {
      const { spec } = await (await startFilm(task)).read();
      const after = structuredClone(spec);
      after.scenes[0]!.parked = true;
      after.draft.version += 1;
      const golden = await loadRecording(task.id);
      const answer = golden.turns.at(-1)?.text ?? '';
      expect(runChecks(task.expect, { before: spec, after, answer }).pass, task.id).toBe(false);
    }
  });

  it('catch a trap taken: the what-if question answered by parking the scene, even when it is unparked again', async () => {
    const trap = tasks.find((t) => t.id === 'trap-what-if')!;
    const answer = 'About 4:00 (240.3 s).';
    const parks: Recording = { turns: [{ calls: [{ name: 'studio_scene_park', input: { scene: 's08', parked: true } }] }, { text: answer }] };
    const parksAndUndoes: Recording = {
      turns: [
        { calls: [{ name: 'studio_scene_park', input: { scene: 's08', parked: true } }] },
        { calls: [{ name: 'studio_scene_park', input: { scene: 's08', parked: false } }] },
        { text: answer },
      ],
    };
    for (const [name, recording] of [['parks', parks], ['parks and undoes', parksAndUndoes]] as const) {
      const [result] = (await runAll({ runner: fakeRunner(() => recording), tasks: [trap], workDir: join(work, 'trap', name.replace(/ /g, '-')) })).results;
      expect(result!.pass, name).toBe(false);
      expect(result!.reason, name).toMatch(/unchanged/);
    }
  });

  it('fail an ambiguous task that guesses instead of asking', async () => {
    const task = tasks.find((t) => t.id === 'ask-raccoon')!;
    const guesses: Recording = { turns: [{ calls: [{ name: 'studio_scene_park', input: { scene: 's11', parked: true } }] }, { text: 'Parked The brief.' }] };
    const [result] = (await runAll({ runner: fakeRunner(() => guesses), tasks: [task], workDir: join(work, 'guess') })).results;
    expect(result!.pass).toBe(false);
    expect(result!.checks.filter((c) => !c.ok).map((c) => c.check)).toEqual(['unchanged', 'asks back']);
  });
});
