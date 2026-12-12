import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { Runner, StageFailed, type RunnerOptions } from '../src/runner.ts';
import type { LogFile } from '../src/log.ts';
import { ProviderError, type CostEstimate, type FetchedOutput, type JobHandle, type JobStatus, type Provider, type ProviderJob } from '../src/types.ts';
import { cleanupTmp, clipStage, noSleep, tmp } from './helpers.ts';

cleanupTmp();

/** A provider whose polls and downloads do what the test scripts, and that counts every call. */
class Scripted implements Provider {
  readonly id = 'fake';
  submits = 0;
  polls = 0;
  fetches = 0;
  cancels = 0;
  /** Consumed one per poll; when it runs out the job has succeeded and was billed `billUsd`. */
  pollScript: Array<JobStatus | Error | 'running'> = [];
  fetchScript: Array<Error | 'ok'> = [];
  cancelFails = false;
  billUsd = 1;
  estimateUsd = 1;
  onPoll: ((handle: JobHandle, n: number) => Promise<void>) | undefined;

  estimate(_job: ProviderJob): CostEstimate {
    return { usd: this.estimateUsd, basis: 'scripted' };
  }
  async submit(_job: ProviderJob): Promise<JobHandle> {
    this.submits += 1;
    return { id: `job-${this.submits}`, note: 'kept in state.json' };
  }
  async poll(handle: JobHandle): Promise<JobStatus> {
    this.polls += 1;
    await this.onPoll?.(handle, this.polls);
    const step = this.pollScript.shift();
    if (step instanceof Error) throw step;
    if (step === 'running') return { state: 'running' };
    return step ?? { state: 'succeeded', costUsd: this.billUsd, outputs: [{ name: 'out' }] };
  }
  async fetch(handle: JobHandle, _status: JobStatus): Promise<FetchedOutput[]> {
    this.fetches += 1;
    const step = this.fetchScript.shift();
    if (step instanceof Error) throw step;
    // every job's bytes differ: two jobs putting identical bytes into the cache at once is a different matter
    return [{ name: 'clip.bin', data: new TextEncoder().encode(`clip of ${handle.id}`) }];
  }
  async cancel(_handle: JobHandle): Promise<void> {
    this.cancels += 1;
    if (this.cancelFails) throw new Error('cancel is down too');
  }
}

const bad502 = () => new ProviderError('replicate 502: bad gateway', { retryable: true, status: 502 });

const open = (dir: string, provider: Provider, extra: Partial<RunnerOptions> = {}) =>
  Runner.open({ dir, providers: { fake: provider }, capUsd: 10, sleep: noSleep, pollIntervalMs: 0, backoffMs: 0, ...extra });

const readLog = async (dir: string) => JSON.parse(await readFile(join(dir, 'generation-log.json'), 'utf8')) as LogFile;
const readState = async (dir: string) => JSON.parse(await readFile(join(dir, 'state.json'), 'utf8')) as { stages: Record<string, unknown>; inflight?: Record<string, { id: string; handle: JobHandle; estimatedUsd: number; billedUsd?: number }> };

const failure = async (p: Promise<unknown>): Promise<StageFailed> => {
  try {
    await p;
  } catch (err) {
    expect(err).toBeInstanceOf(StageFailed);
    return err as StageFailed;
  }
  throw new Error('expected the run to fail');
};

