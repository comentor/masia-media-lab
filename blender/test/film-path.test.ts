import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseFlightFrames } from '@masia-media-lab/spec';
import { repoRoot } from '../src/assets.ts';
import { horizontalFovDeg, projectPoint } from '../src/project.ts';

const film = parseFlightFrames(JSON.parse(readFileSync(join(repoRoot(), 'island', 'flights', 'film.json'), 'utf8')));

describe('the film\'s island flight (island/flights/film.json)', () => {
  it('is a valid flight path: 900 frames at 30 fps, one every 1/30 s', () => {
    expect(film).toMatchObject({ version: 1, scene: 'island', fps: 30 });
    expect(film.frames).toHaveLength(900);
    film.frames.forEach((f, i) => expect(f.t).toBeCloseTo(i / 30, 6));
  });

  it('is the camera of the published film: 90 degrees wide at 16:9, horizon at 46 % of the height, flying north and down', () => {
    const [a, b] = [film.frames[0]!, film.frames[899]!];
    expect(a.eye).toEqual([0, 6, 0]);
    expect(b.eye[0]).toBe(0);
    expect(b.eye[1]).toBeCloseTo(1.611, 2);                       // km above sea level
    expect(b.eye[2]).toBeCloseTo(-101.249, 2);                    // km north (-Z)
    for (const f of film.frames) {
      expect(horizontalFovDeg(f, 16 / 9)).toBeCloseTo(90, 4);
      expect(f.shiftY).toBe(-0.04);
      expect(f.look[1]).toBeCloseTo(f.eye[1], 9);                 // level: yaw 0, pitch 0 all the way
    }
    const far = projectPoint(a, [0, 6, -1000], 1280, 720)!;
    expect(far.y).toBeCloseTo(0.46 * 720, 6);
    expect(projectPoint(a, [1000, 6, -1000], 1280, 720)!.x).toBeCloseTo(1280, 3);
    expect(projectPoint(a, [0, 6, 1], 1280, 720)).toBeNull();     // behind
  });
});
