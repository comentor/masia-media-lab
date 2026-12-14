/** The comic-flip engine: scene 10 of the film, comic panels turning over piece by piece on the words of the narration. */
export {
  COMIC_FLIP_DEFAULTS,
  ComicFlipParamsSchema,
  LANGS,
  PANEL_IDS,
  panelParams,
  parseComicFlipParams,
  withPlayingLang,
  wordsRef,
  type ComicFlipParams,
  type ComicFlipParamsInput,
  type Lang,
  type PanelId,
} from './params.ts';
export {
  comicFlipFrame,
  comicFlipState,
  lastFrameSec,
  panelCrop,
  piecesMask,
  prepareComicFlip,
  renderComicFlip,
  type ComicFlipInputs,
  type ComicFlipState,
  type PanelState,
  type PlannedPanel,
  type PlannedPiece,
  type PreparedComicFlip,
} from './scene.ts';
export { LayoutSchema, parseLayout, type Layout, type LayoutRect } from './layout.ts';
export { distToPolygon, insidePolygon, islandAt, islandCentre, lattice, windowPieces, type Lattice, type LatticeSpec, type Piece } from './lattice.ts';
export { editDistance, findWord, normWord, parseWordTable, wordMatches, type MatchRule, type Word, type WordTable } from './words.ts';
export { blank, crop, maxDiff, sampleInto, type Rgba } from './image.ts';
export { GENERATOR_ID } from './artifacts.ts';
