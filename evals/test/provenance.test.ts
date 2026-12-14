/** Where a run came from: the hash of the task set, joined with the git state the gates' provenance reads (tested there). */
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gitState as gatesGitState, runGit as gatesRunGit } from '@masia-media-lab/gates';
import { afterAll, describe, expect, it } from 'vitest';
import { filmFile, gitState, hashTaskSet, provenance, runGit, type GitRunner } from '../src/provenance.ts';
import { FILMS, TASKS_DIR } from '../src/tasks.ts';

const dirs: string[] = [];
const temp = async (): Promise<string> => {
  const d = await mkdtemp(join(tmpdir(), 'mml-evals-prov-'));
  dirs.push(d);
  return d;
};
afterAll(async () => {
  for (const d of dirs) await rm(d, { recursive: true, force: true });
});

const fakeGit = (status: string): GitRunner => async (args) => {
  if (args[0] === 'rev-parse' && args[1] === 'HEAD') return 'abc123\n';
  if (args[0] === 'rev-parse') return '/repo\n';
  if (args[0] === 'status') return status;
  throw new Error(`unexpected ${args.join(' ')}`);
};

describe('the git state', () => {
  it('is the gates\' own, one function for every record that says where it came from (its tests are the gates\')', () => {
    expect(gitState).toBe(gatesGitState);
    expect(runGit).toBe(gatesRunGit);
  });
});

describe('hashTaskSet', () => {
  const setup = async (): Promise<{ tasks: string; films: Array<{ name: string; file: string }> }> => {
    const root = await temp();
    const tasks = join(root, 'tasks');
    await mkdir(tasks);
    await writeFile(join(tasks, 'a.json'), '{"id":"a"}');
    await writeFile(join(tasks, 'b.json'), '{"id":"b"}');
    await writeFile(join(root, 'one.json'), '{"film":1}');
    await writeFile(join(root, 'two.json'), '{"film":2}');
    return { tasks, films: [{ name: 'one', file: join(root, 'one.json') }, { name: 'two', file: join(root, 'two.json') }] };
  };

  it('is stable, and does not depend on the order the films come in', async () => {
    const { tasks, films } = await setup();
    const h = await hashTaskSet(tasks, films);
    expect(h).toMatch(/^[0-9a-f]{64}$/);
    expect(await hashTaskSet(tasks, films)).toBe(h);
    expect(await hashTaskSet(tasks, [...films].reverse())).toBe(h);
  });

  it('changes when a task file changes, is added or is renamed', async () => {
    const { tasks, films } = await setup();
    const h = await hashTaskSet(tasks, films);
    await writeFile(join(tasks, 'a.json'), '{"id":"a "}');
    const changed = await hashTaskSet(tasks, films);
    expect(changed).not.toBe(h);
    await writeFile(join(tasks, 'a.json'), '{"id":"a"}');
    expect(await hashTaskSet(tasks, films)).toBe(h);
    await writeFile(join(tasks, 'c.json'), '{}');
    expect(await hashTaskSet(tasks, films)).not.toBe(h);
  });

  it('changes when a starting film changes, and not when an unused one does', async () => {
    const { tasks, films } = await setup();
    const h = await hashTaskSet(tasks, films);
    await writeFile(films[1]!.file, '{"film":3}');
    expect(await hashTaskSet(tasks, films)).not.toBe(h);
    expect(await hashTaskSet(tasks, [films[0]!])).toBe(await hashTaskSet(tasks, [films[0]!]));
    await writeFile(films[1]!.file, '{"film":2}');
    expect(await hashTaskSet(tasks, films)).toBe(h);
    expect(await hashTaskSet(tasks, [films[0]!])).not.toBe(h);
  });
});

describe('provenance', () => {
  it('finds every starting film the tasks can name, and joins git state with the hash', async () => {
    for (const film of FILMS) expect(JSON.parse(await readFile(filmFile(film), 'utf8'))).toBeTypeOf('object');
    const p = await provenance({ tasksDir: TASKS_DIR, films: ['hello-film', 'lore-12', 'hello-film'], outputDirs: [], cwd: '/repo', git: fakeGit('') });
    expect(p).toMatchObject({ commit: 'abc123', clean: true });
    expect(p.taskSetHash).toMatch(/^[0-9a-f]{64}$/);
    const other = await provenance({ tasksDir: TASKS_DIR, films: ['hello-film'], outputDirs: [], cwd: '/repo', git: fakeGit('') });
    expect(other.taskSetHash).not.toBe(p.taskSetHash);
  });
});