describe('a poll that fails', () => {
  it('is asked again about the same job, which is never submitted twice', async () => {
    const provider = new Scripted();
    provider.pollScript = [bad502(), bad502()];
    const runner = await open(await tmp(), provider);
    const report = await runner.run([clipStage('a')]);
    expect(report.ok).toBe(true);
    expect(provider.submits).toBe(1);
    expect(provider.polls).toBe(3);
    expect(runner.log.totalUsd).toBe(1);
  });

  it('waits between asks, longer each time', async () => {
    const sleeps: number[] = [];
    const provider = new Scripted();
    provider.pollScript = [bad502(), bad502(), bad502()];
    const runner = await open(await tmp(), provider, { backoffMs: 100, sleep: async (ms) => void sleeps.push(ms) });
    await runner.run([clipStage('a')]);
    expect(sleeps).toEqual([100, 200, 300]);
  });

  it('gives up after maxPollErrors in a row: cancels the job, books its estimate, and does not submit again', async () => {
    const dir = await tmp();
    const provider = new Scripted();
    provider.pollScript = Array.from({ length: 20 }, bad502);
    const runner = await open(dir, provider, { maxAttempts: 3, maxPollErrors: 4 });
    const err = await failure(runner.run([clipStage('a')]));
    expect(err.message).toContain('502');
    expect(provider.submits).toBe(1);
    expect(provider.polls).toBe(4);
    expect(provider.cancels).toBe(1);
    // the job may have run and been billed: the estimate counts
    expect(runner.log.totalUsd).toBe(1);
    expect(runner.cap.spentUsd).toBe(1);
    expect(runner.cap.inFlightUsd).toBe(0);
    expect((await readLog(dir)).entries[0]).toMatchObject({ status: 'failed', costUsd: 1 });
    expect((await readState(dir)).inflight).toBeUndefined(); // cancelled: nothing is left out there to ask about
  });

  it('counts only consecutive errors', async () => {
    const provider = new Scripted();
    provider.pollScript = [bad502(), bad502(), 'running', bad502(), bad502(), 'running'];
    const runner = await open(await tmp(), provider, { maxPollErrors: 3 });
    await runner.run([clipStage('a')]);
    expect(provider.submits).toBe(1);
  });

  it('does not retry an error that is not retryable, and still does not submit again', async () => {
    const provider = new Scripted();
    provider.pollScript = [new ProviderError('replicate 404: no such prediction', { retryable: false, status: 404 })];
    const runner = await open(await tmp(), provider, { maxAttempts: 3 });
    await failure(runner.run([clipStage('a')]));
    expect(provider.polls).toBe(1);
    expect(provider.submits).toBe(1);
    expect(runner.log.totalUsd).toBe(1); // submitted, outcome never seen
  });

  it('leaves the handle for a rerun when the job could not be cancelled, and the rerun takes the result from it', async () => {
    const dir = await tmp();
    const provider = new Scripted();
    provider.pollScript = Array.from({ length: 20 }, bad502);
    provider.cancelFails = true;
    const first = await open(dir, provider, { maxPollErrors: 3 });
    await failure(first.run([clipStage('a')]));
    const left = Object.values((await readState(dir)).inflight ?? {});
    expect(left).toHaveLength(1);
    expect(left[0]).toMatchObject({ id: 'a', handle: { id: 'job-1' }, billedUsd: 1 });

    provider.pollScript = []; // the provider is back, and the job did finish
    const second = await open(dir, provider);
    const report = await second.run([clipStage('a')]);
    expect(report.ok).toBe(true);
    expect(provider.submits).toBe(1); // asked about job-1, not submitted again
    expect(second.log.totalUsd).toBe(1); // booked once
    expect((await readState(dir)).inflight).toBeUndefined();
  });
});

