import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FilmSpec } from '@mml/spec';
import loreShort from '@mml/spec/examples/lore-short.json';
import { SpecStore } from '../src/store';
import { REGISTRY, callTool, type ToolResult } from '../src/tools';

export const film = (): FilmSpec => structuredClone(loreShort) as FilmSpec;

export interface Bench {
  store: SpecStore;
  dir: string;
  /** Call a tool the way the MCP server does and return its answer. */
  call(name: string, args?: Record<string, unknown>): Promise<ToolResult>;
  version(): Promise<number>;
  spec(): Promise<FilmSpec>;
  cleanup(): Promise<void>;
}

/** A film file in a temp folder, seeded from the spec package's short example, and a way to call tools against it. */
export async function bench(seed: FilmSpec = film()): Promise<Bench> {
  const dir = await mkdtemp(join(tmpdir(), 'mml-editor-'));
  const store = new SpecStore(join(dir, 'film.json'));
  await store.reset(seed);
  return {
    store,
    dir,
    call: async (name, args = {}) => (await callTool(REGISTRY, name, args, { store, actor: 'test' })).result,
    version: async () => (await store.read()).draft.version,
    spec: () => store.read(),
    cleanup: () => rm(dir, { recursive: true, force: true }),
  };
}
