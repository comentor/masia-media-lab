import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { hostname } from 'node:os';
import { readdir, readFile, rm, utimes, writeFile } from 'node:fs/promises';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { StoreBusyError } from '../src/film-store.ts';
import { JsonFileStore } from '../src/json-file-store.ts';
import { bench, film, type Bench } from './helpers';

/**
 * Who holds the lock file, and what may be done with it. The lock names its owner; a lock is taken over when its owner is gone and
 * not before; a release deletes only a lock that is still its own. Two moments inside the store are made visible to the tests:
 * the change-log append (inside the critical section) and the lock file's `stat` (between judging a lock and removing it).
 */
const hooks = vi.hoisted(() => ({
  inCritical: undefined as undefined | ((path: string) => Promise<void>),
  afterLockStat: undefined as undefined | (() => Promise<void>),
}));

vi.mock('node:fs/promises', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:fs/promises')>();
  return {
    ...real,
    appendFile: async (path: Parameters<typeof real.appendFile>[0], ...rest: unknown[]) => {
      await hooks.inCritical?.(String(path));
      return (real.appendFile as (...a: unknown[]) => ReturnType<typeof real.appendFile>)(path, ...rest);
    },
    stat: async (path: Parameters<typeof real.stat>[0], ...rest: unknown[]) => {
      const answer = await (real.stat as (...a: unknown[]) => ReturnType<typeof real.stat>)(path, ...rest);
      if (String(path).endsWith('.lock')) await hooks.afterLockStat?.();
      return answer;
    },
  };
});

let b: Bench;
let lock: string;
const children: ChildProcess[] = [];
beforeEach(async () => {
  b = await bench();
  lock = `${b.store.path}.lock`;
  hooks.inCritical = undefined;
  hooks.afterLockStat = undefined;
});
afterEach(async () => {
  hooks.inCritical = undefined;
  hooks.afterLockStat = undefined;
  vi.useRealTimers();
  for (const c of children.splice(0)) c.kill();
  await rm(b.dir, { recursive: true, force: true });
});

const entry = (id: string) => ({
  id, at: '2026-01-01T00:00:00Z', actor: 'test', tool: 't', args: {}, mode: 'read' as const, message: id,
  version: { from: 0, to: 0 }, changes: [], truncated: 0,
});
const bump = (spec: ReturnType<typeof film>, title: string) => ({ ...spec, title, draft: { version: spec.draft.version + 1 } });
const ago = async (file: string, ms: number): Promise<void> => {
  const when = new Date(Date.now() - ms);
  await utimes(file, when, when);
};
/** A lock as this code writes it. */
const lockBody = (o: { pid: number; host?: string; token?: string }): string =>
  JSON.stringify({ pid: o.pid, host: o.host ?? hostname(), token: o.token ?? 'someone-elses-token', at: '2026-01-01T00:00:00.000Z' });

/** The id of a process that has just ended: nothing answers to it now. */
function deadPid(): number {
  const r = spawnSync(process.execPath, ['-e', 'process.stdout.write(String(process.pid))'], { encoding: 'utf8' });
  return Number(r.stdout);
}
/** A process that stays alive until the test ends. */
async function livePid(): Promise<number> {
  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
  children.push(child);
  await new Promise<void>((resolve, reject) => {
    child.once('spawn', () => resolve());
    child.once('error', reject);
  });
  return child.pid!;
}
/** Run `work` with the clock moving by itself from pause to pause, so the lock's four seconds of waiting cost nothing. */
async function inFakeTime(work: Promise<unknown>): Promise<unknown> {
  vi.useFakeTimers({ toFake: ['setTimeout', 'Date'] });
  let outcome: unknown;
  let settled = false;
  void work.then(
    (value) => ((outcome = value), (settled = true)),
    (err) => ((outcome = err), (settled = true)),
  );
  const started = performance.now();
  while (!settled && performance.now() - started < 15_000) {
    if (vi.getTimerCount() > 0) await vi.advanceTimersToNextTimerAsync();
    else await new Promise((resolve) => setImmediate(resolve));
  }
  vi.useRealTimers();
  return settled ? outcome : new Error('the call did not finish in 15 s of real time');
}
const lockFiles = async (): Promise<string[]> => (await readdir(b.dir)).filter((n) => n.endsWith('.lock'));
const leftovers = async (): Promise<string[]> => (await readdir(b.dir)).filter((n) => n.endsWith('.stale'));