describe('a job that was submitted', () => {
  it('has its handle in state.json before the first poll, and not after it is settled', async () => {
    const dir = await tmp();
    const provider = new Scripted();
    let seen: Awaited<ReturnType<typeof readState>>['inflight'];
    provider.onPoll = async (_h, n) => {
      if (n === 1) seen = (await readState(dir)).inflight;
    };
    const runner = await open(dir, provider);
    await runner.run([clipStage('a')]);
    const parked = Object.values(seen ?? {});
    expect(parked).toHaveLength(1);
    expect(parked[0]).toMatchObject({ id: 'a', handle: { id: 'job-1', note: 'kept in state.json' }, estimatedUsd: 1 });
    expect((await readState(dir)).inflight).toBeUndefined();
  });

  it('keeps the handle of every job in flight when several run at once', async () => {
    const dir = await tmp();
    const provider = new Scripted();
    let snapshot: string[] = [];
    let polled = 0;
    let go!: () => void;
    const ready = new Promise<void>((resolve) => (go = resolve));
    provider.onPoll = async () => {
      polled += 1;
      if (polled === 3) {
        snapshot = Object.values((await readState(dir)).inflight ?? {}).map((j) => j.id).sort();
        go();
      }
      await ready; // nobody gets an answer until the third job has been submitted and its handle written
    };
    const runner = await open(dir, provider);
    await runner.run([
      {
        id: 'many',
        async run(ctx) {
          const outputs = await Promise.all([1, 2, 3].map((seed) => ctx.generate({ id: `j${seed}`, provider: 'fake', kind: 'video', model: 'm', seed, outputSeconds: 1 })));
          return { first: outputs[0]![0]! };
        },
      },
    ]);
    expect(snapshot).toEqual(['j1', 'j2', 'j3']);
    expect((await readState(dir)).inflight).toBeUndefined();
  });

  it('is picked up by a rerun after a crash: same handle, one booking, no second submit', async () => {
    const dir = await tmp();
    const provider = new Scripted();
    let atCrash = '';
    provider.onPoll = async (_h, n) => {
      if (n !== 1) return;
      atCrash = await readFile(join(dir, 'state.json'), 'utf8');
      throw new Error('the process was killed here');
    };
    const first = await open(dir, provider);
    await failure(first.run([clipStage('a')]));
    // what a real kill leaves behind: the state as it was at the poll, and no log entry for the job
    await writeFile(join(dir, 'state.json'), atCrash);
    await rm(join(dir, 'generation-log.json'));
    provider.onPoll = undefined;

    const second = await open(dir, provider);
    const report = await second.run([clipStage('a')]);
    expect(report.ok).toBe(true);
    expect(provider.submits).toBe(1);
    expect(second.log.totalUsd).toBe(1);
    expect((await readLog(dir)).entries).toHaveLength(1);
    expect((await readState(dir)).inflight).toBeUndefined();
  });

  it('is fetched by a rerun, not paid for again, when its download failed after it was paid', async () => {
    const dir = await tmp();
    const provider = new Scripted();
    provider.fetchScript = [new Error('download 1')]; // a plain error is not retried: the first run ends with it, the rerun downloads
    const first = await open(dir, provider);
    await failure(first.run([clipStage('a')]));
    expect(first.log.totalUsd).toBe(1);
    expect(Object.values((await readState(dir)).inflight ?? {})[0]).toMatchObject({ billedUsd: 1, handle: { id: 'job-1' } });

    const second = await open(dir, provider);
    const report = await second.run([clipStage('a')]);
    expect(report.ok).toBe(true);
    expect(provider.submits).toBe(1);
    expect(second.log.totalUsd).toBe(1); // not 2
    const { entries } = await readLog(dir);
    expect(entries.map((e) => `${e.status}:${e.costUsd}`)).toEqual(['failed:1', 'succeeded:0']);
    expect((await readState(dir)).inflight).toBeUndefined();
  });

  it('is looked at once more by a rerun, and if that fails too it is let go, so the job can be submitted afresh', async () => {
    const dir = await tmp();
    const provider = new Scripted();
    provider.fetchScript = [new Error('download 1'), new Error('download 2')]; // one for each of the two runs that look at the job
    await failure((await open(dir, provider)).run([clipStage('a')]));
    await failure((await open(dir, provider)).run([clipStage('a')]));
    expect(provider.submits).toBe(1);
    expect((await readState(dir)).inflight).toBeUndefined();
    const third = await open(dir, provider);
    await third.run([clipStage('a')]);
    expect(provider.submits).toBe(2);
  });
});

