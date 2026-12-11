import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { joinGraph } from '../scripts/make-media.mjs';
import {
  DOCS_DIR,
  FILM_DIR,
  clock,
  pad2,
  readJson,
  type Clips,
  type Scenes,
  type Segments,
  type Stills,
} from './helpers.ts';

const scenes = readJson<Scenes>('data/scenes.json');
const segments = readJson<Segments>('data/trailer-segments.json');
const clips = readJson<Clips>('data/preview-clips.json');
const stills = readJson<Stills>('data/stills.json');
const readme = readFileSync(join(FILM_DIR, 'README.md'), 'utf8');
const sceneOf = (n: number) => {
  const s = scenes.scenes.find((x) => x.scene === n);
  if (!s) throw new Error(`scene ${n} missing from scenes.json`);
  return s;
};

describe('scenes.json', () => {
  it('has 12 scenes, numbered 1 to 12', () => {
    expect(scenes.scenes.map((s) => s.scene)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
  });

  it('is contiguous and sums to the published cut', () => {
    expect(scenes.scenes[0]?.startSec).toBe(0);
    scenes.scenes.forEach((s, i) => {
      expect(s.endSec).toBeGreaterThan(s.startSec);
      if (i > 0) expect(s.startSec).toBeCloseTo(scenes.scenes[i - 1]!.endSec, 6);
    });
    expect(scenes.cutDurationSec).toBeCloseTo(268.484, 3);
    expect(scenes.scenes.at(-1)?.endSec).toBeCloseTo(scenes.cutDurationSec, 3);
    const total = scenes.scenes.reduce((a, s) => a + (s.endSec - s.startSec), 0);
    expect(total).toBeCloseTo(scenes.cutDurationSec, 3);
  });

  it('labels are the rounded start and end', () => {
    for (const s of scenes.scenes) expect(s.label).toBe(`${clock(s.startSec)}-${clock(s.endSec)}`);
  });
});

describe('README', () => {
  const rows = [...readme.matchAll(/^\| (\d{1,2}) \| (\d+:\d\d-\d+:\d\d) \|/gm)];

  it('has a table row for every scene, with the same time as scenes.json', () => {
    expect(rows.map((r) => Number(r[1]))).toEqual(scenes.scenes.map((s) => s.scene));
    for (const r of rows) expect(r[2]).toBe(sceneOf(Number(r[1])).label);
  });

  it('has one section and one still per scene', () => {
    for (const s of scenes.scenes) {
      expect(readme).toMatch(new RegExp(`^### Scene ${s.scene} - .*\\(${s.label}\\)$`, 'm'));
      expect(readme).toContain(`](media/scene-${pad2(s.scene)}.jpg)`);
    }
  });

  it('links the sibling chapters and the rendering page', () => {
    expect(readme).toContain('../island/README.md');
    expect(readme).toContain('../city/README.md');
    expect(readme).toContain('../docs/rendering.md');
  });

  it('every link into film/ or docs/ resolves', () => {
    const links = [...readme.matchAll(/\]\(([^)#\s]+)\)/g)].map((m) => m[1]!);
    for (const link of links) {
      if (/^https?:/.test(link)) continue;
      if (link.startsWith('../island/') || link.startsWith('../city/')) continue; // other chapters
      const target = link.startsWith('../docs/') ? join(DOCS_DIR, link.slice('../docs/'.length)) : join(FILM_DIR, link);
      expect(existsSync(target), link).toBe(true);
    }
  });
});

describe('trailer-segments.json', () => {
  it('stays inside its scene, in order, and ends on scene 12', () => {
    let prevScene = 0;
    for (const seg of segments.segments) {
      const sc = sceneOf(seg.scene);
      expect(seg.scene).toBeGreaterThan(prevScene);
      prevScene = seg.scene;
      expect(seg.end).toBeGreaterThan(seg.start);
      expect(seg.start).toBeGreaterThanOrEqual(sc.startSec);
      expect(seg.end).toBeLessThanOrEqual(sc.endSec + 1e-6);
    }
    expect(segments.segments.at(-1)?.scene).toBe(12);
    expect(segments.segments.at(-1)?.end).toBeCloseTo(scenes.cutDurationSec, 1);
  });

  it('touches most of the 12 scenes', () => {
    expect(new Set(segments.segments.map((s) => s.scene)).size).toBeGreaterThanOrEqual(10);
  });

  it('joins to 45-60 s, and every phrase is longer than its dissolve', () => {
    const durations = segments.segments.map((s) => s.end - s.start);
    for (const d of durations) expect(d).toBeGreaterThan(segments.crossfadeSec * 4);
    const { total } = joinGraph(durations, segments.crossfadeSec, { withAudio: true });
    expect(total).toBeGreaterThanOrEqual(45);
    expect(total).toBeLessThanOrEqual(60);
  });
});

describe('preview-clips.json', () => {
  it('stays inside its scene and joins to a 8-12 s loop', () => {
    for (const c of clips.clips) {
      const sc = sceneOf(c.scene);
      expect(c.start).toBeGreaterThanOrEqual(sc.startSec);
      expect(c.start + c.dur).toBeLessThanOrEqual(sc.endSec + 1e-6);
    }
    const { total } = joinGraph(
      clips.clips.map((c) => c.dur),
      clips.crossfadeSec,
      { withAudio: false },
    );
    expect(total).toBeGreaterThanOrEqual(8);
    expect(total).toBeLessThanOrEqual(12);
  });
});

describe('stills.json', () => {
  it('has one frame per scene, inside the scene', () => {
    expect(stills.stills.map((s) => s.scene)).toEqual(scenes.scenes.map((s) => s.scene));
    for (const s of stills.stills) {
      const sc = sceneOf(s.scene);
      expect(s.t).toBeGreaterThanOrEqual(sc.startSec);
      expect(s.t).toBeLessThan(sc.endSec);
      expect(s.shows.length).toBeGreaterThan(20);
    }
  });
});

describe('joinGraph', () => {
  it('chains n inputs with n-1 dissolves and n-1 cross-fades', () => {
    const d = [4, 3.5, 5, 2];
    const { graph, v, a, total } = joinGraph(d, 0.25, { withAudio: true });
    expect(graph.match(/xfade=/g)).toHaveLength(3);
    expect(graph.match(/acrossfade=/g)).toHaveLength(3);
    expect(v).toBe('vx3');
    expect(a).toBe('ax3');
    expect(total).toBeCloseTo(4 + 3.5 + 5 + 2 - 3 * 0.25, 6);
    const offsets = [...graph.matchAll(/offset=([\d.]+)/g)].map((m) => Number(m[1]));
    expect(offsets).toEqual([3.75, 7, 11.75]);
  });

  it('has no audio chain when there is no sound', () => {
    const { graph, a } = joinGraph([1.6, 1.6], 0.2, { withAudio: false });
    expect(a).toBeNull();
    expect(graph).not.toContain('acrossfade');
  });
});
