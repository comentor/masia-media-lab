import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const FILM_DIR = fileURLToPath(new URL('..', import.meta.url));
/** The folder that holds every example (this one and its siblings). */
export const EXAMPLES_DIR = fileURLToPath(new URL('../..', import.meta.url));
export const ROOT_DIR = fileURLToPath(new URL('../../..', import.meta.url));
export const DOCS_DIR = fileURLToPath(new URL('../../../docs/', import.meta.url));

export const readJson = <T>(rel: string): T =>
  JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8')) as T;

export interface Scene {
  scene: number;
  startSec: number;
  endSec: number;
  label: string;
  engine: string;
  harness: string;
}
export interface Scenes {
  cutDurationSec: number;
  scenes: Scene[];
}
export interface Segment {
  scene: number;
  start: number;
  end: number;
  says: string;
}
export interface Segments {
  crossfadeSec: number;
  segments: Segment[];
}
export interface Clips {
  crossfadeSec: number;
  clips: { scene: number; start: number; dur: number }[];
}
export interface Stills {
  stills: { scene: number; t: number; shows: string }[];
}

/** 0:28 for 28.02, rounded the way the README table is written. */
export const clock = (sec: number): string => {
  const s = Math.round(sec);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

export const pad2 = (n: number): string => String(n).padStart(2, '0');