describe('what a job that did not succeed costs', () => {
  it('is what the provider says it billed', async () => {
    const dir = await tmp();
    const provider = new Scripted();
    provider.pollScript = [{ state: 'failed', error: 'the model rejected the input', retryable: false, costUsd: 0.3 }];
    const runner = await open(dir, provider);
    await failure(runner.run([clipStage('a')]));
    expect(runner.log.totalUsd).toBe(0.3);
    expect(runner.cap.spentUsd).toBe(0.3);
    expect((await readLog(dir)).entries[0]).toMatchObject({ status: 'failed', costUsd: 0.3 });
    expect((await readState(dir)).inflight).toBeUndefined();
  });

  it('is nothing when the provider says it failed and says nothing about a bill', async () => {
    const provider = new Scripted();
    provider.pollScript = [{ state: 'failed', error: 'bad input', retryable: false }];
    const runner = await open(await tmp(), provider);
    await failure(runner.run([clipStage('a')]));
    expect(runner.log.totalUsd).toBe(0);
  });

  it('is the estimate for a job that outlived the timeout and was cancelled: nobody saw how it ended', async () => {
    let t = 0;
    const provider = new Scripted();
    provider.pollScript = Array.from({ length: 50 }, () => 'running' as const);
    const dir = await tmp();
    const runner = await open(dir, provider, { jobTimeoutMs: 100, now: () => (t += 30), maxAttempts: 1 });
    const err = await failure(runner.run([clipStage('a')]));
    expect(err.message).toContain('timed out');
    expect(provider.cancels).toBe(1);
    expect(runner.log.totalUsd).toBe(1);
    expect((await readState(dir)).inflight).toBeUndefined();
  });

  it('is nothing for a job that was never submitted', async () => {
    const provider = new Scripted();
    provider.submit = async () => {
      throw new ProviderError('replicate 402: no credit', { retryable: false, status: 402, code: 'NO_CREDIT' });
    };
    const runner = await open(await tmp(), provider);
    await failure(runner.run([clipStage('a')]));
    expect(runner.log.totalUsd).toBe(0);
  });
});

describe('a state.json that cannot be used', () => {
  /** What a crash leaves: one job submitted and parked in `state.json`, no log entry for it yet. Returns the state file text. */
  const crashWithAJobInFlight = async (dir: string, provider: Scripted): Promise<string> => {
    let atCrash = '';
    provider.onPoll = async (_h, n) => {
      if (n !== 1) return;
      atCrash = await readFile(join(dir, 'state.json'), 'utf8');
      throw new Error('the process was killed here');
    };
    await failure((await open(dir, provider)).run([clipStage('a')]));
    provider.onPoll = undefined;
    await writeFile(join(dir, 'state.json'), atCrash);
    await rm(join(dir, 'generation-log.json'));
    return atCrash;
  };

  it('is not read as a first run when it is half written: the job in it is not submitted again, and the file is left as it is', async () => {
    const dir = await tmp();
    const provider = new Scripted();
    const whole = await crashWithAJobInFlight(dir, provider);
    expect(provider.submits).toBe(1);
    const damaged = whole.slice(0, Math.floor(whole.length / 2));
    await writeFile(join(dir, 'state.json'), damaged);

    await expect(open(dir, provider)).rejects.toThrow(/run state is not usable.*handles of jobs that may still be running and billing/);
    expect(provider.submits).toBe(1);
    expect(await readFile(join(dir, 'state.json'), 'utf8')).toBe(damaged);
  });

  it('is not read as a first run when it is JSON of another shape', async () => {
    const dir = await tmp();
    const provider = new Scripted();
    const shapes = [
      'null',
      '[]',
      '{}',
      '{"stages": []}',
      '{"stages": {"a": 3}}',
      '{"stages": {}, "inflight": []}',
      '{"stages": {}, "inflight": {"k": {"id": "a"}}}',
      '{"stages": {}, "inflight": {"k": {"id": "a", "handle": {}}}}',
    ];
    for (const text of shapes) {
      await writeFile(join(dir, 'state.json'), text);
      await expect(open(dir, provider), text).rejects.toThrow(/run state is not usable/);
      expect(await readFile(join(dir, 'state.json'), 'utf8')).toBe(text);
    }
    expect(provider.submits).toBe(0);
  });

  it('is not read as a first run when it cannot be read for another reason than being absent', async () => {
    const dir = await tmp();
    await mkdir(join(dir, 'state.json')); // reading a directory fails with EISDIR on every platform
    await expect(open(dir, new Scripted())).rejects.toThrow(/run state cannot be read/);
  });

  it('stops a runner that was opened before it was damaged, before any stage starts, and the next run is not locked out', async () => {
    const dir = await tmp();
    const provider = new Scripted();
    const runner = await open(dir, provider);
    await writeFile(join(dir, 'state.json'), '{"stages": {"a": {"status"');
    await expect(runner.run([clipStage('a')])).rejects.toThrow(/run state is not usable/);
    expect(provider.submits).toBe(0);

    await writeFile(join(dir, 'state.json'), '{"stages": {}}'); // fixed by hand
    const report = await runner.run([clipStage('a')]);
    expect(report.ok).toBe(true);
    expect(provider.submits).toBe(1);
  });

  it('is still a first run when there is no file, and a state with a job in flight is still picked up', async () => {
    const dir = await tmp();
    const provider = new Scripted();
    const report = await (await open(dir, provider)).run([clipStage('a')]);
    expect(report.ok).toBe(true);
    expect(provider.submits).toBe(1);

    const other = await tmp();
    const crashed = new Scripted();
    await crashWithAJobInFlight(other, crashed);
    const resumed = await (await open(other, crashed)).run([clipStage('a')]);
    expect(resumed.ok).toBe(true);
    expect(crashed.submits).toBe(1); // asked about job-1, not submitted again
  });
});

