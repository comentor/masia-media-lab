import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { toolParams } from '../src/llm/loop';
import { MAX_DESCRIPTION_CHARS, REGISTRY, defineTool, makeRegistry } from '@masia-media-lab/studio-tools';

/** The tool names and input names the production studio tools have; this set keeps them. */
const EXPECTED = [
  'studio_scenes_get', 'studio_scene_add', 'studio_scene_set', 'studio_scene_park', 'studio_scenes_order',
  'studio_scene_split', 'studio_scenes_renumber', 'studio_scenes_relay',
  'studio_frame_place', 'studio_frame_shelve', 'studio_frame_restore', 'studio_frame_retime',
  'studio_frame_scene_read', 'studio_frame_scene_set',
  'studio_masia_attach', 'studio_masia_span', 'studio_masia_porthole', 'studio_bed_set',
  'studio_city_flight_set',
];

describe('tool registry', () => {
  it('has the production tool names, once each', () => {
    const names = REGISTRY.tools.map((t) => t.name);
    expect(new Set(names).size).toBe(names.length);
    expect(names.slice().sort()).toEqual(EXPECTED.slice().sort());
  });

  it('keeps every description under the limit', () => {
    for (const tool of REGISTRY.tools) {
      expect(tool.description.length, tool.name).toBeLessThanOrEqual(MAX_DESCRIPTION_CHARS);
      expect(tool.description.length, tool.name).toBeGreaterThan(40);
    }
  });

  it('marks reads as reads', () => {
    const reads = REGISTRY.tools.filter((t) => !t.write).map((t) => t.name).sort();
    expect(reads).toEqual(['studio_frame_scene_read', 'studio_scenes_get']);
  });

  it('turns every schema into JSON schema for the API, with eager input streaming on', () => {
    const params = toolParams(REGISTRY);
    expect(params).toHaveLength(REGISTRY.tools.length);
    for (const p of params) {
      expect(p.input_schema.type).toBe('object');
      expect(p.eager_input_streaming).toBe(true);
      expect(JSON.stringify(p.input_schema)).not.toContain('$schema');
    }
  });

  it('defineTool refuses an over-long description', () => {
    expect(() =>
      defineTool({ name: 'x', description: 'a'.repeat(MAX_DESCRIPTION_CHARS + 1), schema: z.object({}), write: false, run: async () => ({ success: true, message: '' }) }),
    ).toThrow(/limit/);
  });

  it('makeRegistry refuses two tools with one name', () => {
    const t = defineTool({ name: 'x', description: 'twice', schema: z.object({}), write: false, run: async () => ({ success: true, message: '' }) });
    expect(() => makeRegistry([t, t])).toThrow(/share a name/);
  });
});
