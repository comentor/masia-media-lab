/**
 * The FilmSpec types the player renders. They come from `@masia-media-lab/spec` (the single home of the contract); this file
 * only gives them the short names the rest of `player/` uses.
 */
import type { Ease, FilmSpec, Layer, Masia, Transition } from '@masia-media-lab/spec';

export type { FilmSpec, Scene, Layer, Sentence, CameraKey, Camera, Bed, GeneratorId, MaskCircle } from '@masia-media-lab/spec';

export type Lang = string;
export type EaseName = Ease;
export type TransitionKind = Transition['kind'];
export type Blend = NonNullable<Layer['blend']>;
export type Params = NonNullable<Layer['params']>;
/** A video layer's retime: a constant rate with an offset, or piecewise source-range segments. */
export type VideoRetime = NonNullable<Layer['video']>;
export type MasiaOverlay = Masia;
export type FilmSize = FilmSpec['size'];
