import { describe, expect, it } from 'vitest';
import { OPS, opJsonSchema, runOp, hasErrors, validate, type FilmSpec, type Refusal } from '../src/index.ts';
import { deepFreeze, loadExample } from './helpers.ts';

const spec = (): FilmSpec => deepFreeze(loadExample('lore-short'));

/** One plausible call per op, to prove every registered op runs on a frozen film and never mutates it. */
const CALLS: Record<string, unknown> = {
  validate: {},
  scenesGet: {},
  sceneAdd: { durMs: 1_000 },
  sceneSet: { id: 's01', title: 'x' },
  scenePark: { id: 's01', parked: true },
  scenesOrder: { ids: ['s04', 's03', 's02', 's01'] },
  planSceneSplit: { id: 's01', beforeSentence: 's01.2' },
  sceneSplit: { id: 's01', beforeSentence: 's01.2' },
  planScenesRenumber: {},
  scenesRenumber: {},
  planScenesRelay: { fromId: 's01', deltaMs: 500 },
  scenesRelay: { fromId: 's01', deltaMs: 500 },
  framePlace: { sceneId: 's01', src: 'a.jpg', kind: 'image' },
  frameShelve: { sceneId: 's01', layerId: 'sky' },
  frameRestore: { sceneId: 's01', id: 'x' },
  frameRetime: { sceneId: 's01', layerId: 'sky', rate: 1 },
  cameraRead: { sceneId: 's01' },
  cameraSet: { sceneId: 's01', keys: [] },
  masiaAttach: { sceneId: 's01' },
  masiaSpan: { sceneId: 's01', startMs: 0, endMs: 100 },
  masiaSeat: { sceneId: 's01', seat: { x: 0.5 } },
  masiaDetach: { sceneId: 's01' },
  bedSet: { src: 'b.mp3' },
  cityFlightSet: { sceneId: 's01', layerId: 'sky', seed: 2 },
  layerAdd: { sceneId: 's01', layer: { kind: 'solid-not-a-kind', startMs: 0, endMs: 1 } },
  layerSet: { sceneId: 's01', layerId: 'sky', patch: { opacity: 0.5 } },
  layerRemove: { sceneId: 's01', layerId: 'sky' },
  sentencesSet: { sceneId: 's01', sentences: [] },
  sentenceSet: { sceneId: 's01', sentenceId: 's01.1', text: { en: 'x' } },
  cameraKeysSet: { sceneId: 's01', remove: [6_700] },
  engineParamsSet: { sceneId: 's01', layerId: 'sky', patch: { angleDeg: 90 } },
  artifactAttach: { sceneId: 's01', artifact: { kind: 'texture', title: 'Sea', src: 'sea.webp' } },
  artifactDetach: { sceneId: 's01', artifactId: 'texture1' },
  artifactsRead: { sceneId: 's01' },
  audioRead: { lang: 'en' },
  voiceTakeAdd: { sceneId: 's01', sentenceId: 's01.1', lang: 'en', take: { src: 'vo.wav', durMs: 900, made: { adapter: 'fake' } } },
  voiceTakePick: { sceneId: 's01', sentenceId: 's01.1', lang: 'en', takeId: 't1' },
  voiceTakeRemove: { sceneId: 's01', sentenceId: 's01.1', lang: 'en', takeId: 't1' },
  sfxAdd: { sceneId: 's01', sfx: { src: 'whoosh.wav', startMs: 100 } },
  sfxSet: { sceneId: 's01', sfxId: 'fx1', patch: { gainDb: -3 } },
  sfxRemove: { sceneId: 's01', sfxId: 'fx1' },
  layerAudioSet: { sceneId: 's01', layerId: 'sky', muted: true },
};

describe('registry', () => {
  it('has a call fixture for every op and a one-line summary', () => {
    expect(Object.keys(OPS).sort()).toEqual(Object.keys(CALLS).sort());
    for (const op of Object.values(OPS)) {
      expect(op.summary.length).toBeGreaterThan(20);
      expect(['read', 'plan', 'write']).toContain(op.kind);
    }
  });

  it('runs every op on a deep-frozen film without throwing (no op mutates its input)', () => {
    const s = spec();
    for (const [name, args] of Object.entries(CALLS)) {
      expect(() => runOp(s, name, args, { expectedDraftVersion: 0 }), name).not.toThrow();
    }
  });

  it('refuses every write op without a draft version', () => {
    for (const op of Object.values(OPS).filter((o) => o.kind === 'write')) {
      const r = runOp(spec(), op.name, CALLS[op.name]) as Refusal;
      expect(r.ok, op.name).toBe(false);
      expect(['BAD_ARGS', 'STALE_DRAFT'], op.name).toContain(r.code);
    }
  });

  it('turns an unknown op into a refusal that lists the known ones', () => {
    const r = runOp(spec(), 'sceneDelete', {}) as Refusal;
    expect(r.code).toBe('BAD_ARGS');
    expect(r.message).toContain('sceneAdd');
  });

  it('runs a typed edit end to end through the table', () => {
    const r = runOp(spec(), 'sceneSet', { id: 's01', title: 'Opening' }, { expectedDraftVersion: 0 }) as { ok: true; spec: FilmSpec };
    expect(r.spec.scenes[0]!.title).toBe('Opening');
    expect(hasErrors(validate(r.spec))).toBe(false);
  });

  it('gives a JSON Schema for every op', () => {
    for (const name of Object.keys(OPS)) {
      const js = opJsonSchema(name);
      expect(js, name).not.toBeNull();
      expect(js!.type, name).toBe('object');
    }
    expect(opJsonSchema('nope')).toBeNull();
    expect(JSON.stringify(opJsonSchema('sceneAdd'))).toContain('durMs');
  });
});
