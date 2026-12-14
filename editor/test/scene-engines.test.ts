import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { artifactUsers, engineIds, engineParamsJsonSchema, engineParamsSource, engineReads, validate, type FilmSpec, type NeuralPass } from '@masia-media-lab/spec';
import lore12 from '@masia-media-lab/spec/examples/lore-12.json';
import { FILM_SCENES, FILM_SCENE_IDS } from '@masia-media-lab/sphere/params';
import { paramPatch } from '../app/model';
import { registerSceneEngines, sceneEngineReads, sceneEngineSchemas } from '../src/engines';
import { bench, type Bench } from './helpers';

// What the editor's server and its MCP server do first (src/main.ts, src/mcp.ts).
registerSceneEngines();

const ENGINES = ['sphere', 'island', 'pickup', 'comic-flip', 'papyrus'] as const;
/** The layer each scene of the film is made by, and where its params schema comes from. */
const MADE_BY: Record<string, { generator: string; source: 'registered' | 'table' }> = {
  s01: { generator: 'starfield', source: 'table' },
  s02: { generator: 'traffic', source: 'table' },
  s03: { generator: 'sphere', source: 'registered' },
  s04: { generator: 'sphere', source: 'registered' },
  s05: { generator: 'sphere', source: 'registered' },
  s06: { generator: 'sphere', source: 'registered' },
  s07: { generator: 'island', source: 'registered' },
  s08: { generator: 'pickup', source: 'registered' },
  s09: { generator: 'pickup', source: 'registered' },
  s10: { generator: 'comic-flip', source: 'registered' },
  s11: { generator: 'papyrus', source: 'registered' },
  s12: { generator: 'city', source: 'table' },
};

let b: Bench | undefined;
afterEach(async () => {
  await b?.cleanup();
  b = undefined;
});

const film = (): FilmSpec => structuredClone(lore12) as FilmSpec;

