/** The studio tool set: the registry the MCP server, the prompt box and the page's own edits all call. */
import { makeRegistry } from './define.ts';
import { studioBedSet } from './bed.ts';
import { studioCityFlightSet } from './city.ts';
import { studioFramePlace, studioFrameRestore, studioFrameRetime, studioFrameSceneRead, studioFrameSceneSet, studioFrameShelve } from './frames.ts';
import { studioMasiaAttach, studioMasiaPorthole, studioMasiaSpan } from './masia.ts';
import { studioSceneSplit, studioScenesRelay, studioScenesRenumber } from './plans.ts';
import { studioSceneAdd, studioScenePark, studioSceneSet, studioScenesGet, studioScenesOrder } from './scenes.ts';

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
  studioMasiaAttach,
  studioMasiaSpan,
  studioMasiaPorthole,
  studioBedSet,
  studioCityFlightSet,
]);
