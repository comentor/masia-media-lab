/**
 * Types of the four data artifacts (words, gags, strips, sprites) and the film's copies of them. The scene reads only these
 * types, so a layer can swap any file for its own as long as the shape holds.
 */
import wordsJson from '../data/words.json';
import gagsJson from '../data/gags.json';
import stripsJson from '../data/strips.json';
import spritesJson from '../data/sprites.json';

export type Vec2 = [number, number];

export interface Word {
  text: string;
  /** ms from the start of its page */
  startMs: number;
  endMs: number;
}
export interface WordsPage {
  /** where the page starts in the narration of the whole film, ms (informational) */
  startMs: number;
  pageMs: number;
  words: Word[];
}
export interface WordsData {
  pages: { '8': WordsPage; '9': WordsPage };
}

export type Role = 'dad' | 'mom' | 'elder' | 'little' | 'dog';
export type WindowSlot = 'rear' | 'front';

export interface GagAction {
  id: string;
  kind: 'seat' | 'seat-pose' | 'seat-prop' | 'window-prop' | 'street' | 'bubble' | 'bubble-empty' | 'gag' | 'wiper' | 'tape';
  who: string;
  /** word refs, see the note of gags.json */
  from: string;
  to?: string;
  fromText?: string;
  toText?: string;
  motion?: string;
  dir?: string;
  hz?: number;
  cell?: number;
  sprite?: string;
  pic?: string;
  attach?: { seat?: string; at: Vec2 };
  flyFrom?: { seat?: string; at: Vec2 };
  flyMs?: number;
  propMotion?: string;
  angleDeg?: number;
  tiltFromDeg?: number;
  persist?: boolean;
  place?: { window: WindowSlot; cx: number; cy: number };
  enter?: string;
  flip?: boolean;
  draw?: DrawSpec;
  with?: string[];
  gag?: string;
  label: string;
}
export interface GagsData {
  freeze: string;
  bumps: { at: string; text?: string }[];
  bubbleUntil: string;
  actions: GagAction[];
}

export interface DrawSpec {
  ref: 'seat-w' | 'seat-h' | 'window-w' | 'frame' | 'car';
  axis: 'w' | 'h' | 'long';
  frac: number;
}

/** One image of a sprite pack. `rect` is where the (possibly smaller) copy sits in the atlas; `w`, `h` the size of the cut in source px. */
export interface Frame {
  kind: string;
  pack: string;
  rect: [number, number, number, number];
  w: number;
  h: number;
  ox?: number;
  oy?: number;
  srcW?: number;
  srcH?: number;
  seat?: Role;
  head?: { box: [number, number, number, number]; face?: [number, number, number, number] };
  headShift?: Vec2;
  window?: WindowSlot;
  z?: number;
  seed?: number;
  idle?: string;
  neutralCell?: number | null;
  looks?: Record<string, string>;
  underlay?: string;
  spill?: WindowSlot;
  hides?: string[];
  pivot?: string;
  pivotFrac?: Vec2;
  draw?: DrawSpec;
  facing?: string;
  ground?: string;
  step?: { px: number; hz: number };
  oncoming?: number;
}
export interface SpritesData {
  frame: { w: number; h: number };
  car: { w: number; h: number; turnPts: Vec2[] };
  street: Record<'far' | 'mid' | 'near', { w: number; h: number; period: number }>;
  road: { ground: Record<string, number>; depthK: Record<string, number> };
  windows: Record<WindowSlot, { mask: [number, number, number, number]; interior: string }>;
  packs: Record<string, { w: number; h: number }>;
  frames: Record<string, Frame>;
}

export interface StripOverlay {
  kind: 'glow' | 'rain';
  at?: Vec2;
  rFrac?: number;
  rgb: [number, number, number];
  alpha: number;
  blend?: string;
  count?: number;
  lenPx?: number;
  slantDeg?: number;
  speedPxS?: number;
  speedJitter?: number;
  widthPx?: number;
  seed?: number;
}
export interface StripPanel {
  id: string;
  /** "<page>:<word index>": the panel lands on the start of this word */
  word: string;
  wordText?: string;
  tier: number;
  w: number;
  from: 'left' | 'right';
  focus?: Vec2;
  zoom?: number;
  overlays?: StripOverlay[];
}
export interface StripsData {
  tiers: number[];
  panels: StripPanel[];
  masia: { tier: number; fillPanel: string };
  shadow: { dxPx: number; dyPx: number; blurPx: number; alpha: number; rgb: [number, number, number] };
  paperRgb: [number, number, number];
  inkRgb: [number, number, number];
}

export interface PickupData {
  words: WordsData;
  gags: GagsData;
  strips: StripsData;
  sprites: SpritesData;
}

/** The film's data files. */
export const FILM_DATA: PickupData = {
  words: wordsJson as unknown as WordsData,
  gags: gagsJson as unknown as GagsData,
  strips: stripsJson as unknown as StripsData,
  sprites: spritesJson as unknown as SpritesData,
};
