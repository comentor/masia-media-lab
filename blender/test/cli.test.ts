import { describe, expect, it } from 'vitest';
import { parseRenderArgs } from '../src/cli.ts';
import { dockerRunArgs, imageTag } from '../src/docker.ts';
import { frameSelection } from '../src/render.ts';

const path = { version: 1 as const, scene: 'island', fps: 30, frames: Array.from({ length: 10 }, (_, i) => ({ t: i / 30, eye: [0, 1, 0] as [number, number, number], look: [0, 1, -1] as [number, number, number], fovDeg: 60 })) };

describe('render arguments', () => {
  it('reads the documented command, with pnpm\'s bare -- in front', () => {
    const o = parseRenderArgs(['--', '--scene', 'island', '--path', 'f.json', '--out', 'o.mp4', '--from', '2', '--to', '5', '--size', '640x360', '--samples', '16', '--gpu']);
    expect(o).toMatchObject({ scene: 'island', path: 'f.json', out: 'o.mp4', from: 2, to: 5, size: { w: 640, h: 360 }, samples: 16, gpu: true, cpus: 6, memory: '6g' });
    expect(parseRenderArgs(['--out', 'd', '--only', '0,100, 5']).only).toEqual([0, 100, 5]);
    expect(parseRenderArgs(['--out', 'd']).path).toMatch(/island[\\/]flights[\\/]film\.json$/);
    expect([parseRenderArgs(['--out', 'd']).pack, parseRenderArgs(['--out', 'd', '--pack']).pack]).toEqual([false, true]);
  });

  it('refuses what it cannot render, saying what is wrong', () => {
    expect(() => parseRenderArgs(['--scene', 'city', '--out', 'd'])).toThrow(/known scenes are island/);
    expect(() => parseRenderArgs([])).toThrow(/--out is required/);
    expect(() => parseRenderArgs(['--out', 'd', '--size', '1280'])).toThrow(/WxH/);
    expect(() => parseRenderArgs(['--out', 'd', '--from', '-1'])).toThrow();
    expect(() => parseRenderArgs(['--out', 'd', '--memory', 'lots'])).toThrow(/--memory/);
  });

  it('selects frames inside the path only', () => {
    expect(frameSelection(path, {})).toHaveLength(10);
    expect(frameSelection(path, { from: 3, to: 5 })).toEqual([3, 4, 5]);
    expect(frameSelection(path, { only: [9, 0, 9] })).toEqual([0, 9]);
    expect(() => frameSelection(path, { only: [10] })).toThrow(/outside the path \(0\.\.9\)/);
    expect(() => frameSelection(path, { from: 5, to: 3 })).toThrow(/before/);
    expect(() => frameSelection(path, { only: [1], from: 0 })).toThrow(/do not go together/);
  });
});

describe('docker run', () => {
  it('limits the container and mounts read-only what it only reads', () => {
    const a = dockerRunArgs({ image: 'img:1', cpus: 6, memory: '6g', gpu: true, user: '1000:1000', mounts: [{ src: '/s', dst: '/scene', readonly: true }, { src: '/o', dst: '/out' }], args: ['blender', '-b'] });
    expect(a).toEqual(['run', '--rm', '--cpus', '6', '--memory', '6g', '--gpus', 'all', '--user', '1000:1000',
      '--mount', 'type=bind,src=/s,dst=/scene,readonly', '--mount', 'type=bind,src=/o,dst=/out', 'img:1', 'blender', '-b']);
  });

  it('names the image after Blender and the Dockerfile', () => {
    expect(imageTag()).toMatch(/^masia-media-lab-blender:5\.2\.3-[0-9a-f]{12}$/);
  });
});
