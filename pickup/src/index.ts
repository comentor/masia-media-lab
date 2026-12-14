/** The pickup engine: scenes 8 and 9 of the film as one deterministic 2D canvas render. */
export { DESIGN_H, DESIGN_W, FILM_PARAMS, PICKUP_GENERATOR_ID, PickupParamsSchema, artifactParams, pickupParams } from './params.ts';
export type { PickupParams, PickupParamsInput } from './params.ts';
export { FILM_DATA } from './data.ts';
export type { Frame, GagAction, PickupData, Role, StripsData, SpritesData, Word, WordsData } from './data.ts';
export { bindTimeline, heldTime, resolveRef, sceneTime } from './timeline.ts';
export type { BoundAction, Timeline } from './timeline.ts';
export { carGeom, carPathPx, layerShiftPx, pageMs, pickupFrame, roadHeight, sceneClock, stripsGeom } from './scene.ts';
export type { PickupFrame, StripState, WheelState } from './scene.ts';
export { coverCrop, drawPickup } from './draw.ts';
export type { DrawOptions, ImageLike, PickupAssets } from './draw.ts';
export { PICKUP_ARTIFACTS, imageIds, loadPickupAssets, packagePath } from './assets.ts';
export type { ArtifactEntry, LoadOptions } from './assets.ts';
export { WHEEL_LOOK, wheelParts } from './wheel.ts';
export type { WheelOptions, WheelParts } from './wheel.ts';
