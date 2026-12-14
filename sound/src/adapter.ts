/**
 * The swappable part of a voice take: the synthesis model. A model is ONE file, `src/adapters/<id>.ts`, whose default export is a
 * `VoiceAdapter`:
 *
 *   needsEnv   the environment variables it needs (an API key). They are read from the environment and nowhere else: no key is
 *              kept in a file. Without one the adapter is refused before anything runs, with the variable's name.
 *   describe   what it is and which settings it takes; throws on a setting it cannot take (a voice it does not ship), so a bad one is
 *              refused before the first sentence
 *   say        one sentence in one language, as mono float samples
 *
 * Adding a model is adding its file. The command picks one by id (`--adapter <id>`); everything around it (which sentences, the
 * file names, the record on the take) is `takes.ts`.
 *
 *   fake     no model: a tone pattern of the length the text would take to say, from the text and the seed (tests, CI)
 *   kokoro   Kokoro-82M, an open text-to-speech model, run locally through ONNX (Apache-2.0 weights; stock voices only)
 *
 * Only stock voices: an adapter takes a voice by the name its model ships it under, never a recording of a person to imitate.
 */
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { Pcm } from './wav.ts';

/** The command's settings for a model (`--voice`, `--speed`, `--set key=value`), each model reading the ones it knows. */
export type AdapterConfig = Readonly<Record<string, string | number | boolean | undefined>>;

export interface SayRequest {
  readonly text: string;
  /** A language code of the film (`en`). */
  readonly lang: string;
  readonly seed: number;
  readonly config: AdapterConfig;
  /** The variables `needsEnv` names, from the environment: nothing else of it. */
  readonly env: Readonly<Record<string, string>>;
}

export interface VoiceInfo {
  /** The model as the take's record names it. */
  readonly model: string;
  /** The stock voice it speaks with. */
  readonly voice: string;
  /** The film languages it can say. */
  readonly langs: readonly string[];
  /** The settings that shape the sound, as the take's record keeps them (`speed`). */
  readonly settings: Readonly<Record<string, string | number | boolean>>;
  /** Whether the same text, settings and seed give the same samples. */
  readonly deterministic: boolean;
  readonly needs: 'nothing' | 'local-model' | 'api-key';
  readonly what: string;
}

export interface VoiceAdapter {
  readonly id: string;
  readonly needsEnv: readonly string[];
  describe(config: AdapterConfig): VoiceInfo;
  say(req: SayRequest): Promise<Pcm>;
}

/** A model made with its settings, checked: what `takes.ts` runs. */
export interface Voice {
  readonly id: string;
  readonly info: VoiceInfo;
  say(text: string, lang: string, seed: number): Promise<Pcm>;
}

export class NoKeyError extends Error {
  readonly missing: readonly string[];
  constructor(id: string, missing: readonly string[]) {
    super(`${id}: no key: set ${missing.join(', ')} in the environment (it is read from there only, never from a file)`);
    this.name = 'NoKeyError';
    this.missing = missing;
  }
}

const ID = /^[a-z0-9][a-z0-9-]{0,31}$/;
const OWN_DIR = fileURLToPath(new URL('./adapters/', import.meta.url));
const REGISTRY = new Map<string, { model: VoiceAdapter; from: string }>();
let builtIn: Promise<string[]> | null = null;

/** Adds a model. An id is taken once: the same id from another file is an error, not a replacement. */
export function registerAdapter(model: VoiceAdapter, from = '(registered in code)'): void {
  const m = model as Partial<VoiceAdapter> | null;
  if (!m || typeof m !== 'object' || typeof m.id !== 'string' || !ID.test(m.id)) throw new Error(`${from}: a voice adapter's default export has an id, short and lower-case`);
  if (!Array.isArray(m.needsEnv) || !m.needsEnv.every((n) => typeof n === 'string' && /^[A-Z_][A-Z0-9_]*$/.test(n))) throw new Error(`${from}: needsEnv lists the names of environment variables`);
  for (const f of ['describe', 'say'] as const) if (typeof m[f] !== 'function') throw new Error(`${from}: a voice adapter has ${f}()`);
  const had = REGISTRY.get(m.id);
  if (had && had.from === from && from !== '(registered in code)') return;
  if (had) throw new Error(`the voice adapter "${m.id}" is registered already (${had.from})`);
  REGISTRY.set(m.id, { model, from });
}

/** Reads every adapter file of a folder: `<id>.ts` (or `.js`) whose default export is the adapter of that id. */
export async function loadAdapters(dir: string): Promise<string[]> {
  const ids: string[] = [];
  for (const f of (await readdir(dir)).sort()) {
    const m = /^([a-z0-9][a-z0-9-]{0,31})\.(ts|js)$/.exec(f);
    if (!m) continue;
    const file = join(dir, f);
    const model = ((await import(pathToFileURL(file).href)) as { default?: VoiceAdapter }).default;
    if (!model || model.id !== m[1]) throw new Error(`${file}: the default export is the voice adapter "${m[1]}" (got ${model ? `"${String(model.id)}"` : 'none'})`);
    registerAdapter(model, file);
    ids.push(m[1]!);
  }
  return ids;
}

const ready = (): Promise<string[]> => (builtIn ??= loadAdapters(OWN_DIR));

export async function adapterIds(): Promise<string[]> {
  await ready();
  return [...REGISTRY.keys()].sort();
}

/** The adapter of that id, made with that config (checked here). An unknown id is an error that names the known ones. */
export async function voiceOf(id: string, config: AdapterConfig = {}): Promise<Voice> {
  await ready();
  const entry = REGISTRY.get(id);
  if (!entry) throw new Error(`no voice adapter "${id}": the adapters are ${(await adapterIds()).join(', ')}`);
  const { model } = entry;
  const info = model.describe(config);
  return {
    id: model.id,
    info,
    async say(text, lang, seed) {
      if (!info.langs.includes(lang)) throw new Error(`${model.id} (${info.voice}) does not speak "${lang}"; it speaks ${info.langs.join(', ')}`);
      const missing = model.needsEnv.filter((n) => !process.env[n]);
      if (missing.length > 0) throw new NoKeyError(model.id, missing);
      const env = Object.fromEntries(model.needsEnv.map((n) => [n, process.env[n]!]));
      const pcm = await model.say({ text, lang, seed, config, env });
      if (pcm.samples.length === 0) throw new Error(`${model.id} gave no sound for "${text}"`);
      return pcm;
    },
  };
}
