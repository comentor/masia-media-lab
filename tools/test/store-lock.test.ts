import { readdir, rm, utimes, writeFile } from 'node:fs/promises';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { StoreBusyError } from '../src/film-store.ts';
import { JsonFileStore } from '../src/json-file-store.ts';
import { bench, film, type Bench } from './helpers';

/**
 * Windows answers EPERM / EBUSY / EACCES for a lock file another process is just creating, deleting or scanning: it is
 * "busy", not an error. The real thing cannot be made to happen on demand, so `open` and `unlink` of a `.lock` path are faked.
 */
const fault = vi.hoisted(() => ({
  open: { code: 'EPERM', pattern: (_n: number): boolean => false },
  unlink: { code: 'EPERM', pattern: (_n: number): boolean => false },
  openCalls: 0,
  unlinkCalls: 0,
}));

vi.mock('node:fs/promises', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:fs/promises')>();
  const fail = (code: string): never => {
    throw Object.assign(new Error(`${code}: operation not permitted (faked)`), { code });
  };
  return {
    ...real,
    open: async (path: Parameters<typeof real.open>[0], ...rest: unknown[]) => {
      if (String(path).endsWith('.lock') && fault.open.pattern(fault.openCalls++)) fail(fault.open.code);
      return (real.open as (...a: unknown[]) => ReturnType<typeof real.open>)(path, ...rest);
    },
    unlink: async (path: Parameters<typeof real.unlink>[0]) => {
      if (String(path).endsWith('.lock') && fault.unlink.pattern(fault.unlinkCalls++)) fail(fault.unlink.code);
      return real.unlink(path);
    },
    // taking over a dead writer's lock moves it aside before it is deleted: a lock that cannot be removed cannot be moved either
    rename: async (from: Parameters<typeof real.rename>[0], to: Parameters<typeof real.rename>[1]) => {
      if (String(from).endsWith('.lock') && fault.unlink.pattern(fault.unlinkCalls++)) fail(fault.unlink.code);
      return real.rename(from, to);
    },
  };
});

let b: Bench;
beforeEach(async () => {
  b = await bench();
  fault.open.code = 'EPERM';
  fault.unlink.code = 'EPERM';
  fault.openCalls = 0;
  fault.unlinkCalls = 0;
});
afterEach(async () => {
  fault.open.pattern = () => false;
  fault.unlink.pattern = () => false;
  vi.useRealTimers();
  await rm(b.dir, { recursive: true, force: true });
});

const bump = (spec: ReturnType<typeof film>, title: string) => ({ ...spec, title, draft: { version: spec.draft.version + 1 } });
const entry = (id: string) => ({
  id, at: '2026-01-01T00:00:00Z', actor: 'test', tool: 't', args: {}, mode: 'read' as const, message: id,
  version: { from: 0, to: 0 }, changes: [], truncated: 0,
});
/** Wait for \`work\` with the clock moving by itself: the pauses of the lock are fake time, its file system is not. Resolves with the value or the error. */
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
    // the clock moves only to the next pause the code asked for, so every pause is kept however slow the disk is
    if (vi.getTimerCount() > 0) await vi.advanceTimersToNextTimerAsync();
    else await new Promise((resolve) => setImmediate(resolve));
  }
  vi.useRealTimers();
  return settled ? outcome : new Error('the call did not finish in 15 s of real time');
}
const lockFiles = async (): Promise<string[]> => (await readdir(b.dir)).filter((n) => n.endsWith('.lock'));

describe('the lock file on a system that answers "busy" with EPERM, EBUSY or EACCES', () => {
  it.each(['EPERM', 'EBUSY', 'EACCES'])('keeps trying when taking the lock answers %s for a moment', async (code) => {
    fault.open.code = code;
    fault.open.pattern = (n) => n < 3;
    const before = (await b.store.read()).spec;
    await b.store.write(bump(before, 'after the lock was busy'), 0);
    expect((await b.store.read()).spec.title).toBe('after the lock was busy');
    expect(fault.openCalls).toBeGreaterThan(3);
    expect(await lockFiles()).toEqual([]);
  });

  it('does not lose a change-log line to a lock that was busy for a moment', async () => {
    fault.open.pattern = (n) => n % 3 === 0;
    const other = new JsonFileStore(b.store.path);
    const writers = [b.store, other];
    await Promise.all(Array.from({ length: 12 }, (_, i) => writers[i % 2]!.appendLog(entry(`line-${i}`))));
    const ids = (await b.store.readLog(100)).map((e) => e.id).sort();
    expect(ids).toEqual(Array.from({ length: 12 }, (_, i) => `line-${i}`).sort());
  });

  it('a lock that stays refused ends as StoreBusyError once the waiting time is up, and says why', async () => {
    fault.open.code = 'EACCES';
    fault.open.pattern = () => true;
    const before = (await b.store.read()).spec;
    const outcome = await inFakeTime(b.store.write(bump(before, 'never'), 0));
    expect(outcome).toBeInstanceOf(StoreBusyError);
    expect((outcome as StoreBusyError).cause).toMatchObject({ code: 'EACCES' });
    expect((await b.store.read()).spec.title).not.toBe('never');
  });

  it('a stale lock that cannot be deleted is waited on with growing pauses, then StoreBusyError, not a busy loop', async () => {
    const lock = `${b.store.path}.lock`;
    await writeFile(lock, '99999');
    const old = new Date(Date.now() - 60_000);
    await utimes(lock, old, old);
    fault.unlink.pattern = () => true;
    const before = (await b.store.read()).spec;
    const outcome = await inFakeTime(b.store.write(bump(before, 'never'), 0));
    expect(outcome).toBeInstanceOf(StoreBusyError);
    // one try per pause: a few dozen in the four seconds, not as many as the disk can answer
    expect(fault.unlinkCalls).toBeLessThan(60);
    expect(fault.unlinkCalls).toBeGreaterThan(1);
  });

  it('removes its lock even when the first tries to delete it are refused', async () => {
    fault.unlink.pattern = (n) => n < 2;
    const before = (await b.store.read()).spec;
    await b.store.write(bump(before, 'then release'), 0);
    expect(await lockFiles()).toEqual([]);
  });
});
