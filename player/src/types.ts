/**
 * The FilmSpec types the player renders.
 *
 * PROVISIONAL: a local copy of the FilmSpec v1 contract, kept until the `spec/` package is merged. Every other file in
 * `player/` imports its spec types from here, so the switch to `@mml/spec` is a one-line change in this file.
 */
export type Lang = string;
export type EaseName = 'linear' | 'inOutSine' | 'outCubic';
export type TransitionKind = 'cut' | 'crossfade' | 'dip';
export type Blend = 'normal' | 'screen' | 'multiply';
export type Params = Record<string, number | string | boolean>;

export interface CameraKey {
  tMs: number;
  x: number;
  y: number;
  zoom: number;
  rotDeg?: number;
  ease?: EaseName;
}

export interface VideoRetime {
  rate: number;
  segments?: { fromMs: number; toMs: number; rate: number }[];
}

export interface Layer {
  id: string;
  kind: 'image' | 'video' | 'text' | 'procedural';
  src?: string;
  generator?: string;
  params?: Params;
  startMs: number;
  endMs: number;
  z: number;
  opacity: number;
  blend?: Blend;
  fit?: 'cover' | 'contain';
  video?: VideoRetime;
  text?: { value: Record<Lang, string>; style: 'title' | 'caption' };
}

export interface Sentence {
  id: string;
  text: Record<Lang, string>;
  startMs: number;
  endMs: number;
}

export interface MasiaOverlay {
  startMs: number;
  endMs: number;
  seat: { x: number; y: number; scale: number; tiltDeg: number };
  porthole?: boolean;
}

export interface Scene {
  id: string;
  title: string;
  durMs: number;
  pauseMs: number;
  parked: boolean;
  sentences: Sentence[];
  layers: Layer[];
  camera: { keys: CameraKey[] };
  transitionIn: { kind: TransitionKind; ms: number };
  masia?: MasiaOverlay;
  shelf: Layer[];
}

export interface FilmSpec {
  version: 1;
  title: string;
  fps: 30 | 60;
  size: { w: number; h: number };
  languages: Lang[];
  scenes: Scene[];
  bed?: { src: string; gainDb: number; fadeInMs: number; fadeOutMs: number };
  draft: { version: number };
}
