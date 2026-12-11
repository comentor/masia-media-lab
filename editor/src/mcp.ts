/**
 * The studio tools as an MCP server over stdio: point Claude Code (or any MCP client) at this file and it edits the film
 * spec the way the production studio tools edited the film. The page in `app/` watches the file and updates live.
 *
 * stdout carries the protocol: anything for a human goes to stderr.
 */
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { pathToFileURL } from 'node:url';
import { openStore, resolveDemo, resolveSpecPath } from './config';
import type { SpecStore } from './store';
import { callTool, resultText, type Registry } from './tools/define';
import { REGISTRY } from './tools';

export function buildMcpServer(store: SpecStore, registry: Registry = REGISTRY): McpServer {
  const server = new McpServer({ name: 'mml-editor', version: '0.1.0' });
  for (const tool of registry.tools) {
    server.registerTool(
      tool.name,
      {
        description: tool.description,
        inputSchema: tool.schema.shape,
        annotations: { readOnlyHint: !tool.write, openWorldHint: false },
      },
      async (args) => {
        const client = server.server.getClientVersion()?.name;
        const { result } = await callTool(registry, tool.name, args, { store, actor: 'mcp', ...(client ? { client } : {}) });
        return { content: [{ type: 'text' as const, text: resultText(result) }], isError: !result.success };
      },
    );
  }
  return server;
}

export async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const specPath = resolveSpecPath(args, process.env);
  const store = await openStore(specPath, resolveDemo(args, process.env));
  const server = buildMcpServer(store);
  await server.connect(new StdioServerTransport());
  console.error(`mml-editor MCP server ready, editing ${specPath}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
