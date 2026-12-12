import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { encodePng } from '../src/png.ts';
import { FakeProvider } from '../src/providers/fake.ts';
import { ridgeFrame } from '../src/synthetic.ts';
import { StageFailed, type Stage } from '../src/runner.ts';
import { CostCapExceeded, ProviderError } from '../src/types.ts';
import type { LogFile } from '../src/log.ts';
import { cleanupTmp, clipStage, dollarProvider, openRunner, tmp, videoRequest } from './helpers.ts';

cleanupTmp();

const failure = async (p: Promise<unknown>): Promise<StageFailed> => {
  try {
    await p;
  } catch (err) {
    expect(err).toBeInstanceOf(StageFailed);
    return err as StageFailed;
  }
  throw new Error('expected the run to fail');
};

const readLog = async (dir: string) => JSON.parse(await readFile(join(dir, 'generation-log.json'), 'utf8')) as LogFile;

describe('hard cost cap', () => {
  it('refuses the job that would cross the cap, and never submits it', async () => {
    const dir = await tmp();
    const provider = dollarProvider();
    const runner = await openRunner(dir, provider, 2.5);
    const err = await failure(runner.run([clipStage('a'), clipStage('b'), clipStage('c')]));
    expect(err.stageId).toBe('c');
    expect(err.cause).toBeInstanceOf(CostCapExceeded);
    expect((err.cause as CostCapExceeded).estimateUsd).toBe(1);
    expect((err.cause as CostCapExceeded).spentUsd).toBe(2);
    expect(provider.submitted.map((j) => j.id)).toEqual(['a', 'b']); // c was never submitted
    expect(runner.log.totalUsd).toBe(2);
    expect((await readLog(dir)).entries).toHaveLength(2); // a refused job leaves no entry: nothing started
    const state = JSON.parse(await readFile(join(dir, 'state.json'), 'utf8'));
    expect(state.stages.c.status).toBe('failed');
    expect(state.stages.c.error.code).toBe('COST_CAP');
  });

  it('counts money promised to jobs still in flight', async () => {
    const provider = dollarProvider({ pollsUntilDone: 3 });
    const runner = await openRunner(await tmp(), provider, 1.5);
    const stage: Stage = {
      id: 'parallel',
      async run(ctx) {
        const settled = await Promise.allSettled([ctx.generate(videoRequest('x')), ctx.generate(videoRequest('y', { seed: 2 }))]);
        expect(settled.map((s) => s.status).sort()).toEqual(['fulfilled', 'rejected']);
        const rejected = settled.find((s) => s.status === 'rejected') as PromiseRejectedResult;
        expect(rejected.reason).toBeInstanceOf(CostCapExceeded);
        return {};
      },
    };
    await runner.run([stage]);
    expect(provider.submitted).toHaveLength(1);
    expect(runner.cap.inFlightUsd).toBe(0);
    expect(runner.cap.spentUsd).toBe(1);
  });

  it('counts what an earlier run already spent', async () => {
    const dir = await tmp();
    const first = await openRunner(dir, dollarProvider(), 1.5);
    await first.run([clipStage('a')]);
    const provider = dollarProvider();
    const second = await openRunner(dir, provider, 1.5);
    const err = await failure(second.run([clipStage('a'), clipStage('b')]));
    expect(err.stageId).toBe('b');
    expect(provider.submitted).toHaveLength(0);
  });

  it('lets a job through that lands exactly on the cap', async () => {
    const provider = dollarProvider();
    const runner = await openRunner(await tmp(), provider, 2);
    const report = await runner.run([clipStage('a'), clipStage('b')]);
    expect(report.ok).toBe(true);
    expect(report.totalUsd).toBe(2);
  });
});

