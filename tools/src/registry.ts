/** The studio tool set: the registry the MCP server, the prompt box and the page's own edits all call. */
import { makeRegistry } from './define.ts';
import { studioArtifactAttach, studioArtifactDetach, studioArtifactsGet } from './artifacts.ts';
import { studioBedSet } from './bed.ts';
import { studioCityFlightSet } from './city.ts';
import { FLIGHT_TOOLS } from './flight.ts';
import { studioFramePlace, studioFrameRestore, studioFrameRetime, studioFrameSceneRead, studioFrameSceneSet, studioFrameShelve } from './frames.ts';
import { studioCameraKeysSet, studioEngineParamsSet, studioLayerAdd, studioLayerRemove, studioLayerSet, studioSentenceSet } from './layers.ts';
import { studioMasiaAttach, studioMasiaPorthole, studioMasiaSpan } from './masia.ts';
import { KEYFRAME_TOOLS } from './keyframes.ts';
import { NEURAL_TOOLS } from './neural.ts';
import { studioSceneSplit, studioScenesRelay, studioScenesRenumber } from './plans.ts';
import { studioSceneAdd, studioScenePark, studioSceneSet, studioScenesGet, studioScenesOrder } from './scenes.ts';
import { SOUND_TOOLS } from './sound.ts';
import { STEER_TOOLS } from './steer.ts';
import { VIEWER_TOOLS } from './viewer.ts';

export const REGISTRY = makeRegistry([
  studioScenesGet,
  studioSceneAdd,
  studioSceneSet,
  studioScenePark,
  studioScenesOrder,
  studioSceneSplit,
  studioScenesRenumber,
  studioScenesRelay,
  studioFramePlace,
  studioFrameShelve,
  studioFrameRestore,
  studioFrameRetime,
  studioFrameSceneRead,
  studioFrameSceneSet,
  studioCameraKeysSet,
  studioLayerSet,
  studioLayerAdd,
  studioLayerRemove,
  studioEngineParamsSet,
  studioSentenceSet,
  studioArtifactsGet,
  studioArtifactAttach,
  studioArtifactDetach,
  studioMasiaAttach,
  studioMasiaSpan,
  studioMasiaPorthole,
  studioBedSet,
  studioCityFlightSet,
  ...FLIGHT_TOOLS,
  ...VIEWER_TOOLS,
  ...SOUND_TOOLS,
  ...NEURAL_TOOLS,
  ...KEYFRAME_TOOLS,
  ...STEER_TOOLS,
]);
