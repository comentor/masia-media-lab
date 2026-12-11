/** What the recorder leaves behind and the encoder reads: one folder, one timeline file. */
import { resolve } from 'node:path';
import { PACKAGE_DIR } from '../src/config';

export const RUN_DIR = resolve(PACKAGE_DIR, '.work/demo-run');
export const TIMELINE_FILE = resolve(RUN_DIR, 'timeline.json');
export const FRAMES_DIR = resolve(RUN_DIR, 'frames');
export const SIZE = { w: 1440, h: 900 } as const;

/** One moment worth looking at, in seconds from the moment the recorder opened the page. */
export interface Mark {
  /** `ready` page drawn, `type` a prompt starts being typed, `sent` the prompt goes to Claude Code, `entry` a tool call
   *  reached the change log, `done` Claude Code answered, `play` the film starts playing in the preview, `end` the last frame worth keeping. */
  kind: 'ready' | 'type' | 'sent' | 'entry' | 'done' | 'play' | 'end';
  t: number;
  /** For `entry`: how much text the entry shows (how long it takes to read). */
  chars?: number;
  /** For `entry`: the tool name. */
  tool?: string;
  prompt?: number;
}

export interface PromptRun {
  text: string;
  turns: number;
  /** Seconds of wall time from sending the prompt to its answer. */
  wallSeconds: number;
  /** What this prompt cost, as the page shows it after the run (Claude Code's own figure). */
  costUsd: number;
  answer: string;
}

export interface DemoTimeline {
  /** The recorded frames: `frames/<index, 6 digits>.jpg` in RUN_DIR, each shown from its time (seconds, same clock as the marks) until the next. */
  frames: number[];
  size: { w: number; h: number };
  marks: Mark[];
  prompts: PromptRun[];
  /** Tool calls the session made, by what the change log recorded. */
  calls: { total: number; reads: number; previews: number; writes: number; refused: number };
  /** The model the Claude Code session ran on (pinned by the recorder). */
  model: string;
  /** Sum of the per-prompt costs. */
  totalCostUsd: number;
  /** Sum of the per-prompt wall seconds. */
  wallSeconds: number;
  /** The film's length before the first prompt and after the last, in milliseconds. */
  film: { fromMs: number; toMs: number };
}
