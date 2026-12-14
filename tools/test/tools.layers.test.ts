import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { layerAdd, registerEngineReads, validate, type FilmSpec } from '@masia-media-lab/spec';
import { REGISTRY } from '../src/index.ts';
import type { ToolResult } from '../src/index.ts';
import { bench, film, type Bench } from './helpers';

/** The short film with a `sphere` layer, `ball`, on s01: an engine whose package registers no params schema here (draft version 1). */
function withSphere(): FilmSpec {
  const out = layerAdd(film(), { sceneId: 's01', layer: { id: 'ball', kind: 'procedural', generator: 'sphere', params: {}, startMs: 0, endMs: 6_700 } }, { expectedDraftVersion: 0 });
  if (!out.ok) throw new Error(out.message);
  return out.spec;
}

let b: Bench;
beforeEach(async () => {
  b = await bench();
});
afterEach(async () => {
  await b.cleanup();
});

const s01 = async () => (await b.spec()).scenes[0]!;
const errors = async (): Promise<string[]> => validate(await b.spec()).filter((p) => p.severity === 'error').map((p) => p.message);

/** Preview, then write with the preview's planHash: the path the inspector and a model both take. */
async function applied(name: string, args: Record<string, unknown>): Promise<ToolResult> {
  const preview = await b.call(name, args);
  expect(preview, `${name} preview`).toMatchObject({ success: true, preview: true });
  return b.call(name, { ...args, apply: true, planHash: preview['planHash'] });
}

describe('studio_layer_set', () => {
  it('previews without writing, then writes what the preview showed', async () => {
    const args = { scene: 's01', layer: 'stars-near', opacity: 0.4, blend: 'multiply' };
    const preview = await b.call('studio_layer_set', args);
    expect(preview).toMatchObject({ success: true, preview: true, draftVersion: 0 });
    expect(preview['changes']).toEqual(['layer set s01/stars-near opacity: 1 -> 0.4', 'layer set s01/stars-near blend: screen -> multiply']);
    expect(await b.version()).toBe(0);
    const r = await b.call('studio_layer_set', { ...args, apply: true, planHash: preview['planHash'] });
    expect(r).toMatchObject({ success: true, draftVersion: 1 });
    expect((await s01()).layers.find((l) => l.id === 'stars-near')).toMatchObject({ opacity: 0.4, blend: 'multiply' });
  });

  it('refuses to write without a preview, and refuses a planHash made for something else', async () => {
    expect(await b.call('studio_layer_set', { scene: 's01', layer: 'sky', opacity: 0.5, apply: true })).toMatchObject({ success: false, code: 'PLAN_REQUIRED' });
    const other = await b.call('studio_layer_set', { scene: 's01', layer: 'sky', opacity: 0.9 });
    const r = await b.call('studio_layer_set', { scene: 's01', layer: 'sky', opacity: 0.5, apply: true, planHash: other['planHash'] });
    expect(r).toMatchObject({ success: false, code: 'PLAN_STALE' });
    expect(await b.version()).toBe(0);
  });

  it('a preview goes stale when the film changes under it', async () => {
    const preview = await b.call('studio_layer_set', { scene: 's01', layer: 'sky', z: 3 });
    await applied('studio_layer_set', { scene: 's02', layer: 'sky', opacity: 0.8 });
    expect(await b.call('studio_layer_set', { scene: 's01', layer: 'sky', z: 3, apply: true, planHash: preview['planHash'] })).toMatchObject({ success: false, code: 'PLAN_STALE' });
  });

  it('parks a layer and turns it back on: unparked, the layer has no parked field at all', async () => {
    const r = await applied('studio_layer_set', { scene: 's01', layer: 'stars-near', parked: true });
    expect(r).toMatchObject({ success: true, draftVersion: 1 });
    expect((await s01()).layers.find((l) => l.id === 'stars-near')).toMatchObject({ parked: true });
    // asking for what it already is changes nothing
    expect((await b.call('studio_layer_set', { scene: 's01', layer: 'stars-near', parked: true }))['changes']).toEqual([]);
    await applied('studio_layer_set', { scene: 's01', layer: 'stars-near', parked: false });
    expect((await s01()).layers.find((l) => l.id === 'stars-near')).not.toHaveProperty('parked');
    expect((await b.call('studio_layer_set', { scene: 's01', layer: 'stars-near', parked: false }))['changes']).toEqual([]);
    expect(await errors()).toEqual([]);
  });

  it('changes the text of a text layer per language and refuses video fields on it', async () => {
    const r = await applied('studio_layer_set', { scene: 's01', layer: 'title', text: { en: 'A new title' }, startMs: 500 });
    expect(r.success).toBe(true);
    expect((await s01()).layers.find((l) => l.id === 'title')).toMatchObject({ startMs: 500, text: { value: { en: 'A new title' } } });
    expect(await b.call('studio_layer_set', { scene: 's01', layer: 'title', rate: 2 })).toMatchObject({ success: false, code: 'NOT_VIDEO' });
    expect(await b.call('studio_layer_set', { scene: 's01', layer: 'sky', endMs: 99_000 })).toMatchObject({ success: false, code: 'WINDOW_OUT_OF_SCENE' });
  });
});

