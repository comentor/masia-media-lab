/**
 * The editor's preview frame without the container: which frame of a path is on screen at a second, a path given as flight keys
 * (the explorer's recording, km) sampled the way a render samples it, and what the panel is told when Docker or the image is not
 * there. The render itself is the container proof's (render.test.ts).
 */
import { describe, expect, it } from 'vitest';
import type { FlightFrames, FlightKeys } from '@masia-media-lab/spec';
import { FIRST_RUN, frameIndexAt, frameReadiness, renderFrame } from '../src/frame.ts';
import { framesOfPathJson, RenderSetupError } from '../src/render.ts';

const frames: FlightFrames = {
  version: 1, scene: 'island', fps: 30,
  frames: [0, 1, 2, 3].map((k) => ({ t: k / 30, eye: [0, 2, -k] as [number, number, number], look: [0, 2, -k - 1] as [number, number, number], fovDeg: 50 })),
};
const keys: FlightKeys = {
  version: 1, scene: 'island', interpolation: 'hermite', shiftY: -0.04,
  keys: [
    { at: 0, eye: [0, 6, 0], look: [0, 6, -1], fovDeg: 58.7155 },
    { at: 2, eye: [0, 5.5, -16], look: [0, 5.3, -17] },
  ],
};

describe('a path for a render', () => {
  it('takes flight frames as they are', () => {
    expect(framesOfPathJson(frames)).toEqual({ path: frames, sampled: false });
  });

  it('samples flight keys at 30 fps with the lens of their first key and their lens shift', () => {
    const { path, sampled } = framesOfPathJson(keys);
    expect(sampled).toBe(true);
    expect(path.fps).toBe(30);
    expect(path.frames).toHaveLength(61);
    expect(path.frames[0]).toMatchObject({ t: 0, eye: [0, 6, 0], fovDeg: 58.7155, shiftY: -0.04 });
    expect(path.frames.at(-1)).toMatchObject({ eye: [0, 5.5, -16], fovDeg: 58.7155 });
  });

  it('refuses keys that do not name their lens, and what is neither frames nor keys', () => {
    const { fovDeg: _, ...first } = keys.keys[0]!;
    expect(() => framesOfPathJson({ ...keys, keys: [first, keys.keys[1]] })).toThrow(RenderSetupError);
    expect(() => framesOfPathJson({ ...keys, keys: [first, keys.keys[1]] })).toThrow(/fovDeg/);
    expect(() => framesOfPathJson({ version: 1, scene: 'island' })).toThrow(RenderSetupError);
  });
});

describe('the frame on screen at a second', () => {
  it('is the frame shown then: the first before the path, the last after it', () => {
    expect(frameIndexAt(frames, 0)).toBe(0);
    expect(frameIndexAt(frames, 2 / 30 + 0.001)).toBe(2);
    expect(frameIndexAt(frames, 99)).toBe(3);
    expect(frameIndexAt(frames, -1)).toBe(0);
    expect(frameIndexAt(frames, Number.NaN)).toBe(0);
  });
});

describe('the preview frame', () => {
  it('says what is missing and the one command that builds the image, or that it can render', () => {
    const r = frameReadiness();
    if (r.ok) return;
    expect(r.reason.length).toBeGreaterThan(10);
    expect(r.run).toContain(FIRST_RUN);
  });

  it('refuses a scene the package does not render before it starts a container', async () => {
    await expect(renderFrame({ scene: 'moon', path: null, atS: 0 })).rejects.toThrow(/unknown Blender scene moon; known: island/);
  });
});
