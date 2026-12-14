import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { toolParams } from '../src/llm/loop';
import { MAX_DESCRIPTION_CHARS, REGISTRY, defineTool, makeRegistry } from '@masia-media-lab/studio-tools';

/** The tool names the production studio tools have, and the scene-editing ones this set adds (layers, engine params, camera keys, sentences, artifacts, neural passes, keyframes, steered clips, sound). */
const EXPECTED = [
  'studio_scenes_get', 'studio_scene_add', 'studio_scene_set', 'studio_scene_park', 'studio_scenes_order',
  'studio_scene_split', 'studio_scenes_renumber', 'studio_scenes_relay',
  'studio_frame_place', 'studio_frame_shelve', 'studio_frame_restore', 'studio_frame_retime',
  'studio_frame_scene_read', 'studio_frame_scene_set',
  'studio_masia_attach', 'studio_masia_span', 'studio_masia_porthole', 'studio_bed_set',
  'studio_city_flight_set', 'studio_flight_get', 'studio_flight_keys_set', 'studio_flight_reset', 'studio_scene_render',
  'studio_viewer_set', 'studio_viewer_clear',
  'studio_layer_set', 'studio_layer_add', 'studio_layer_remove', 'studio_engine_params_set', 'studio_camera_keys_set', 'studio_sentence_set',
  'studio_artifacts_get', 'studio_artifact_attach', 'studio_artifact_detach',
  'studio_neural_attach', 'studio_neural_run_add', 'studio_neural_pick', 'studio_neural_get',
  'studio_keyframe_add', 'studio_keyframe_propose', 'studio_keyframe_approve', 'studio_segment_run', 'studio_keyframes_get',
  'studio_steer_step', 'studio_steer_pick', 'studio_steer_get',
  'studio_audio_get', 'studio_voice_take_add', 'studio_voice_take_pick', 'studio_voice_take_remove',
  'studio_sfx_add', 'studio_sfx_set', 'studio_sfx_remove', 'studio_mix_set',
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
    expect(reads).toEqual(['studio_artifacts_get', 'studio_audio_get', 'studio_flight_get', 'studio_frame_scene_read', 'studio_keyframes_get', 'studio_neural_get', 'studio_scenes_get', 'studio_steer_get']);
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

  it('shows a model exactly this tool list (names, descriptions, input schemas): a change to it is a reviewed change to this file', async () => {
    await expect(JSON.stringify(toolParams(REGISTRY), null, 2) + '\n').toMatchFileSnapshot('./__snapshots__/model-tools.json');
  });

  it('previews every write that has no plan of its own before it writes: the description says so', () => {
    const previewed = REGISTRY.tools.filter((t) => t.write && 'apply' in t.schema.shape).map((t) => t.name);
    for (const name of ['studio_layer_set', 'studio_layer_add', 'studio_layer_remove', 'studio_engine_params_set', 'studio_camera_keys_set', 'studio_sentence_set', 'studio_artifact_attach', 'studio_artifact_detach',
      'studio_voice_take_add', 'studio_voice_take_pick', 'studio_voice_take_remove', 'studio_sfx_add', 'studio_sfx_set', 'studio_sfx_remove', 'studio_mix_set',
      'studio_steer_step', 'studio_steer_pick', 'studio_flight_keys_set', 'studio_flight_reset']) {
      expect(previewed, name).toContain(name);
      expect(REGISTRY.get(name)!.description, name).toContain('apply: true');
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
