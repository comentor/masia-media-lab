#!/usr/bin/env node
// Starts the MCP server from TypeScript source without a build step: `node editor/bin/mcp.mjs [--spec film.json]`.
// main() registers the scene engines' params first (src/engines.ts), so an edit of an engine layer is checked as in the editor.
import { register } from 'tsx/esm/api';

register();
const { main } = await import('../src/mcp.ts');
await main();
