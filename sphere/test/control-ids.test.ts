import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { classify } from '@masia-media-lab/city/passes';
import { BODY_IDS, SPHERE_ID, SPHERE_ID_LEGEND, SPHERE_ID_OF_OBJECT, SPHERE_NOT_SOLID, sphereIdTables } from '../src/control-ids';
import { beatsOf, framesOf, sceneFrames, sceneOf, SHEET_SECONDS } from '../src/control';
import { FILM_SCENE_IDS, SUBJECTS, sphereParams } from '../src/params';
import { buildSphere } from '../src/scene';

/** The control pack's tables and frame choice, in node: no browser. The pack itself is proved in control-pack.test.ts. */
describe('control ids: every mesh the model draws has exactly one id', () => {
  it('the legend is 0, 1, 2, ... with distinct colours, and the three bodies split the solid ids between them', () => {
    expect(SPHERE_ID_LEGEND.map((e) => e.id)).toEqual(SPHERE_ID_LEGEND.map((_, k) => k));
    expect(new Set(SPHERE_ID_LEGEND.map((e) => e.color)).size).toBe(SPHERE_ID_LEGEND.length);
    expect(SPHERE_ID_LEGEND[0].name).toBe('sky');
    expect([...BODY_IDS.home, ...BODY_IDS.capsule, ...BODY_IDS.second].sort((a, b) => a - b)).toEqual(SPHERE_ID_LEGEND.slice(1).map((e) => e.id));
    expect(SPHERE_ID_LEGEND.slice(0, 7).map((e) => e.name)).toEqual(['sky', 'home-shell', 'home-hatch', 'home-nest', 'home-rails', 'capsule-shell', 'capsule-hatch']);
  });

  it.each(SUBJECTS)("subject '%s': classify sorts the whole scene, and what is built is what has an id", (subject) => {
    const rig = buildSphere(sphereParams({ subject }));
    const c = classify(rig.scene, sphereIdTables(subject));
    const ids = new Set(c.solids.map((s) => s.id));
    if (subject !== 'capsule') for (const id of BODY_IDS.home) expect(ids.has(id), `home id ${id}`).toBe(true);
    if (subject !== 'city') for (const id of BODY_IDS.capsule) expect(ids.has(id), `capsule id ${id}`).toBe(true);
    if (subject === 'city') for (const id of BODY_IDS.capsule) expect(ids.has(id)).toBe(false);
    if (subject === 'capsule') for (const id of BODY_IDS.home) expect(ids.has(id)).toBe(false);
    for (const id of BODY_IDS.second) expect(ids.has(id)).toBe(false);
    expect(c.hidden.map((o) => o.name)).toEqual(subject === 'city' ? [] : SPHERE_NOT_SOLID);
    rig.dispose();
  });

  it('the second sphere on: every part of it has an id of its own, none of them a home id; without its nest, only its shell', () => {
    for (const [secondNest, want] of [[true, BODY_IDS.second], [false, [SPHERE_ID['second-shell']]]] as const) {
      const rig = buildSphere(sphereParams({ second: true, secondNest }));
      const c = classify(rig.scene, sphereIdTables('both'));
      const ofSecond = new Set(c.solids.filter((x) => x.object.name.startsWith('second-')).map((x) => x.id));
      const ofHome = new Set(c.solids.filter((x) => !x.object.name.startsWith('second-') && !x.object.name.startsWith('capsule')).map((x) => x.id));
      expect([...ofSecond].sort((a, b) => a - b)).toEqual([...want]);
      expect([...ofHome].sort((a, b) => a - b)).toEqual([...BODY_IDS.home]);
      rig.dispose();
    }
  });

  it("no stale names: every mesh the table names is in the full scene ('both', the second sphere on)", () => {
    const rig = buildSphere(sphereParams({ subject: 'both', second: true }));
    const meshes = new Set<string>();
    rig.scene.traverse((o) => { if (o instanceof THREE.Mesh) meshes.add(o.name); });
    for (const name of [...Object.keys(SPHERE_ID_OF_OBJECT), ...SPHERE_NOT_SOLID]) expect(meshes.has(name), name).toBe(true);
    rig.dispose();
  });

  it('a mesh in neither table stops the pack instead of falling out of it', () => {
    const rig = buildSphere(sphereParams({ subject: 'both' }));
    const stray = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1));
    stray.name = 'stray';
    rig.scene.add(stray);
    expect(() => classify(rig.scene, sphereIdTables('both'))).toThrow(/stray.*control-ids\.ts/);
    rig.dispose();
  });
});

describe('control frames: which frames a pack writes', () => {
  it('--scene takes 3, 03 and s03, and only the four sphere scenes', () => {
    expect([sceneOf('3'), sceneOf('03'), sceneOf('s03'), sceneOf('S06')]).toEqual(['s03', 's03', 's03', 's06']);
    for (const bad of ['2', '7', 's01', 'x', '']) expect(() => sceneOf(bad)).toThrow(/--scene/);
  });

  it("a scene has the render's frame count: round(duration x fps)", () => {
    expect(sceneFrames('s04', 30)).toBe(578);
    expect(sceneFrames('s03', 30)).toBe(775);
    expect(sceneFrames('s04', 16)).toBe(308);
  });

  it('--frames F spreads F frames over the scene, first and last included', () => {
    expect(framesOf({ frames: '16' }, 578)).toEqual([0, 38, 77, 115, 154, 192, 231, 269, 308, 346, 385, 423, 462, 500, 539, 577]);
    expect(framesOf({ frames: '1' }, 578)).toEqual([0]);
    expect(framesOf({ frames: '578' }, 578)).toEqual(Array.from({ length: 578 }, (_, i) => i));
    expect(() => framesOf({ frames: '579' }, 578)).toThrow(/578 frames/);
  });

  it('--frames F with --from and --stride: F frames from there, stride apart; a..b is a range; nothing is every frame', () => {
    expect(framesOf({ frames: '4', from: '450' }, 775)).toEqual([450, 451, 452, 453]);
    expect(framesOf({ frames: '3', from: '120', stride: '15' }, 578)).toEqual([120, 135, 150]);
    expect(framesOf({ frames: '3', stride: '2' }, 578)).toEqual([0, 2, 4]);
    expect(framesOf({ frames: '5..8' }, 578)).toEqual([5, 6, 7, 8]);
    expect(framesOf({}, 4)).toEqual([0, 1, 2, 3]);
    expect(framesOf({ only: '1,5' }, 578)).toBeNull();
    expect(() => framesOf({ frames: '3', from: '576' }, 578)).toThrow(/ends at frame 578/);
    expect(() => framesOf({ frames: '5..578' }, 578)).toThrow(/outside/);
    expect(() => framesOf({ frames: '0..3', stride: '2' }, 578)).toThrow(/range of its own/);
    expect(() => framesOf({ from: '3' }, 578)).toThrow(/need --frames/);
    expect(() => framesOf({ only: '1', frames: '2' }, 578)).toThrow(/--only/);
    expect(() => framesOf({ frames: '-1' }, 578)).toThrow(/whole number/);
  });

  it('the contact sheet shows the written frame nearest each moment of the scene, without repeats', () => {
    for (const s of FILM_SCENE_IDS) expect(SHEET_SECONDS[s].every((t) => t >= 0 && t * 30 < sceneFrames(s, 30))).toBe(true);
    expect(beatsOf('s04', framesOf({ frames: '16' }, 578) as number[], 30)).toEqual([0, 77, 192, 346]);
    expect(beatsOf('s04', [0, 1, 2], 30)).toEqual([0, 2]);
  });
});
