/** The papyrus engine: scene 11 of the film, the comic page coming apart, a cosmic scroll unrolled, letter stones settling. */
export {
  LANGS,
  PAPYRUS_DEFAULTS,
  PapyrusParamsSchema,
  parsePapyrusParams,
  phraseOf,
  timelineOf,
  wordsRef,
  type Lang,
  type PapyrusParams,
  type PapyrusParamsInput,
  type Timeline,
} from './params.ts';
export {
  DECOYS,
  SHEET_EDGE_PX,
  lastFrameSec,
  papyrusFrame,
  papyrusState,
  preparePapyrus,
  renderPapyrus,
  type GlyphMap,
  type PapyrusFrameState,
  type PapyrusInputs,
  type PreparedPapyrus,
} from './scene.ts';
export * from './motion.ts';
export { poseRotate, stoneFromGlb, type StoneFace, type StoneShape, type V3 } from './glb.ts';
export { FILM_FILE, GENERATOR_ID, type Artifact } from './artifacts.ts';
