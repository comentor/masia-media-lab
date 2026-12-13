/**
 * The swappable part of a neural pass: the model. An adapter takes a control pack (`pack.ts`) and gives back one picture per frame of it;
 * everything around it (reading the pack, the checks, the record) is the pass's own (`pass.ts`), so a model is changed by changing the
 * adapter and nothing else. The command picks one by id: `--adapter <id>`.
 *
 *   comfy-wan   WAN 2.2 Fun Control through a ComfyUI on this machine (adapters/comfy-wan.ts); asks it to free the card after the run
 *   fake        no model and no GPU: the pack's own frames, re-graded with a seeded grain (adapters/fake.ts), for tests and CI
 */
import { comfyWanAdapter } from './adapters/comfy-wan.ts';
import { fakeAdapter } from './adapters/fake.ts';
import type { ControlPack } from './pack.ts';

export interface RunOptions {
  /** A folder the adapter may keep its own files in (the job's state, the control video). */
  readonly out: string;
  readonly seed: number;
  /** The rate the clip is meant to play at. */
  readonly fps: number;
  readonly prompt?: string;
  readonly progress?: (line: string) => void;
}

export interface RunResult {
  /** The model as the record names it (for the fake: `fake`). */
  readonly model: string;
  /** PNG bytes, one per frame of the pack, in its order. */
  readonly frames: readonly Uint8Array[];
  readonly wallTimeS: number;
  /** What the adapter wants on the record about the run (the job's id, whether the card was freed). */
  readonly notes: readonly string[];
}

export interface AdapterInfo {
  readonly id: string;
  /** The model it runs. */
  readonly model: string;
  /** What it needs to run: a GPU worker at an address, or nothing. */
  readonly needs: 'gpu-worker' | 'nothing';
  /** Whether the same pack and seed give the same bytes. */
  readonly deterministic: boolean;
  readonly what: string;
}

export interface NeuralAdapter {
  readonly id: string;
  describe(): AdapterInfo;
  run(controlPack: ControlPack, opts: RunOptions): Promise<RunResult>;
}

/** What an adapter is made with: the command's own settings for it (`--url`, `--model`, ...), each adapter reading the ones it knows. */
export type AdapterConfig = Readonly<Record<string, string | number | boolean | undefined>>;
export type AdapterFactory = (config: AdapterConfig) => NeuralAdapter;

const REGISTRY = new Map<string, AdapterFactory>();

/** Adds an adapter to the registry. An id is taken once: registering it again is an error, not a replacement. */
export function registerAdapter(id: string, factory: AdapterFactory): void {
  if (!/^[a-z0-9][a-z0-9-]{0,31}$/.test(id)) throw new Error(`an adapter id is short and lower-case, got "${id}"`);
  if (REGISTRY.has(id)) throw new Error(`the adapter "${id}" is registered already`);
  REGISTRY.set(id, factory);
}

export const adapterIds = (): string[] => [...REGISTRY.keys()].sort();

/** The adapter of that id, made with that config. An unknown id is an error that names the known ones. */
export function adapterOf(id: string, config: AdapterConfig = {}): NeuralAdapter {
  const factory = REGISTRY.get(id);
  if (!factory) throw new Error(`no adapter "${id}": the adapters are ${adapterIds().join(', ')}`);
  const adapter = factory(config);
  if (adapter.id !== id) throw new Error(`the adapter registered as "${id}" calls itself "${adapter.id}"`);
  return adapter;
}

registerAdapter('comfy-wan', comfyWanAdapter);
registerAdapter('fake', fakeAdapter);