describe('resumable stages', () => {
  it('skips finished stages after a failure and pays only for what is left', async () => {
    const dir = await tmp();
    const provider = dollarProvider({ script: ['ok', 'fail-fatal'] });
    const stages = [clipStage('a'), clipStage('b', { needs: ['a'] }), clipStage('c', { needs: ['b'] })];
    const runner = await openRunner(dir, provider, 10);
    const err = await failure(runner.run(stages));
    expect(err.stageId).toBe('b');
    expect(err.report.stages.map((s) => `${s.id}:${s.status}`)).toEqual(['a:ran', 'b:failed']);
    expect(runner.log.totalUsd).toBe(1); // the failed job cost nothing

    provider.setScript([]);
    const again = await openRunner(dir, provider, 10); // a new process: state comes from state.json
    const report = await again.run(stages);
    expect(report.stages.map((s) => `${s.id}:${s.status}`)).toEqual(['a:resumed', 'b:ran', 'c:ran']);
    expect(provider.submitted.map((j) => j.id)).toEqual(['a', 'b', 'b', 'c']); // a was not submitted again
    expect(report.totalUsd).toBe(3);
  });

  it('runs a stage again when its params change, and everything that needs it when its output changes', async () => {
    const dir = await tmp();
    const provider = dollarProvider();
    const v1 = [clipStage('a', { request: { seed: 1 } }), clipStage('b', { needs: ['a'] })];
    await (await openRunner(dir, provider, 10)).run(v1);

    const v2 = [clipStage('a', { request: { seed: 2 } }), clipStage('b', { needs: ['a'] })];
    const second = await (await openRunner(dir, provider, 10)).run(v2);
    // a's stage key does not see `request`, so only a changed `params` (or an upstream output) re-runs it
    expect(second.stages.map((s) => s.status)).toEqual(['resumed', 'resumed']);

    const v3 = [clipStage('a', { params: { take: 3 }, request: { seed: 3 } }), clipStage('b', { needs: ['a'] })];
    const third = await (await openRunner(dir, provider, 10)).run(v3);
    expect(third.stages.map((s) => s.status)).toEqual(['ran', 'ran']);
    expect(third.stages[0]?.paidJobs).toBe(1);
  });

  it('leaves a stage resumed when its rerun produced the same bytes', async () => {
    const dir = await tmp();
    const provider = dollarProvider();
    await (await openRunner(dir, provider, 10)).run([clipStage('a', { params: { n: 1 } }), clipStage('b', { needs: ['a'] })]);
    const report = await (await openRunner(dir, provider, 10)).run([clipStage('a', { params: { n: 2 } }), clipStage('b', { needs: ['a'] })]);
    expect(report.stages.map((s) => `${s.id}:${s.status}`)).toEqual(['a:ran', 'b:resumed']);
    expect(report.stages[0]).toMatchObject({ paidJobs: 0, cacheHits: 1, costUsd: 0 }); // the job itself was a cache hit
  });

  it('refuses a stage list that needs a stage that comes later', async () => {
    const runner = await openRunner(await tmp(), dollarProvider(), 10);
    await expect(runner.run([clipStage('b', { needs: ['a'] }), clipStage('a')])).rejects.toThrow(/needs "a"/);
  });
});

