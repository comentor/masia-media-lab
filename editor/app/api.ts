/** The page's line to the local server: one event stream in, tool calls and prompts out. */
import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import type { KeyStatus } from '@masia-media-lab/keys';
import type { FilmSpec } from '@masia-media-lab/spec';
import type { RunEvent } from '../src/llm/loop';
import type { LogEntry } from '@masia-media-lab/studio-tools';
import { IDLE_RUN, reduceRun, type RunView } from './run-view';

export interface ToolInfo {
  name: string;
  description: string;
  write: boolean;
}

export interface Hello {
  file: string;
  /** Who answers the prompt box: `api` (a key), `cli` (Claude Code on the person's sign-in) or `off` (with the commands to turn it on). */
  llm: { configured: true; mode: 'api' | 'cli'; label: string } | { configured: false; mode: 'off'; label: string; help: string };
  /** One-click prompts written for the film being served. */
  suggestions: string[];
  /** Whether "reset demo" is offered: only when the editor runs on its own demo film, never on a film file the person chose. */
  canReset: boolean;
  tools: ToolInfo[];
  /** Every generator id the spec knows. */
  generators?: string[];
  /** The params schema (JSON Schema) of each generator that has one; a generator not listed takes any number, string or boolean. */
  engines?: Record<string, EngineSchema>;
  /** The engine params of the film the draft was opened from, per scene and layer: what resetting a param puts back. */
  filmParams?: Record<string, Record<string, Record<string, number | string | boolean>>>;
  /** The engine packages' own viewers, by generator id: `local` is served by the editor (`/viewers/<id>/`), `pages` is the published copy. */
  viewers?: Record<string, ViewerLinks>;
  /** The Blender scenes a package renders: a layer whose viewer names one gets the Blender panel. */
  blenderScenes?: string[];
  /** The pages that fly a Blender scene's world at full scale, by scene: `href` is served by the editor, `generators` the engines the scene stands in for. */
  explorers?: Record<string, WorldExplorer>;
  /** Whether the server keeps provider keys: the Keys panel is offered only then. */
  keysPanel?: boolean;
}

export interface WorldExplorer {
  href: string;
  generators: string[];
}

export interface ViewerLinks {
  local: string;
  pages?: string;
}

/** The part of a JSON Schema the inspector reads to draw one field per param. */
export interface ParamSchema {
  type?: string | string[];
  enum?: unknown[];
  minimum?: number;
  maximum?: number;
  default?: unknown;
  description?: string;
  /** Set on a param that names an artifact of the scene: true, or the artifact kinds it takes. */
  artifact?: true | string[];
  /** What the engine says to show besides the doc (its zod metadata): a human label, the unit of the value, the group. */
  title?: string;
  unit?: string;
  group?: string;
  /** What a hand edit of the param also writes (zod metadata of the engine): the sphere's `open` stops its ramp, `openAtS: -1`. */
  alsoSet?: Record<string, number | string | boolean>;
}

export interface EngineSchema {
  type?: string;
  properties?: Record<string, ParamSchema>;
  /** The artifact ids the engine reads by itself, without a param naming them (`registerEngineReads` in the spec). */
  reads?: string[];
}

export interface ToolAnswer {
  success: boolean;
  message: string;
  [key: string]: unknown;
}

export interface EditorState {
  connected: boolean;
  spec: FilmSpec | null;
  log: LogEntry[];
  hello: Hello | null;
  /** Why the film file cannot be read right now (the page keeps showing the last good film), null while it can. */
  fileError: string | null;
  run: RunView;
  /** The last frame count of a single-scene render (`studio_scene_render`), as the server hears it from the export. */
  render: RenderProgress | null;
}

export interface RenderProgress {
  scene: string;
  done: number;
  total: number;
}

