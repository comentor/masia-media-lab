import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach } from 'vitest';
import { FakeProvider, type FakeOptions } from '../src/providers/fake.ts';
import { Runner, type RunnerOptions, type Stage } from '../src/runner.ts';
import type { Artifact, GenRequest } from '../src/types.ts';

const dirs: string[] = [];

/** A fresh run directory, removed after the test. */
export async function tmp(): Promise<string> {
  const d = await mkdtemp(join(tmpdir(), 'mml-gen-test-'));
  dirs.push(d);
  return d;
}

export function cleanupTmp(): void {
  afterEach(async () => {
    while (dirs.length) await rm(dirs.pop() as string, { recursive: true, force: true });
  });
}

export const noSleep = async () => {};

/** A runner on a fake provider named `fake`; no sleeping, no waiting. */
export async function openRunner(dir: string, provider: FakeProvider, capUsd: number, extra: Partial<RunnerOptions> = {}): Promise<Runner> {
  return Runner.open({ dir, providers: { fake: provider }, capUsd, sleep: noSleep, pollIntervalMs: 0, backoffMs: 0, ...extra });
}

/** 5 s clip at $0.20/s = $1.00 per job. */
export const dollarProvider = (opts: FakeOptions = {}) => new FakeProvider({ usdPerCall: 0, usdPerSecond: 0.2, ...opts });

export const videoRequest = (id: string, extra: Partial<GenRequest> = {}): GenRequest => ({
  id, provider: 'fake', kind: 'video', model: 'fake/model', prompt: `prompt of ${id}`, seed: 1, outputSeconds: 5, ...extra,
});

/** A stage that makes one clip. */
export function clipStage(id: string, extra: { needs?: string[]; params?: Stage['params']; request?: Partial<GenRequest> } = {}): Stage {
  return {
    id,
    ...(extra.needs ? { needs: extra.needs } : {}),
    ...(extra.params !== undefined ? { params: extra.params } : {}),
    async run(ctx) {
      const upstream = Object.values(ctx.inputs).flatMap((o) => Object.values(o)) as Artifact[];
      const inputs = upstream[0] ? { reference: upstream[0] } : undefined;
      const [clip] = await ctx.generate(videoRequest(id, { ...(inputs ? { inputs } : {}), ...extra.request }));
      return { clip: clip as Artifact };
    },
  };
}
