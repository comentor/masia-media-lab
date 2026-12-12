import { spawn, spawnSync } from 'node:child_process';
import { readdir, readFile, stat, utimes, writeFile } from 'node:fs/promises';
import { hostname } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { FakeProvider, type FakeOptions } from '../src/providers/fake.ts';
import { StageFailed, type Stage } from '../src/runner.ts';
import { CostCapExceeded, type JobHandle, type JobStatus } from '../src/types.ts';
import type { LogFile } from '../src/log.ts';
import { cleanupTmp, clipStage, openRunner, tmp } from './helpers.ts';

cleanupTmp();

/** A provider that runs `onPoll` before every poll, so a test can hold a run open in the middle of a job. */
class Watched extends FakeProvider {
  private readonly onPoll: () => Promise<void>;
  constructor(onPoll: () => Promise<void>, opts: FakeOptions = {}) {
    super({ usdPerCall: 0, usdPerSecond: 0.2, ...opts });
    this.onPoll = onPoll;
  }
  override async poll(handle: JobHandle): Promise<JobStatus> {
    await this.onPoll();
    return super.poll(handle);
  }
}

/** $1.00 per job (5 s at $0.20/s). */
const dollar = (opts: FakeOptions = {}) => new FakeProvider({ usdPerCall: 0, usdPerSecond: 0.2, ...opts });

const lockPath = (dir: string) => join(dir, 'runner.lock');
const readLock = async (dir: string) => JSON.parse(await readFile(lockPath(dir), 'utf8')) as { pid: number; host: string; token: string; at: string };
const readLog = async (dir: string) => JSON.parse(await readFile(join(dir, 'generation-log.json'), 'utf8')) as LogFile;
const exists = (file: string) => stat(file).then(() => true, () => false);

/** The pid of a process that has just ended: nothing lives under it now. */
function deadPid(): number {
  const ended = spawnSync(process.execPath, ['-e', '']);
  expect(ended.pid).toBeGreaterThan(0);
  return ended.pid;
}

describe('two runners on one run directory', () => {
  it('refuses a second run while the first one lives, and names the owner', async () => {
    const dir = await tmp();
    let reachedPoll!: () => void;
    const midJob = new Promise<void>((r) => (reachedPoll = r));
    let letGo!: () => void;
    const gate = new Promise<void>((r) => (letGo = r));
    const first = await openRunner(dir, new Watched(async () => { reachedPoll(); await gate; }), 10);
    const running = first.run([clipStage('a')]);
    await midJob;

    const intruder = await openRunner(dir, dollar(), 10);
    const err = await intruder.run([clipStage('b')]).catch((e: unknown) => e as Error);
    expect(err).toMatchObject({ name: 'RunnerBusy' });
    expect((err as Error).message).toContain(`pid ${process.pid}`);
    expect((err as Error).message).toContain('runner.lock');

    letGo();
    await running;
    expect(await exists(lockPath(dir))).toBe(false); // the lock goes with the run
    const later = await openRunner(dir, dollar(), 10);
    await later.run([clipStage('b')]); // and the directory is free again
    expect((await readLog(dir)).entries.map((e) => e.id)).toEqual(['a', 'b']);
  });

  it('lets two runs started at once through one at a time, never together', async () => {
    const dir = await tmp();
    await writeFile(lockPath(dir), `${JSON.stringify({ pid: deadPid(), host: hostname(), token: 'left-behind', at: '2026-01-01T00:00:00.000Z' })}\n`);
    let active = 0;
    let most = 0;
    const slow = () => new Watched(async () => {
      active += 1;
      most = Math.max(most, active);
      await new Promise((r) => setTimeout(r, 30));
      active -= 1;
    });
    const a = await openRunner(dir, slow(), 10);
    const b = await openRunner(dir, slow(), 10);
    const results = await Promise.allSettled([a.run([clipStage('a')]), b.run([clipStage('b')])]);
    expect(most).toBe(1);
    expect(results.filter((r) => r.status === 'fulfilled')).not.toHaveLength(0);
    for (const r of results) if (r.status === 'rejected') expect(r.reason).toMatchObject({ name: 'RunnerBusy' });
  });

  it('counts the money another runner spent since this one was opened, and keeps both runners\' log entries', async () => {
    const dir = await tmp();
    const first = await openRunner(dir, dollar(), 3);
    const second = await openRunner(dir, dollar(), 3); // opened before the first spent anything
    await first.run([clipStage('a')]);
    await second.run([clipStage('b')]);
    const log = await readLog(dir);
    expect(log.entries.map((e) => e.id).sort()).toEqual(['a', 'b']); // the second run did not write over the first's entry
    expect(log.totalUsd).toBe(2);
    expect(second.cap.spentUsd).toBe(2);
  });

  it('refuses at the cap a job that only fits if the other runner\'s spending is forgotten', async () => {
    const dir = await tmp();
    const first = await openRunner(dir, dollar(), 1.5);
    const provider = dollar();
    const second = await openRunner(dir, provider, 1.5); // opened while nothing was spent: its own books say $0
    await first.run([clipStage('a')]);
    const err = await second.run([clipStage('b')]).catch((e: unknown) => e as StageFailed);
    expect(err).toBeInstanceOf(StageFailed);
    expect((err as StageFailed).cause).toBeInstanceOf(CostCapExceeded);
    expect(provider.submitted).toHaveLength(0); // never submitted: the cap held across runners
    expect((await readLog(dir)).totalUsd).toBe(1);
  });
});

