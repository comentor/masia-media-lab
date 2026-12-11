import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sceneSpans, totalDurationMs, type FilmSpec } from '@mml/spec';
import loreShort from '@mml/spec/examples/lore-short.json';
import { SpecStore } from '../src/store';
import { REGISTRY, callTool, type ToolResult } from '../src/tools';

export const film = (): FilmSpec => structuredClone(loreShort) as FilmSpec;

/** What the seed film looks like, read from the film itself so the tests do not break when the example is re-timed. */
const SEED = film();
export const TOTAL_MS = totalDurationMs(SEED);
export const sceneIds = SEED.scenes.map((s) => s.id);
export const seedScene = (id: string): FilmSpec['scenes'][number] => SEED.scenes.find((s) => s.id === id)!;
export const seedSpan = (id: string): ReturnType<typeof sceneSpans>[number] => sceneSpans(SEED).find((s) => s.sceneId === id)!;
/** Film time a scene takes up: its length and the pause after it. */
export const takes = (id: string): number => seedSpan(id).pauseEndMs - seedSpan(id).startMs;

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