describe('a release deletes only the lock it took', () => {
  it('leaves a lock that another writer has taken over in the meantime', async () => {
    const theirs = lockBody({ pid: process.pid, token: 'the-writer-that-took-over' });
    hooks.inCritical = async () => {
      // while this writer is still working, its lock looked abandoned to another one, which replaced it with its own
      await rm(lock);
      await writeFile(lock, theirs);
    };
    await b.store.appendLog(entry('slow one'));
    expect(await readFile(lock, 'utf8')).toBe(theirs);
  });

  it('does not fail when its lock is already gone, and leaves a lock somebody wrote after it', async () => {
    hooks.inCritical = async () => rm(lock);
    await b.store.appendLog(entry('lock vanished'));
    expect(await lockFiles()).toEqual([]);
    expect((await b.store.readLog()).map((e) => e.id)).toEqual(['lock vanished']);
  });

  it('still removes its own lock after a normal write and after a failed one', async () => {
    const before = (await b.store.read()).spec;
    await b.store.write(bump(before, 'fine'), 0);
    expect(await lockFiles()).toEqual([]);
    await expect(b.store.write(bump(before, 'stale'), 0)).rejects.toThrow();
    expect(await lockFiles()).toEqual([]);
  });

  it('writes its owner into the lock while it holds it', async () => {
    let seen = '';
    hooks.inCritical = async () => {
      seen = await readFile(lock, 'utf8');
    };
    await b.store.appendLog(entry('who holds it'));
    expect(JSON.parse(seen)).toMatchObject({ pid: process.pid, host: hostname() });
    expect(JSON.parse(seen).token).toEqual(expect.any(String));
  });
});

describe('a lock is taken over when its owner is gone, and not otherwise', () => {
  it('takes the lock of a dead writer on this machine at once, however recent it is', async () => {
    await writeFile(lock, lockBody({ pid: deadPid() }));
    const before = (await b.store.read()).spec;
    await b.store.write(bump(before, 'after the crash'), 0);
    expect((await b.store.read()).spec.title).toBe('after the crash');
    expect(await lockFiles()).toEqual([]);
    expect(await leftovers()).toEqual([]);
  });

  it('takes a lock that names this process but a writer it is not running (a restart that got the same id)', async () => {
    await writeFile(lock, lockBody({ pid: process.pid, token: 'from-before-the-restart' }));
    const before = (await b.store.read()).spec;
    await b.store.write(bump(before, 'new life'), 0);
    expect((await b.store.read()).spec.title).toBe('new life');
  });

  it('never takes the lock of a writer that is still running, however old the file looks', async () => {
    await writeFile(lock, lockBody({ pid: await livePid() }));
    await ago(lock, 60_000);
    const before = (await b.store.read()).spec;
    const outcome = await inFakeTime(b.store.write(bump(before, 'never'), 0));
    expect(outcome).toBeInstanceOf(StoreBusyError);
    expect(JSON.parse(await readFile(lock, 'utf8')).token).toBe('someone-elses-token');
    expect((await b.store.read()).spec.title).not.toBe('never');
  });

  it('takes the lock of a live process once it is older than any write can take (its id was reused)', async () => {
    await writeFile(lock, lockBody({ pid: await livePid() }));
    await ago(lock, 10 * 60_000);
    const before = (await b.store.read()).spec;
    await b.store.write(bump(before, 'id reused'), 0);
    expect((await b.store.read()).spec.title).toBe('id reused');
  });

  it('judges the lock of another machine by its age only: a recent one is waited on, an old one taken', async () => {
    await writeFile(lock, lockBody({ pid: deadPid(), host: `${hostname()}-elsewhere` }));
    const before = (await b.store.read()).spec;
    expect(await inFakeTime(b.store.write(bump(before, 'never'), 0))).toBeInstanceOf(StoreBusyError);
    await ago(lock, 60_000);
    await b.store.write(bump(before, 'their writer is long gone'), 0);
    expect((await b.store.read()).spec.title).toBe('their writer is long gone');
  });

  it('waits for a lock that is still being written (no owner in it yet) and takes it only when it is old', async () => {
    await writeFile(lock, '');
    const before = (await b.store.read()).spec;
    expect(await inFakeTime(b.store.write(bump(before, 'never'), 0))).toBeInstanceOf(StoreBusyError);
    await ago(lock, 60_000);
    await b.store.write(bump(before, 'unfinished lock expired'), 0);
    expect((await b.store.read()).spec.title).toBe('unfinished lock expired');
  });

  it('two writers that both see the same dead lock do not both take the lock', async () => {
    await writeFile(lock, lockBody({ pid: deadPid() }));
    await ago(lock, 60_000); // old to every version of the rules
    const slow = new JsonFileStore(b.store.path);
    const quick = new JsonFileStore(b.store.path);

    let inside = 0;
    let most = 0;
    let quickHolds!: () => void;
    const quickIsIn = new Promise<void>((resolve) => (quickHolds = resolve));
    let slowLooked = false;
    hooks.afterLockStat = async () => {
      if (slowLooked) return;
      slowLooked = true;
      await quickIsIn; // the first to look at the dead lock is held back until the other has taken it and is working
    };
    hooks.inCritical = async () => {
      inside += 1;
      most = Math.max(most, inside);
      quickHolds();
      await new Promise((resolve) => setTimeout(resolve, 200)); // long enough for the other to try to get in
      inside -= 1;
    };

    const first = slow.appendLog(entry('looked first'));
    // let `slow` reach its stat and stop there before `quick` starts
    while (!slowLooked) await new Promise((resolve) => setTimeout(resolve, 5));
    const second = quick.appendLog(entry('came second'));
    await Promise.all([first, second]);

    expect(most).toBe(1);
    expect((await b.store.readLog()).map((e) => e.id).sort()).toEqual(['came second', 'looked first']);
    expect(await lockFiles()).toEqual([]);
    expect(await leftovers()).toEqual([]);
  });
});