describe('the lock file of a run directory', () => {
  it('names the owner while the run lives, is released when it fails, and leaves a lock that is not its own', async () => {
    const dir = await tmp();
    let mine: { pid: number; host: string; token: string } | undefined;
    const stage: Stage = {
      id: 'swapped',
      async run() {
        mine = await readLock(dir); // fails here when nothing locked the directory
        await writeFile(lockPath(dir), `${JSON.stringify({ ...mine, token: 'somebody-else' })}\n`);
        throw new Error('stop here');
      },
    };
    const err = await (await openRunner(dir, dollar(), 10)).run([stage]).catch((e: unknown) => e as Error);
    expect(err).toBeInstanceOf(StageFailed);
    expect(mine).toMatchObject({ pid: process.pid, host: hostname() });
    expect(mine?.token).not.toBe('somebody-else');
    expect((await readLock(dir)).token).toBe('somebody-else'); // a release deletes only the lock it took
  });

  it('is released when the run ends well', async () => {
    const dir = await tmp();
    let during = false;
    const provider = new Watched(async () => { during = await exists(lockPath(dir)); });
    await (await openRunner(dir, provider, 10)).run([clipStage('a')]);
    expect(during).toBe(true);
    expect(await exists(lockPath(dir))).toBe(false);
  });

  const left: Array<[string, () => Promise<string>, number]> = [
    ['a process that has ended', async () => `${JSON.stringify({ pid: deadPid(), host: hostname(), token: 'left-behind', at: '2026-01-01T00:00:00.000Z' })}\n`, 0],
    ['this pid, taken by a process that is not this one any more', async () => `${JSON.stringify({ pid: process.pid, host: hostname(), token: 'left-behind', at: '2026-01-01T00:00:00.000Z' })}\n`, 0],
    ['a write that never finished', async () => '', 60_000],
  ];
  it.each(left)('is taken over when it was left by %s', async (_name, content, ageMs) => {
    const dir = await tmp();
    await writeFile(lockPath(dir), await content());
    if (ageMs) {
      const old = new Date(Date.now() - ageMs);
      await utimes(lockPath(dir), old, old);
    }
    let during: { pid: number; token: string } | undefined;
    const provider = new Watched(async () => { during = await readLock(dir); });
    await (await openRunner(dir, provider, 10)).run([clipStage('a')]);
    expect(during?.pid).toBe(process.pid);
    expect(during?.token).not.toBe('left-behind');
    expect(await exists(lockPath(dir))).toBe(false);
    expect((await readdir(dir)).filter((n) => n.endsWith('.stale'))).toEqual([]); // nothing is left lying around
  });

  it('is waited for briefly when it is still being written, then refused', async () => {
    const dir = await tmp();
    await writeFile(lockPath(dir), ''); // owner not written yet
    // 'created a moment ago' however long a busy machine takes to give up: an age is measured from the file's time, so it is set ahead
    const ahead = new Date(Date.now() + 3_600_000);
    await utimes(lockPath(dir), ahead, ahead);
    const provider = dollar();
    const err = await (await openRunner(dir, provider, 10)).run([clipStage('a')]).catch((e: unknown) => e as Error);
    expect(err).toMatchObject({ name: 'RunnerBusy' });
    expect(provider.submitted).toHaveLength(0);
    expect(await exists(lockPath(dir))).toBe(true); // somebody else's file is not ours to delete
  });

  it('refuses a run while a live process of another program holds it, and takes over when that process ends', async () => {
    const dir = await tmp();
    const holder = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
    try {
      expect(holder.pid).toBeGreaterThan(0);
      await new Promise<void>((resolve, reject) => { holder.once('spawn', resolve); holder.once('error', reject); });
      const text = `${JSON.stringify({ pid: holder.pid, host: hostname(), token: 'other-program', at: '2026-01-01T00:00:00.000Z' })}\n`;
      await writeFile(lockPath(dir), text);
      const provider = dollar();
      const err = await (await openRunner(dir, provider, 10)).run([clipStage('a')]).catch((e: unknown) => e as Error);
      expect(err).toMatchObject({ name: 'RunnerBusy' });
      expect((err as Error).message).toContain(`pid ${holder.pid}`);
      expect(provider.submitted).toHaveLength(0);
      expect(await readFile(lockPath(dir), 'utf8')).toBe(text); // untouched

      const ended = new Promise<void>((r) => holder.once('exit', () => r()));
      holder.kill();
      await ended;
      await (await openRunner(dir, provider, 10)).run([clipStage('a')]);
      expect(provider.submitted).toHaveLength(1);
    } finally {
      holder.kill();
    }
  });

  it('is not judged by a process id when it comes from another machine', async () => {
    const dir = await tmp();
    await writeFile(lockPath(dir), `${JSON.stringify({ pid: deadPid(), host: 'another-machine.invalid', token: 'remote', at: '2026-01-01T00:00:00.000Z' })}\n`);
    const err = await (await openRunner(dir, dollar(), 10)).run([clipStage('a')]).catch((e: unknown) => e as Error);
    expect(err).toMatchObject({ name: 'RunnerBusy' });
  });
});