describe('studio_layer_add and studio_layer_remove', () => {
  it('adds a procedural layer with the next free id, then removes it', async () => {
    const r = await applied('studio_layer_add', { scene: 's02', kind: 'procedural', generator: 'gosper', params: { order: 2 }, z: 2, at: 'bottom' });
    expect(r).toMatchObject({ success: true, draftVersion: 1 });
    const added = (await b.spec()).scenes[1]!.layers[0]!;
    expect(added).toMatchObject({ id: 'gen1', kind: 'procedural', generator: 'gosper', params: { order: 2 }, startMs: 0, endMs: 7_500, z: 2, opacity: 1 });
    expect(await errors()).toEqual([]);
    await applied('studio_layer_remove', { scene: 's02', layer: 'gen1' });
    expect((await b.spec()).scenes[1]!.layers.map((l) => l.id)).toEqual(['sky', 'stars', 'highway', 'caption']);
  });

  it('puts an image artifact on the timeline by its id', async () => {
    await applied('studio_artifact_attach', { scene: 's03', kind: 'image', title: 'Plate', src: 'media/plate.webp', id: 'plate' });
    await applied('studio_layer_add', { scene: 's03', kind: 'image', src: 'plate' });
    expect((await b.spec()).scenes[2]!.layers.at(-1)).toMatchObject({ id: 'img1', kind: 'image', src: 'media/plate.webp', fit: 'cover' });
    expect(await b.call('studio_layer_add', { scene: 's03', kind: 'video', src: 'plate' })).toMatchObject({ success: false, code: 'BAD_ARGS' });
  });

  it('refuses an unknown generator', async () => {
    expect(await b.call('studio_layer_add', { scene: 's02', kind: 'procedural', generator: 'plasma' })).toMatchObject({ success: false, code: 'LAYER_ILLEGAL' });
  });
});

describe('studio_engine_params_set', () => {
  it('patches params checked by the engine schema, and null puts one back', async () => {
    const r = await applied('studio_engine_params_set', { scene: 's01', layer: 'sky', params: { angleDeg: 90 } });
    expect(r).toMatchObject({ success: true, draftVersion: 1, generator: 'gradient', checkedBy: 'spec table' });
    expect((await s01()).layers[0]!.params).toMatchObject({ angleDeg: 90 });
    await applied('studio_engine_params_set', { scene: 's01', layer: 'sky', params: { angleDeg: null } });
    expect((await s01()).layers[0]!.params).not.toHaveProperty('angleDeg');
    expect(await b.call('studio_engine_params_set', { scene: 's01', layer: 'sky', params: { hue: 3 } })).toMatchObject({ success: false, code: 'PARAM_UNKNOWN' });
    expect(await b.call('studio_engine_params_set', { scene: 's01', layer: 'title', params: { hue: 3 } })).toMatchObject({ success: false, code: 'NOT_PROCEDURAL' });
  });

  it('says so when an engine has no schema and its values went in unchecked', async () => {
    const own = await bench(withSphere());
    try {
      const preview = await own.call('studio_engine_params_set', { scene: 's01', layer: 'ball', params: { radius: 1.4, model: 'globe' } });
      expect(preview).toMatchObject({ success: true, preview: true, checkedBy: 'nothing' });
      const r = await own.call('studio_engine_params_set', { scene: 's01', layer: 'ball', params: { radius: 1.4, model: 'globe' }, apply: true, planHash: preview['planHash'] });
      expect(r.message).toContain('unchecked');
      expect((await own.spec()).scenes[0]!.layers.at(-1)!.params).toEqual({ radius: 1.4, model: 'globe' });
    } finally {
      await own.cleanup();
    }
  });
});

describe('studio_camera_keys_set and studio_sentence_set', () => {
  it('edits one camera key by its time and adds another', async () => {
    const r = await applied('studio_camera_keys_set', { scene: 's01', set: [{ tMs: 6_700, to: { zoom: 1.3 } }], add: [{ tMs: 3_000, x: 0, y: 0, zoom: 1.1 }] });
    expect(r).toMatchObject({ success: true, draftVersion: 1 });
    expect((await s01()).camera.keys.map((k) => [k.tMs, k.zoom])).toEqual([[0, 1], [3_000, 1.1], [6_700, 1.3]]);
    expect(await b.call('studio_camera_keys_set', { scene: 's01', remove: [5] })).toMatchObject({ success: false, code: 'CAMERA_KEY_UNKNOWN' });
  });

  it('edits one sentence: its text and its end', async () => {
    await applied('studio_sentence_set', { scene: 's01', sentence: 's01.1', text: { en: 'Shorter.' }, endMs: 1_400 });
    expect((await s01()).sentences[0]).toMatchObject({ text: { en: 'Shorter.' }, startMs: 400, endMs: 1_400 });
    expect(await b.call('studio_sentence_set', { scene: 's01', sentence: 's01.1', endMs: 2_000 })).toMatchObject({ success: false, code: 'CUES_ILLEGAL' });
  });
});

