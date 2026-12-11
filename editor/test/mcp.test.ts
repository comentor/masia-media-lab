import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildMcpServer } from '../src/mcp';
import { REGISTRY } from '@masia-media-lab/studio-tools';
import { bench, type Bench } from './helpers';

let b: Bench;
let client: Client;

beforeEach(async () => {
  b = await bench();
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await buildMcpServer(b.store).connect(serverSide);
  client = new Client({ name: 'test-client', version: '1.0.0' });
  await client.connect(clientSide);
});
afterEach(async () => {
  await client.close();
  await b.cleanup();
});

const textOf = (r: Awaited<ReturnType<Client['callTool']>>): Record<string, unknown> => {
  const content = r.content as Array<{ type: string; text: string }>;
  return JSON.parse(content[0]!.text) as Record<string, unknown>;
};

describe('MCP server', () => {
  it('lists every studio tool, with its description and an object input schema', async () => {
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(REGISTRY.tools.map((t) => t.name).sort());
    for (const tool of tools) {
      expect(tool.description?.length ?? 0, tool.name).toBeGreaterThan(0);
      expect(tool.description?.length ?? 0, tool.name).toBeLessThanOrEqual(600);
      expect(tool.inputSchema.type).toBe('object');
    }
  });

  it('marks read tools read-only', async () => {
    const { tools } = await client.listTools();
    const get = tools.find((t) => t.name === 'studio_scenes_get');
    expect(get?.annotations?.readOnlyHint).toBe(true);
    expect(tools.find((t) => t.name === 'studio_scene_add')?.annotations?.readOnlyHint).toBe(false);
  });

  it('reads the film and writes through the same tools, and the file on disk changes', async () => {
    const read = textOf(await client.callTool({ name: 'studio_scenes_get', arguments: {} }));
    expect(read['draftVersion']).toBe(0);
    const write = await client.callTool({ name: 'studio_scene_set', arguments: { scene: 's01', title: 'From MCP', expectedDraftVersion: 0 } });
    expect(write.isError).toBe(false);
    expect(textOf(write)['draftVersion']).toBe(1);
    expect((await b.spec()).scenes[0]!.title).toBe('From MCP');
  });

  it('answers a refusal as an error result the client can read, and changes nothing', async () => {
    const r = await client.callTool({ name: 'studio_scene_set', arguments: { scene: 's99', title: 'x' } });
    expect(r.isError).toBe(true);
    expect(textOf(r)['message']).toContain('s99');
    expect(await b.version()).toBe(0);
  });

  it('logs the call with the client name so the page can show who edited', async () => {
    await client.callTool({ name: 'studio_scene_park', arguments: { scene: 's02', parked: true } });
    const entry = (await b.store.readLog()).at(-1);
    expect(entry).toMatchObject({ tool: 'studio_scene_park', actor: 'mcp', client: 'test-client', mode: 'write' });
    expect(entry?.version).toEqual({ from: 0, to: 1 });
  });
});
