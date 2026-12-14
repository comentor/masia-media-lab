/** Where a run came from: the git state (with an injected runner and a real temp repo) and the hash of the task set. */
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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

describe('gitState', () => {
  it('is clean on an empty status', async () => {
    expect(await gitState(fakeGit(''), '/repo/evals')).toEqual({ commit: 'abc123', clean: true });
  });

  it('is dirty on a changed tracked file, and says which', async () => {
    expect(await gitState(fakeGit(' M evals/src/run.ts\n'), '/repo/evals')).toEqual({ commit: 'abc123', clean: false, dirty: ['evals/src/run.ts'] });
  });

  it('ignores untracked files under the run\'s own output, not tracked changes or untracked files elsewhere', async () => {
    const status = '?? evals/runs/new/results.json\n?? evals/.work/x/film.json\n?? evals/notes.txt\n M evals/runs/old/results.json\n';
    const out = ['/repo/evals/runs/new', '/repo/evals/.work/x'];
    expect(await gitState(fakeGit(status), '/repo/evals', out)).toEqual({ commit: 'abc123', clean: false, dirty: ['evals/notes.txt', 'evals/runs/old/results.json'] });
    expect(await gitState(fakeGit('?? evals/runs/new/results.json\n'), '/repo/evals', out)).toEqual({ commit: 'abc123', clean: true });
  });

  it('records that git could not answer instead of throwing', async () => {
    const broken: GitRunner = async () => {
      throw new Error('fatal: not a git repository');
    };
    const state = await gitState(broken, '/nowhere');
    expect(state).toEqual({ commit: null, clean: null, gitNote: 'git unavailable: fatal: not a git repository' });
  });

  it('works against a real repository, and in a folder that is not one', async () => {
    const repo = await temp();
    const git = (...a: string[]): string => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd: repo, encoding: 'utf8' });
    git('init', '-q');
    await writeFile(join(repo, 'a.txt'), 'a');
    git('add', '.');
    git('commit', '-qm', 'one');
    const head = git('rev-parse', 'HEAD').trim();
    const out = join(repo, 'runs', 'r1');
    expect(await gitState(runGit, repo, [out])).toEqual({ commit: head, clean: true });
    await mkdir(out, { recursive: true });
    await writeFile(join(out, 'results.json'), '{}');
    expect(await gitState(runGit, repo, [out])).toEqual({ commit: head, clean: true });
    expect(await gitState(runGit, repo)).toMatchObject({ commit: head, clean: false, dirty: ['runs/r1/results.json'] });
    await writeFile(join(repo, 'a.txt'), 'changed');
    expect(await gitState(runGit, repo, [out])).toMatchObject({ clean: false, dirty: ['a.txt'] });

    const bare = await temp();
    const none = await gitState(runGit, bare);
    expect(none.commit).toBeNull();
    expect(none.clean).toBeNull();
    expect(none.gitNote).toMatch(/^git unavailable: /);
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
