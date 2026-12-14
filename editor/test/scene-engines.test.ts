import { afterEach, describe, expect, it } from 'vitest';
import { engineParamsSource, validate, type FilmSpec, type NeuralPass } from '@masia-media-lab/spec';
import lore12 from '@masia-media-lab/spec/examples/lore-12.json';
import { FILM_SCENES, FILM_SCENE_IDS } from '@masia-media-lab/sphere/params';
import { registerSceneEngines, sceneEngineSchemas } from '../src/engines';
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
});