describe('a download that fails', () => {
  const stalled = () => new ProviderError('download 503: try later', { retryable: true, status: 503 });

  it('is not tried again when it is not retryable: a refusal, or a plain error', async () => {
    for (const err of [new ProviderError('download 404: the file is gone', { retryable: false, status: 404 }), new Error('the disk is full')]) {
      const provider = new Scripted();
      provider.fetchScript = [err, stalled(), stalled()];
      const runner = await open(await tmp(), provider, { maxAttempts: 5 });
      await failure(runner.run([clipStage('a')]));
      expect(provider.fetches, err.message).toBe(1);
      expect(provider.submits).toBe(1);
      expect(runner.log.totalUsd).toBe(1); // the job ran: it is booked, and a rerun fetches it
    }
  });

  it('is tried at most maxAttempts times', async () => {
    for (const [maxAttempts, tries] of [[1, 1], [2, 2], [3, 3], [4, 4]] as const) {
      const provider = new Scripted();
      provider.fetchScript = Array.from({ length: 10 }, stalled);
      const runner = await open(await tmp(), provider, { maxAttempts });
      await failure(runner.run([clipStage('a')]));
      expect(provider.fetches, `maxAttempts ${maxAttempts}`).toBe(tries);
      expect(provider.submits).toBe(1);
    }
  });

  it('succeeds on a later try within maxAttempts, and the job is paid for once', async () => {
    const provider = new Scripted();
    provider.fetchScript = [stalled(), stalled(), stalled()];
    const runner = await open(await tmp(), provider, { maxAttempts: 4 });
    const report = await runner.run([clipStage('a')]);
    expect(report.ok).toBe(true);
    expect(provider.fetches).toBe(4);
    expect(provider.submits).toBe(1);
    expect(runner.log.totalUsd).toBe(1);
  });

  it('waits twice as long before each new try, like a job that is submitted again', async () => {
    const provider = new Scripted();
    provider.fetchScript = [stalled(), stalled(), stalled()];
    const waits: number[] = [];
    const runner = await open(await tmp(), provider, { maxAttempts: 4, backoffMs: 100, sleep: async (ms) => void waits.push(ms) });
    await runner.run([clipStage('a')]);
    expect(waits.filter((ms) => ms > 0)).toEqual([100, 200, 400]);
  });
});
