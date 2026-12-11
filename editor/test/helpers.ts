import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sceneSpans, totalDurationMs, type FilmSpec } from '@mml/spec';
import loreShort from '@mml/spec/examples/lore-short.json';
import type { Cue, CuePage } from '../src/footage';
import { JsonFileStore } from '../src/json-file-store';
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
  store: JsonFileStore;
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
  const store = new JsonFileStore(join(dir, 'film.json'));
  await store.reset(seed);
  return {
    store,
    dir,
    call: async (name, args = {}) => (await callTool(REGISTRY, name, args, { store, actor: 'test' })).result,
    version: async () => (await store.read()).version,
    spec: async () => (await store.read()).spec,
    cleanup: () => rm(dir, { recursive: true, force: true }),
  };
}

/**
 * A sidecar shaped like the published one for the 12-scene film: pages as long as the scenes, and spoken words only while a
 * sentence is spoken. Each sentence's first word begins a little before the sentence does (the way a transcript's words
 * and a script's sentences disagree), so edges have to be moved onto word edges; scene s03's second sentence leads by 100 ms.
 */
export function syntheticCue(film: FilmSpec): Cue {
  let at = 1000; // the cut does not start at zero: the first page begins a little in
  const pages = film.scenes.map((scene, i) => {
    const words: CuePage['words'] = [];
    for (const [k, sentence] of scene.sentences.entries()) {
      const from = sentence.startMs - (scene.id === 's03' && k === 1 ? 100 : 20);
      const to = sentence.endMs - 20;
      for (let t = from, n = 0; t + 60 < to; t += 360, n++) words.push({ text: `w${n}`, startMs: t, endMs: Math.min(t + 300, to) });
    }
    const page: CuePage = { blockId: `b${i + 1}`, startMs: at, pageMs: scene.durMs, voiceMs: words.at(-1)?.endMs ?? 0, words };
    at += scene.durMs;
    return page;
  });
  return { schema: 1, lang: 'en', durationMs: at, pages };
}