export function useEditorState(): EditorState {
  const [connected, setConnected] = useState(false);
  const [spec, setSpec] = useState<FilmSpec | null>(null);
  const [log, setLog] = useState<LogEntry[]>([]);
  const [hello, setHello] = useState<Hello | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [run, dispatch] = useReducer(reduceRun, IDLE_RUN);
  const [render, setRender] = useState<RenderProgress | null>(null);

  useEffect(() => {
    const source = new EventSource('/api/events');
    source.onopen = () => setConnected(true);
    source.onerror = () => setConnected(false);
    source.addEventListener('hello', (e) => setHello(JSON.parse((e as MessageEvent<string>).data) as Hello));
    source.addEventListener('spec', (e) => setSpec(JSON.parse((e as MessageEvent<string>).data) as FilmSpec));
    source.addEventListener('log', (e) => setLog(JSON.parse((e as MessageEvent<string>).data) as LogEntry[]));
    source.addEventListener('file-error', (e) => setFileError((JSON.parse((e as MessageEvent<string>).data) as { message: string | null }).message));
    source.addEventListener('run', (e) => dispatch(JSON.parse((e as MessageEvent<string>).data) as RunEvent));
    source.addEventListener('render', (e) => setRender(JSON.parse((e as MessageEvent<string>).data) as RenderProgress));
    return () => source.close();
  }, []);

  return { connected, spec, log, hello, fileError, run, render };
}

/**
 * A POST to the local server. An answer the server gives on purpose (`{ ok: false, help }`, such as "stop the running
 * prompt first") comes back as data; a failed request (`{ error }`, a status without a body) is thrown with its message.
 */
export async function post<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const data = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  if (!res.ok && typeof data?.['ok'] !== 'boolean') {
    throw new Error(typeof data?.['error'] === 'string' ? data['error'] : `The editor server answered ${res.status}.`);
  }
  return data as T;
}

/** What the Blender panel gets back: the frame and the seconds it took, or what is missing and the command that fixes it. */
export type BlenderFrameAnswer =
  | { ok: true; image: string; seconds: number; frame: number; atS: number; path: string; size: string; samples: number }
  | { ok: false; reason: string; run?: string };

/** One frame of a layer's Blender viewer at the playhead (scene time), rendered by the package that declares the scene. */
export const renderBlenderFrame = (scene: string, layer: string, atMs: number): Promise<BlenderFrameAnswer> => post('/api/blender/frame', { scene, layer, atMs });

/** A studio tool call from the page: the same tools and the same log as the model and the MCP client. */
export async function callStudioTool(name: string, args: Record<string, unknown>): Promise<ToolAnswer> {
  return (await post<{ result: ToolAnswer }>('/api/tool', { name, args })).result;
}

export interface PromptAnswer {
  ok: boolean;
  configured?: boolean;
  busy?: boolean;
  runId?: string;
  help?: string;
}
export const sendPrompt = (prompt: string): Promise<PromptAnswer> => post('/api/prompt', { prompt });
export const stopRun = (): Promise<unknown> => post('/api/stop', {});
export const resetDemo = (): Promise<{ ok: boolean; help?: string }> => post('/api/reset', {});

/** The Keys panel's view: every provider's status and the last four characters of its key, never a key. */
export interface KeysView {
  /** The keys file, with the home folder as `~`. */
  file: string;
  providers: KeyStatus[];
  /** Why the keys file cannot be read, when it cannot. */
  problem?: string;
}
export type KeysAnswer = ({ ok: true } & KeysView) | { ok: false; help?: string };

export async function getProviderKeys(): Promise<KeysView> {
  const res = await fetch('/api/keys', { cache: 'no-store' });
  if (!res.ok) throw new Error(`The editor server answered ${res.status} for the keys.`);
  return (await res.json()) as KeysView;
}
export const saveProviderKey = (env: string, value: string): Promise<KeysAnswer> => post('/api/keys', { env, value });
export const deleteProviderKey = (env: string): Promise<KeysAnswer> => post('/api/keys/delete', { env });

/** Short-lived notices ("refused: the film moved on") for edits made from the page. */
export function useToasts(): { toasts: { id: number; text: string; bad: boolean }[]; push: (text: string, bad: boolean) => void } {
  const [toasts, setToasts] = useState<{ id: number; text: string; bad: boolean }[]>([]);
  const next = useRef(1);
  const push = useCallback((text: string, bad: boolean) => {
    const id = next.current++;
    setToasts((t) => [...t.slice(-3), { id, text, bad }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), bad ? 7000 : 3000);
  }, []);
  return { toasts, push };
}
