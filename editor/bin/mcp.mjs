#!/usr/bin/env node
// Starts the MCP server from TypeScript source without a build step: `node editor/bin/mcp.mjs [--spec film.json]`.
import { register } from 'tsx/esm/api';

register();
const { main } = await import('../src/mcp.ts');
await main();