describe('the scene engines in the editor', () => {
  it('registers the five engines with a default for every param, once however often it is asked', () => {
    registerSceneEngines();
    for (const id of ENGINES) expect(engineParamsSource(id), id).toBe('registered');
    for (const [id, schema] of Object.entries(sceneEngineSchemas())) {
      const defaults = schema.parse({}) as Record<string, unknown>;
      for (const v of Object.values(defaults)) expect(['number', 'string', 'boolean'], id).toContain(typeof v);
    }
  });

  it('finds the 12-scene film valid against the engines\' own schemas: no error, and no warning but the German text the scenes without a German take lack', () => {
    expect(validate(film()).filter((p) => !(p.kind === 'language-missing' && p.path.endsWith('.de')))).toEqual([]);
  });

  it('lays the sphere scenes out with the sphere package\'s own film values', () => {
    for (const id of FILM_SCENE_IDS) {
      const layer = film().scenes.find((s) => s.id === id)!.layers.find((l) => l.generator === 'sphere')!;
      expect(layer.params, id).toEqual(FILM_SCENES[id].params);
    }
  });

  it('reads every one of the 12 scenes with its layers, artifacts, neural passes and the params schema of its engine', async () => {
    const spec = film();
    const pass: NeuralPass = { id: 'p1', adapter: 'fake', controlPack: 'control-pack', runs: [] };
    spec.scenes.find((s) => s.id === 's07')!.neural = [pass];
    b = await bench(spec);
    for (const scene of spec.scenes) {
      const r = await b.call('studio_frame_scene_read', { scene: scene.id });
      expect(r['success'], scene.id).toBe(true);
      const layers = r['layers'] as { id: string; generator?: string }[];
      expect(layers.length, scene.id).toBeGreaterThanOrEqual(2);
      expect(layers[0]!.id, scene.id).toBe('still');
      expect((r['artifacts'] as unknown[]).length, scene.id).toBeGreaterThanOrEqual(1);
      const { generator, source } = MADE_BY[scene.id]!;
      expect(layers.map((l) => l.generator), scene.id).toContain(generator);
      const engines = r['engines'] as Record<string, { source: string; params: { properties?: Record<string, unknown> } }>;
      expect(engines[generator]?.source, scene.id).toBe(source);
      expect(Object.keys(engines[generator]?.params?.properties ?? {}).length, scene.id).toBeGreaterThan(1);
      // every artifact a layer names is one of the scene's
      for (const l of r['artifactUses'] as { layerId: string; uses: { artifactId: string; missing: boolean }[] }[]) {
        for (const u of l.uses) expect(u.missing, `${scene.id} ${l.layerId} -> ${u.artifactId}`).toBe(false);
      }
      if (scene.id === 's07') expect(r['neural']).toEqual([pass]);
      else expect(r).not.toHaveProperty('neural');
    }
  });

  it("moves the sphere's petals, capsule and hatch by hand the way the inspector writes them: the knob, and its ramp stopped", async () => {
    b = await bench(film());
    const read = await b.call('studio_frame_scene_read', { scene: 's04' });
    const props = (read['engines'] as Record<string, { params: { properties: Record<string, { alsoSet?: Record<string, number> }> } }>).sphere!.params.properties;
    expect(props.open?.alsoSet).toEqual({ openAtS: -1 });
    expect(props.eject?.alsoSet).toEqual({ ejectAtS: -1 });
    expect(props.hatch?.alsoSet).toEqual({ hatchAtS: -1 });
    expect(props.camAz?.alsoSet).toBeUndefined();
    const set = async (name: string, value: number | null) => {
      const args = { scene: 's04', layer: 'sphere', params: paramPatch(name, value, props[name]) };
      const preview = await b!.call('studio_engine_params_set', args);
      expect(preview, name).toMatchObject({ success: true, preview: true });
      expect(await b!.call('studio_engine_params_set', { ...args, apply: true, planHash: preview['planHash'] }), name).toMatchObject({ success: true });
      return (await b!.spec()).scenes.find((s) => s.id === 's04')!.layers.find((l) => l.id === 'sphere')!.params;
    };
    expect(await set('open', 0.4)).toMatchObject({ open: 0.4, openAtS: -1, ejectAtS: 0.25, openS: 0.3 });
    expect(await set('eject', 0.5)).toMatchObject({ eject: 0.5, ejectAtS: -1 });
    expect(await set('hatch', 1)).toMatchObject({ hatch: 1, hatchAtS: -1 });
    const after = await set('camAz', 10);
    expect(after).toMatchObject({ camAz: 10, openAtS: -1, ejectAtS: -1, hatchAtS: -1 });
    // a reset takes the knob back to the film value and leaves its start as it was
    const reset = await set('open', null);
    expect(reset).not.toHaveProperty('open');
    expect(reset).toMatchObject({ openAtS: -1 });
  });

  it('shows which artifacts the engine layers use', async () => {
    b = await bench(film());
    const uses = async (scene: string) => {
      const r = await b!.call('studio_frame_scene_read', { scene });
      return (r['artifactUses'] as { layerId: string; uses: { artifactId: string }[] }[]).flatMap((l) => l.uses.map((u) => u.artifactId));
    };
    expect(await uses('s08')).toEqual(expect.arrayContaining(['bg-far', 'car', 'pack-dad', 'strip-1', 'masia-panel']));
    expect(await uses('s10')).toEqual(expect.arrayContaining(['page-before', 'layout', 'after-s7']));
    expect(await uses('s11')).toEqual(expect.arrayContaining(['sheet', 'glyphs', 'stone-geometry']));
  });

  it('declares what each engine reads by itself: the data files of its package, and the glyph atlas the papyrus glyph map names', () => {
    const dataOf = (pkg: string): string[] =>
      (JSON.parse(readFileSync(new URL(`../../${pkg}/artifacts.json`, import.meta.url), 'utf8')) as { id: string; kind: string }[]).filter((a) => a.kind === 'data').map((a) => a.id);
    const glyphMap = JSON.parse(readFileSync(new URL('../../papyrus/media/glyphs.json', import.meta.url), 'utf8')) as { image: string };
    expect(sceneEngineReads()).toEqual({ pickup: dataOf('pickup'), 'comic-flip': dataOf('comic-flip'), papyrus: [...dataOf('papyrus'), glyphMap.image] });
    for (const [id, reads] of Object.entries(sceneEngineReads())) {
      expect(engineReads(id), id).toEqual(reads);
      // the page registers no engine: the declaration goes to it in the schema the server sends (server.ts, `engines`)
      expect(engineParamsJsonSchema(id), id).toMatchObject({ reads });
    }
  });

  it('counts every file an engine reads as used, in the film and in the working copy that names its files flat in media/', () => {
    // what is left unused in the 12 scenes: the film's own stills, the sphere's second skin, the pictures of the island and city
    // packages (renders of the engines, not read by them), the comic-flip piece mask, and the source cut the frames came from
    const UNUSED: Record<string, string[]> = {
      s01: ['film-still'], s02: ['film-still'], s03: ['skin-contrast'], s04: ['skin-contrast'], s05: ['skin-contrast'], s06: ['skin-contrast'],
      s07: ['terrain-map', 'flyover-valley', 'control-pack'], s08: [], s09: [], s10: ['pieces', 'source-video'], s11: ['source-video'],
      s12: ['home-sphere', 'node', 'whole-city', 'control-pack'],
    };
    const flat = film();
    for (const s of flat.scenes) for (const a of s.artifacts ?? []) a.src = `media/${a.src.split('/').pop()}`;
    for (const spec of [film(), flat]) {
      for (const scene of spec.scenes) {
        const unused = (scene.artifacts ?? []).filter((a) => artifactUsers(scene, a.id, spec).length === 0).map((a) => a.id);
        expect(unused, scene.id).toEqual(UNUSED[scene.id]);
        for (const a of scene.artifacts ?? []) if (a.kind === 'data') expect(artifactUsers(scene, a.id, spec).length, `${scene.id} ${a.id}`).toBeGreaterThan(0);
      }
    }
    expect(engineIds()).toEqual(expect.arrayContaining(['pickup', 'comic-flip', 'papyrus']));
  });
});