describe('content-addressed cache', () => {
  it('serves an identical request from the cache: no submit, no cost, logged as a hit', async () => {
    const provider = dollarProvider();
    const runner = await openRunner(await tmp(), provider, 10);
    const same = { request: { prompt: 'same prompt', seed: 5 } };
    const report = await runner.run([clipStage('first', same), clipStage('second', same)]);
    expect(provider.submitted).toHaveLength(1);
    expect(report.totalUsd).toBe(1);
    expect(report.stages[1]).toMatchObject({ paidJobs: 0, cacheHits: 1, costUsd: 0 });
    const [paid, hit] = runner.log.entries;
    expect(paid?.status).toBe('succeeded');
    expect(hit).toMatchObject({ status: 'cache-hit', costUsd: 0, estimatedUsd: 0 });
    expect(hit?.jobKey).toBe(paid?.jobKey);
    expect(hit?.outputs).toEqual(paid?.outputs);
  });

  it('misses when anything that shapes the output changes', async () => {
    const provider = dollarProvider();
    const runner = await openRunner(await tmp(), provider, 100);
    const base = { prompt: 'p', seed: 1, params: { mode: 'standard' }, outputSeconds: 5 };
    const variants = [base, { ...base, prompt: 'q' }, { ...base, seed: 2 }, { ...base, params: { mode: 'pro' } }, { ...base, outputSeconds: 6 }];
    const stage: Stage = {
      id: 'variants',
      async run(ctx) {
        for (const [i, v] of variants.entries()) await ctx.generate(videoRequest(`v${i}`, v));
        return {};
      },
    };
    await runner.run([stage]);
    expect(provider.submitted).toHaveLength(variants.length);
  });

  it('is shared by key order: params written in another order hit the same entry', async () => {
    const provider = dollarProvider();
    const runner = await openRunner(await tmp(), provider, 100);
    const stage: Stage = {
      id: 's',
      async run(ctx) {
        await ctx.generate(videoRequest('one', { prompt: 'same', params: { a: 1, b: 2 } }));
        await ctx.generate(videoRequest('two', { prompt: 'same', params: { b: 2, a: 1 } }));
        return {};
      },
    };
    await runner.run([stage]);
    expect(provider.submitted).toHaveLength(1);
  });

  it('`force` reruns a stage and bypasses its cache', async () => {
    const dir = await tmp();
    const provider = dollarProvider();
    await (await openRunner(dir, provider, 10)).run([clipStage('a')]);
    const report = await (await openRunner(dir, provider, 10)).run([clipStage('a')], { force: ['a'] });
    expect(report.stages[0]?.status).toBe('ran');
    expect(provider.submitted).toHaveLength(2);
    expect(report.totalUsd).toBe(2);
  });

  it('pays again when a cached blob has gone missing', async () => {
    const dir = await tmp();
    const provider = dollarProvider();
    const runner = await openRunner(dir, provider, 10);
    await runner.run([clipStage('a')]);
    const clip = runner.outputsOf('a')['clip'];
    await (await import('node:fs/promises')).rm(join(dir, 'cache', 'objects', (clip?.sha256 ?? '').slice(0, 2)), { recursive: true });
    const again = await (await openRunner(dir, provider, 10)).run([clipStage('a')]);
    expect(again.stages[0]?.status).toBe('ran');
    expect(provider.submitted).toHaveLength(2);
  });
});

