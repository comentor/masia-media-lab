import { mkdir, readFile, readdir, utimes, writeFile } from 'node:fs/promises';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { StaleDraftError } from '../src/film-store.ts';
import { JsonFileStore } from '../src/json-file-store.ts';
import { bench, film, type Bench } from './helpers';

let b: Bench;
beforeEach(async () => {
  b = await bench();
});
afterEach(async () => {
  await b.cleanup();
});

const bump = (spec: ReturnType<typeof film>, title: string) => ({ ...spec, title, draft: { version: spec.draft.version + 1 } });

describe('JsonFileStore', () => {
  it('writes a new version atomically and reads it back', async () => {
    const before = (await b.store.read()).spec;
    await b.store.write(bump(before, 'changed'), 0);
    const after = (await b.store.read()).spec;
    expect(after).toMatchObject({ title: 'changed', draft: { version: 1 } });
    // no temp files or lock left behind
    const left = (await readdir(b.dir)).filter((f) => f.endsWith('.tmp') || f.endsWith('.lock'));
    expect(left).toEqual([]);
  });

  it('refuses a write made against an older version', async () => {
    const before = (await b.store.read()).spec;
    await b.store.write(bump(before, 'first'), 0);
    await expect(b.store.write(bump(before, 'second'), 0)).rejects.toBeInstanceOf(StaleDraftError);
    expect((await b.store.read()).spec.title).toBe('first');
  });

  it('refuses a write that does not move the version forward', async () => {
    const before = (await b.store.read()).spec;
    await expect(b.store.write(before, 0)).rejects.toThrow(/bump/);
  });

  it('two writers racing on one version: exactly one wins, the other is told it is stale', async () => {
    const other = new JsonFileStore(b.store.path);
    const before = (await b.store.read()).spec;
    const results = await Promise.allSettled([b.store.write(bump(before, 'one'), 0), other.write(bump(before, 'two'), 0)]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const lost = results.find((r) => r.status === 'rejected') as PromiseRejectedResult;
    expect(lost.reason).toBeInstanceOf(StaleDraftError);
    expect((await b.store.read()).spec.draft.version).toBe(1);
  });

  it('takes over a stale lock left by a crashed writer', async () => {
    const lock = `${b.store.path}.lock`;
    await writeFile(lock, '99999');
    const old = new Date(Date.now() - 60_000);
    await utimes(lock, old, old);
    const before = (await b.store.read()).spec;
    await b.store.write(bump(before, 'after crash'), 0);
    expect((await b.store.read()).spec.title).toBe('after crash');
  });

  it('appends change-log lines and reads the tail, skipping a damaged line', async () => {
    const entry = (id: string) => ({
      id, at: '2026-01-01T00:00:00Z', actor: 'test', tool: 't', args: {}, mode: 'read' as const, message: id,
      version: { from: 0, to: 0 }, changes: [], truncated: 0,
    });
    await b.store.appendLog(entry('a'));
    await b.store.appendLog(entry('b'));
    await writeFile(b.store.logPath, `${await readFile(b.store.logPath, 'utf8')}{not json\n`);
    await b.store.appendLog(entry('c'));
    expect((await b.store.readLog()).map((e) => e.id)).toEqual(['a', 'b', 'c']);
    expect((await b.store.readLog(2)).map((e) => e.id)).toEqual(['b', 'c']);
  });

  it('returns an empty log when there is none yet, and exists() tells the truth', async () => {
    const fresh = new JsonFileStore(`${b.dir}/nested/none.json`);
    expect(await fresh.readLog()).toEqual([]);
    expect(await fresh.exists()).toBe(false);
    await mkdir(`${b.dir}/nested`, { recursive: true });
    await fresh.reset(film());
    expect(await fresh.exists()).toBe(true);
  });

  it('reset restores a film and empties the log', async () => {
    await b.call('studio_scenes_get');
    expect((await b.store.readLog()).length).toBeGreaterThan(0);
    await b.store.reset(film());
    expect(await b.store.readLog()).toEqual([]);
  });
});
