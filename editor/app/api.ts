/** The page's line to the local server: one event stream in, tool calls and prompts out. */
import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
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
}

export function useEditorState(): EditorState {
  const [connected, setConnected] = useState(false);
  const [spec, setSpec] = useState<FilmSpec | null>(null);
  const [log, setLog] = useState<LogEntry[]>([]);
  const [hello, setHello] = useState<Hello | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [run, dispatch] = useReducer(reduceRun, IDLE_RUN);

  useEffect(() => {
    const source = new EventSource('/api/events');
    source.onopen = () => setConnected(true);
    source.onerror = () => setConnected(false);
    source.addEventListener('hello', (e) => setHello(JSON.parse((e as MessageEvent<string>).data) as Hello));
    source.addEventListener('spec', (e) => setSpec(JSON.parse((e as MessageEvent<string>).data) as FilmSpec));
    source.addEventListener('log', (e) => setLog(JSON.parse((e as MessageEvent<string>).data) as LogEntry[]));
    source.addEventListener('file-error', (e) => setFileError((JSON.parse((e as MessageEvent<string>).data) as { message: string | null }).message));
    source.addEventListener('run', (e) => dispatch(JSON.parse((e as MessageEvent<string>).data) as RunEvent));
    return () => source.close();
  }, []);

  return { connected, spec, log, hello, fileError, run };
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