describe('generation log', () => {
  it('records inputs, seed, model, cost, duration and output hashes', async () => {
    const dir = await tmp();
    let clock = 1000;
    const provider = dollarProvider({ pollsUntilDone: 2, billed: () => 0.9 });
    const runner = await openRunner(dir, provider, 10, { now: () => (clock += 250), about: 'log test' });
    const anchor = await runner.cache.put('anchor.png', encodePng(ridgeFrame({ width: 32, height: 18, seed: 1 })));
    const stage: Stage = {
      id: 'make',
      async run(ctx) {
        const [out] = await ctx.generate(videoRequest('take-1', { model: 'acme/clip-1', prompt: 'a ridge', params: { duration: 5 }, seed: 42, inputs: { start_image: anchor } }));
        return { clip: out as never };
      },
    };
    await runner.run([stage]);

    const file = await readLog(dir);
    expect(file.about).toBe('log test');
    expect(file.capUsd).toBe(10);
    expect(file.totalUsd).toBe(0.9);
    expect(file.entries).toHaveLength(1);
    const e = file.entries[0]!;
    expect(e).toMatchObject({
      id: 'take-1', stage: 'make', provider: 'fake', model: 'acme/clip-1', kind: 'video', status: 'succeeded', attempt: 1,
      seed: 42, prompt: 'a ridge', params: { duration: 5 }, inputs: { start_image: anchor.sha256 },
      estimatedUsd: 1, costUsd: 0.9, computeSec: 1,
    });
    expect(e.durationMs).toBeGreaterThan(0);
    expect(e.outputs).toHaveLength(1);
    expect(e.outputs[0]?.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(e.outputs[0]?.bytes).toBeGreaterThan(100);
    expect(e.jobKey).toMatch(/^[0-9a-f]{64}$/);
    expect(Date.parse(e.at)).not.toBeNaN();
    expect(JSON.stringify(file)).not.toMatch(/token|secret|authorization/i);
  });

  it('keeps a failed attempt as its own entry with no cost', async () => {
    const dir = await tmp();
    const runner = await openRunner(dir, dollarProvider({ script: ['fail-retryable'] }), 10);
    await runner.run([clipStage('a')]);
    const { entries, totalUsd } = await readLog(dir);
    expect(entries.map((e) => `${e.status}#${e.attempt}`)).toEqual(['failed#1', 'succeeded#2']);
    expect(entries[0]).toMatchObject({ costUsd: 0, error: 'fake: transient failure' });
    expect(totalUsd).toBe(1);
  });
});

describe('retries and failures', () => {
  it('retries a retryable failure with doubling backoff', async () => {
    const sleeps: number[] = [];
    const provider = dollarProvider({ script: ['fail-retryable', 'fail-retryable', 'ok'], pollsUntilDone: 0 });
    const runner = await openRunner(await tmp(), provider, 10, { maxAttempts: 3, backoffMs: 100, sleep: async (ms) => { sleeps.push(ms); } });
    await runner.run([clipStage('a')]);
    expect(sleeps).toEqual([100, 200]);
    expect(provider.submitted).toHaveLength(3);
  });

  it('gives up after maxAttempts', async () => {
    const provider = dollarProvider({ script: ['fail-retryable', 'fail-retryable', 'fail-retryable'] });
    const runner = await openRunner(await tmp(), provider, 10, { maxAttempts: 2 });
    const err = await failure(runner.run([clipStage('a')]));
    expect(provider.submitted).toHaveLength(2);
    expect(err.message).toContain('transient failure');
  });

  it('does not retry a fatal failure or a missing-credit refusal', async () => {
    const fatal = dollarProvider({ script: ['fail-fatal'] });
    await failure((await openRunner(await tmp(), fatal, 10, { maxAttempts: 5 })).run([clipStage('a')]));
    expect(fatal.submitted).toHaveLength(1);

    const broke = dollarProvider({ script: ['no-credit'] });
    const dir = await tmp();
    const err = await failure((await openRunner(dir, broke, 10, { maxAttempts: 5 })).run([clipStage('a')]));
    expect(broke.submitted).toHaveLength(1);
    expect(err.cause).toBeInstanceOf(ProviderError);
    expect(JSON.parse(await readFile(join(dir, 'state.json'), 'utf8')).stages.a.error.code).toBe('NO_CREDIT');
  });

  it('retries a failed download without submitting (and paying) again', async () => {
    const provider = dollarProvider({ script: ['fetch-error-once'] });
    const runner = await openRunner(await tmp(), provider, 10);
    await runner.run([clipStage('a')]);
    expect(provider.submitted).toHaveLength(1);
    expect(provider.fetches).toBe(2);
    expect(runner.log.totalUsd).toBe(1);
  });

  it('books the cost of a job that ran but could not be downloaded, and does not resubmit', async () => {
    const provider = dollarProvider({ script: ['fetch-error-always'] });
    const runner = await openRunner(await tmp(), provider, 10);
    await failure(runner.run([clipStage('a')]));
    expect(provider.submitted).toHaveLength(1);
    expect(provider.fetches).toBe(2); // maxAttempts is 2 by default, for a download as for a job
    expect(runner.log.totalUsd).toBe(1);
    expect(runner.cap.spentUsd).toBe(1);
    expect(runner.log.entries[0]).toMatchObject({ status: 'failed', costUsd: 1 });
    expect(runner.log.entries[0]?.error).toContain('fetch:');
  });

  it('cancels a job that outlives the timeout', async () => {
    let t = 0;
    const provider = dollarProvider({ pollsUntilDone: 1000 });
    const runner = await openRunner(await tmp(), provider, 10, { jobTimeoutMs: 100, now: () => (t += 30), maxAttempts: 1 });
    const err = await failure(runner.run([clipStage('a')]));
    expect(err.message).toContain('timed out');
    expect(provider.cancels).toBe(1);
    expect(runner.cap.inFlightUsd).toBe(0);
  });

  it('names a provider that is not registered', async () => {
    const runner = await openRunner(await tmp(), dollarProvider(), 10);
    const stage: Stage = { id: 's', async run(ctx) { await ctx.generate(videoRequest('x', { provider: 'nope' })); return {}; } };
    const err = await failure(runner.run([stage]));
    expect(err.message).toContain('no provider "nope"');
  });

  it('refuses to price an unknown model unless the request quotes a price', async () => {
    const provider = new FakeProvider({ estimate: () => { throw new Error('no price for model "x"'); } });
    const runner = await openRunner(await tmp(), provider, 10);
    const err = await failure(runner.run([clipStage('a')]));
    expect(err.message).toContain('no price');
    expect(provider.submitted).toHaveLength(0);
  });
});
