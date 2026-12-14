/** Where a measurement came from: the git state (with an injected runner and a real temp repo), the thresholds' hash, the platform. */
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it, onTestFinished } from 'vitest';
import { DEFAULTS, gitState, measurementProvenance, platformOf, runGit, thresholdsHash, type GitRunner, type Thresholds } from '../src/index.ts';

const dirs: string[] = [];
const temp = async (): Promise<string> => {
  const d = await mkdtemp(join(tmpdir(), 'mml-gates-prov-'));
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
    // a temp folder on a file system that records no owner (FAT, exFAT, some network drives) is one git refuses as "dubious
    // ownership": trust every folder for this test's git, and the provenance's own git, which inherits the environment
    const before = { count: process.env['GIT_CONFIG_COUNT'], key: process.env['GIT_CONFIG_KEY_0'], value: process.env['GIT_CONFIG_VALUE_0'] };
    Object.assign(process.env, { GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'safe.directory', GIT_CONFIG_VALUE_0: '*' });
    onTestFinished(() => {
      for (const [name, value] of [['GIT_CONFIG_COUNT', before.count], ['GIT_CONFIG_KEY_0', before.key], ['GIT_CONFIG_VALUE_0', before.value]] as const) {
        if (value === undefined) delete process.env[name];
        else process.env[name] = value;
      }
    });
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

describe('thresholdsHash', () => {
  it('is a sha256 of the defaults when given nothing, and the same every time', () => {
    expect(thresholdsHash()).toMatch(/^[0-9a-f]{64}$/);
    expect(thresholdsHash()).toBe(thresholdsHash(DEFAULTS));
    expect(thresholdsHash({ ...DEFAULTS })).toBe(thresholdsHash());
  });

  it('does not depend on the order the fields are written in', () => {
    const reversed = Object.fromEntries(Object.entries(DEFAULTS).reverse()) as unknown as Thresholds;
    expect(Object.keys(reversed)[0]).not.toBe(Object.keys(DEFAULTS)[0]);
    expect(thresholdsHash(reversed)).toBe(thresholdsHash());
  });

  it('changes when one number changes', () => {
    expect(thresholdsHash({ ...DEFAULTS, shapeCorrMin: 0.6 })).not.toBe(thresholdsHash());
    expect(thresholdsHash({ ...DEFAULTS, shapeOwnMargin: DEFAULTS.shapeOwnMargin + 0.01 })).not.toBe(thresholdsHash());
  });
});

describe('measurementProvenance', () => {
  it('joins the git state, the thresholds\' hash and the platform', async () => {
    const p = await measurementProvenance({ cwd: '/repo/neural', git: fakeGit(''), platform: { os: 'testos 1', arch: 'x64', node: 'v0.0.0' } });
    expect(p).toEqual({ commit: 'abc123', clean: true, thresholdsHash: thresholdsHash(), platform: { os: 'testos 1', arch: 'x64', node: 'v0.0.0' } });
  });

  it('hashes the thresholds it is given, ignores untracked files under the output folders, and names this machine when no platform is given', async () => {
    const p = await measurementProvenance({
      cwd: '/repo/neural',
      git: fakeGit('?? neural/out/a.png\n'),
      outputDirs: ['/repo/neural/out'],
      thresholds: { ...DEFAULTS, shapeCorrMin: 0.5 },
    });
    expect(p.clean).toBe(true);
    expect(p.thresholdsHash).toBe(thresholdsHash({ ...DEFAULTS, shapeCorrMin: 0.5 }));
    expect(p.thresholdsHash).not.toBe(thresholdsHash());
    expect(p.platform).toEqual(platformOf());
    expect(p.platform.node).toBe(process.version);
  });

  it('keeps the git note, and still the hash and the platform, where there is no git', async () => {
    const p = await measurementProvenance({ cwd: await temp(), git: runGit });
    expect(p).toMatchObject({ commit: null, clean: null, thresholdsHash: thresholdsHash() });
    expect(p.gitNote).toMatch(/^git unavailable: /);
  });
});
