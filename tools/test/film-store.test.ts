import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FilmSpec } from '@masia-media-lab/spec';
import { StaleDraftError, type FilmStore, type LogEntry } from '../src/film-store.ts';
import { JsonFileStore } from '../src/json-file-store.ts';
import { MemoryStore } from '../src/memory-store.ts';
import { REGISTRY, callTool } from '../src/index.ts';
import { totalDurationMs } from '@masia-media-lab/spec';
import { film } from './helpers';

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const c of cleanups.splice(0)) await c();
});

interface Maker {
  name: string;
  make(seed: FilmSpec): Promise<FilmStore>;
}

const makers: Maker[] = [
  {
    name: 'JsonFileStore',
    async make(seed) {
      const dir = await mkdtemp(join(tmpdir(), 'mml-store-contract-'));
      cleanups.push(() => rm(dir, { recursive: true, force: true }));
      const store = new JsonFileStore(join(dir, 'film.json'));
      await store.reset(seed);
      return store;
    },
  },
  { name: 'MemoryStore', make: async (seed) => new MemoryStore(seed) },
];

const bump = (spec: FilmSpec, title: string): FilmSpec => ({ ...spec, title, draft: { version: spec.draft.version + 1 } });
const entry = (id: string, tool = 'studio_scenes_get'): LogEntry => ({
  id,
  at: '2026-12-01T00:00:00.000Z',
  actor: 'test',
  tool,
  args: {},
  mode: 'read',
  message: id,
  version: { from: 0, to: 0 },
  changes: [],
  truncated: 0,
});

describe.each(makers)('the FilmStore contract: $name', ({ make }) => {
  it('reads the film with the version it is at', async () => {
    const store = await make(film());
    const { spec, version } = await store.read();
    expect(version).toBe(spec.draft.version);
    expect(await store.exists()).toBe(true);
    expect(typeof store.label).toBe('string');
  });

  it('hands out copies: changing what was read does not change the store', async () => {
    const store = await make(film());
    const { spec } = await store.read();
    spec.title = 'scribbled on';
    expect((await store.read()).spec.title).not.toBe('scribbled on');
  });

  it('stores a write made on the current version, and only that', async () => {
    const store = await make(film());
    const before = (await store.read()).spec;
    await store.write(bump(before, 'first'), before.draft.version);
    expect((await store.read()).spec).toMatchObject({ title: 'first', draft: { version: before.draft.version + 1 } });
    await expect(store.write(bump(before, 'second'), before.draft.version)).rejects.toBeInstanceOf(StaleDraftError);
    expect((await store.read()).spec.title).toBe('first');
  });

  it('refuses a write that does not move the version past the one expected', async () => {
    const store = await make(film());
    const before = (await store.read()).spec;
    await expect(store.write(before, before.draft.version)).rejects.toThrow(/bump/);
  });

  it('lets exactly one of two writers racing on one version win', async () => {
    const store = await make(film());
    const before = (await store.read()).spec;
    const results = await Promise.allSettled([store.write(bump(before, 'one'), 0), store.write(bump(before, 'two'), 0)]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect((results.find((r) => r.status === 'rejected') as PromiseRejectedResult).reason).toBeInstanceOf(StaleDraftError);
  });

  it('tells a watcher about a write and about a log entry, and stops when told to', async () => {
    const store = await make(film());
    const heard = vi.fn();
    const stop = store.watch(heard);
    const before = (await store.read()).spec;
    await store.write(bump(before, 'watched'), 0);
    await vi.waitFor(() => expect(heard).toHaveBeenCalled());
    const calls = heard.mock.calls.length;
    await store.appendLog(entry('a'));
    await vi.waitFor(() => expect(heard.mock.calls.length).toBeGreaterThan(calls));
    stop();
    const settled = heard.mock.calls.length;
    // a second watcher hears the next write; once it has, the stopped one would have heard it too
    const control = vi.fn();
    const stopControl = store.watch(control);
    await store.write(bump((await store.read()).spec, 'unwatched'), 1);
    await vi.waitFor(() => expect(control).toHaveBeenCalled());
    await new Promise((resolve) => setImmediate(resolve));
    stopControl();
    expect(heard.mock.calls.length).toBe(settled);
  });

  it('keeps the change log in order, returns the last entries, and empties it on reset', async () => {
    const store = await make(film());
    expect(await store.readLog()).toEqual([]);
    for (const id of ['a', 'b', 'c']) await store.appendLog(entry(id));
    expect((await store.readLog()).map((e) => e.id)).toEqual(['a', 'b', 'c']);
    expect((await store.readLog(2)).map((e) => e.id)).toEqual(['b', 'c']);
    await store.reset(film());
    expect(await store.readLog()).toEqual([]);
    expect((await store.read()).spec.draft.version).toBe(film().draft.version);
  });
});

describe('the tools run on any store', () => {
  it('edits a film that lives only in memory, through the same registry the MCP server and the page use', async () => {
    const store = new MemoryStore(film());
    const seed = (await store.read()).spec;
    const first = seed.scenes[0]!;
    const total = totalDurationMs(seed);

    const read = await callTool(REGISTRY, 'studio_scenes_get', {}, { store, actor: 'test' });
    expect(read.result).toMatchObject({ success: true, totalMs: total });

    const set = await callTool(REGISTRY, 'studio_scene_set', { scene: first.id, title: 'From memory', expectedDraftVersion: seed.draft.version }, { store, actor: 'test' });
    expect(set.result).toMatchObject({ success: true });
    expect((await store.read()).spec.scenes[0]!.title).toBe('From memory');
    expect((await store.read()).version).toBe(seed.draft.version + 1);

    const stale = await callTool(REGISTRY, 'studio_scene_set', { scene: first.id, title: 'late', expectedDraftVersion: seed.draft.version }, { store, actor: 'test' });
    expect(stale.result.success).toBe(false);
    expect((await store.read()).spec.scenes[0]!.title).toBe('From memory');

    const log = await store.readLog();
    expect(log.map((e) => `${e.tool}:${e.mode}`)).toEqual(['studio_scenes_get:read', 'studio_scene_set:write', 'studio_scene_set:refused']);
  });
});