describe('artifact tools', () => {
  it('attach, read who uses it, refuse to detach while used, detach once free', async () => {
    const att = await applied('studio_artifact_attach', { scene: 's04', kind: 'texture', title: 'Sea', src: 'media/sea.webp', bytes: 48_000 });
    expect(att).toMatchObject({ success: true, draftVersion: 1 });
    expect((await b.spec()).scenes[3]!.artifacts).toEqual([{ id: 'texture1', kind: 'texture', title: 'Sea', src: 'media/sea.webp', bytes: 48_000 }]);
    const read = await b.call('studio_artifacts_get', { scene: 's04' });
    expect(read).toMatchObject({ success: true, scene: 's04', artifacts: [{ id: 'texture1', usedBy: [] }] });
    expect(Object.keys(read['engines'] as object).sort()).toEqual(['gosper', 'gradient', 'starfield', 'traffic']);
    expect(read['message']).toContain('texture1 (texture 47 KiB, unused)');
    const det = await applied('studio_artifact_detach', { scene: 's04', artifact: 'texture1' });
    expect(det).toMatchObject({ success: true });
    expect('artifacts' in (await b.spec()).scenes[3]!).toBe(false);
    expect(await b.call('studio_artifact_detach', { scene: 's04', artifact: 'texture1' })).toMatchObject({ success: false, code: 'ARTIFACT_UNKNOWN' });
  });

  it('refuses to detach an artifact a layer names, and lists the layer', async () => {
    const own = await bench(withSphere());
    try {
      const attach = { scene: 's01', kind: 'model', title: 'Globe', src: 'media/globe.glb', id: 'globe' };
      const p = await own.call('studio_artifact_attach', attach);
      await own.call('studio_artifact_attach', { ...attach, apply: true, planHash: p['planHash'] });
      const q = await own.call('studio_engine_params_set', { scene: 's01', layer: 'ball', params: { model: 'globe' } });
      await own.call('studio_engine_params_set', { scene: 's01', layer: 'ball', params: { model: 'globe' }, apply: true, planHash: q['planHash'] });
      const r = await own.call('studio_artifact_detach', { scene: 's01', artifact: 'globe' });
      expect(r).toMatchObject({ success: false, code: 'ARTIFACT_IN_USE', details: { users: [{ layerId: 'ball', param: 'model', explicit: true }] } });
      expect((await own.call('studio_artifacts_get', { scene: 's01' }))['artifacts']).toMatchObject([{ id: 'globe', usedBy: [{ layerId: 'ball' }] }]);
    } finally {
      await own.cleanup();
    }
  });

  it('counts a file an engine reads by itself as used, and says so in the read, the refusal and both descriptions', async () => {
    const island = (await b.spec()).scenes[3]!.layers.find((l) => l.generator === 'gosper')!;
    const undo = registerEngineReads('gosper', ['notes']);
    try {
      await applied('studio_artifact_attach', { scene: 's04', id: 'notes', kind: 'data', title: 'Notes', src: 'media/notes.json' });
      const read = await b.call('studio_artifacts_get', { scene: 's04' });
      expect(read['artifacts']).toMatchObject([{ id: 'notes', usedBy: [{ layerId: island.id, reads: true }] }]);
      expect(read['message']).toContain(`layer ${island.id} (its engine reads it)`);
      expect(await b.call('studio_artifact_detach', { scene: 's04', artifact: 'notes' })).toMatchObject({ success: false, code: 'ARTIFACT_IN_USE', details: { users: [{ layerId: island.id, reads: true }] } });
    } finally {
      undo();
    }
    for (const name of ['studio_artifacts_get', 'studio_artifact_detach']) expect(REGISTRY.get(name)!.description, name).toContain('a file its engine reads');
  });
});

describe('studio_frame_scene_read', () => {
  it('hands a model the whole scene: camera, layers, sentences, artifacts with their users and the params schema of its engines', async () => {
    await applied('studio_artifact_attach', { scene: 's01', kind: 'image', title: 'Plate', src: 'media/plate.webp' });
    const r = await b.call('studio_frame_scene_read', { scene: 's01' });
    expect(r).toMatchObject({ success: true, scene: 's01', durMs: 6_700, artifacts: [{ id: 'image1', usedBy: [] }] });
    expect((r['layers'] as { id: string }[]).map((l) => l.id)).toEqual(['sky', 'stars-far', 'stars-near', 'title']);
    expect((r['sentences'] as unknown[]).length).toBe(2);
    const engines = r['engines'] as Record<string, { source: string; params: { properties: Record<string, unknown> } }>;
    expect(engines['gradient']!.source).toBe('table');
    expect(Object.keys(engines['gradient']!.params.properties)).toEqual(['from', 'to', 'angleDeg', 'timeOffsetMs']);
    expect(r['message']).toContain('4 layers, 1 artifact');
  });
});
