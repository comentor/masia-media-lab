/** The studio tool set: the registry the MCP server, the prompt box and the page's own edits all call. */
import { makeRegistry } from './define';
import { studioBedSet } from './bed';
import { studioFramePlace, studioFrameRestore, studioFrameRetime, studioFrameSceneRead, studioFrameSceneSet, studioFrameShelve } from './frames';
import { studioMasiaAttach, studioMasiaPorthole, studioMasiaSpan } from './masia';
import { studioSceneSplit, studioScenesRelay, studioScenesRenumber } from './plans';
import { studioSceneAdd, studioScenePark, studioSceneSet, studioScenesGet, studioScenesOrder } from './scenes';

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
]);
export { callTool, resultText, type Registry, type ToolDef, type ToolResult } from './define';
