/** The studio tool set: the registry the MCP server, the prompt box and the page's own edits all call. */
import { makeRegistry } from './define';
import { studioSceneAdd, studioScenePark, studioSceneSet, studioScenesGet, studioScenesOrder } from './scenes';

export const REGISTRY = makeRegistry([studioScenesGet, studioSceneAdd, studioSceneSet, studioScenePark, studioScenesOrder]);
export { callTool, resultText, type Registry, type ToolDef, type ToolResult } from './define';
