import { execFile } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, statSync, readdirSync, writeFileSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { afterAll, describe, expect, it } from 'vitest';
import { artifactPath, digest, readArtifacts } from '../src/artifacts.mjs';
import { ATLAS, bakeSkin, coverWindow, type Rgba } from '../src/bake-skin';
import { decodeImage, encodeImage } from '../src/codec';
import { contrastSource } from '../src/contrast-source';

const PKG = resolve(import.meta.dirname, '..');
const exec = promisify(execFile);
const work = mkdtempSync(join(tmpdir(), 'mml-sphere-bake-'));
afterAll(() => { rmSync(work, { recursive: true, force: true }); });

const flat = (w: number, h: number, rgb: readonly [number, number, number]): Rgba => {
  const data = new Uint8Array(w * h * 4);
  for (let i = 0; i < w * h; i += 1) data.set([...rgb, 255], i * 4);
  return { width: w, height: h, data };
};
const at = (img: Rgba, x: number, y: number): number[] => Array.from(img.data.subarray((y * img.width + x) * 4, (y * img.width + x) * 4 + 3));

describe('bakeSkin: a picture laid on the scutes', () => {
  it('the same picture and options give the same bytes', () => {
    const src = contrastSource(256, 128);
    const a = bakeSkin(src, { size: 128 });
    const b = bakeSkin(src, { size: 128 });
    expect(digest(a.data).sha256).toBe(digest(b.data).sha256);
    expect([a.width, a.height]).toEqual([128, 128]);
  });

  it('cuts a seam groove on every cell edge and leaves the cell middle lit', () => {
    const out = bakeSkin(flat(64, 32, [200, 200, 200]), { size: 1024, jitter: 0 });
    const cellW = 1024 / ATLAS.cols;
    const cellH = 1024 / ATLAS.rows;
    const edge = at(out, Math.round(cellW * 3), Math.round(cellH * 2.5));
    const middle = at(out, Math.round(cellW * 3.5), Math.round(cellH * 2.5));
    expect(edge[0]!).toBeLessThan(90);
    expect(middle[0]!).toBe(200);
  });

  it('--as-atlas only resamples', () => {
    const out = bakeSkin(flat(10, 10, [12, 34, 56]), { size: 32, asAtlas: true });
    for (const [x, y] of [[0, 0], [16, 16], [31, 31]] as const) expect(at(out, x, y)).toEqual([12, 34, 56]);
  });

  it('the seed changes the scute tones', () => {
    const src = flat(64, 32, [150, 150, 150]);
    expect(digest(bakeSkin(src, { size: 64, seed: 1 }).data).sha256).not.toBe(digest(bakeSkin(src, { size: 64, seed: 2 }).data).sha256);
  });

  it('takes the 2:1 window from the middle of any picture', () => {
    expect(coverWindow(400, 100)).toEqual({ x: 100, y: 0, w: 200, h: 100 });
    expect(coverWindow(100, 100)).toEqual({ x: 0, y: 25, w: 100, h: 50 });
  });

  it('PNG and JPEG round-trip through the codec', () => {
    const img = contrastSource(64, 32);
    expect(decodeImage(encodeImage(img, 'png')).data).toEqual(img.data);
    const j = decodeImage(encodeImage(img, 'jpg', 95));
    expect([j.width, j.height]).toEqual([64, 32]);
  });
});

describe('artifacts.json: what the package ships', () => {
  const list = readArtifacts();

  it('names the engine and the two skins, and every file on disk matches its sha256 and size', () => {
    expect(list.map((a) => a.id)).toEqual(expect.arrayContaining(['sphere-engine', 'skin-film', 'skin-contrast']));
    for (const a of list) {
      const path = artifactPath(a);
      expect(path, a.id).not.toBeNull();
      const bytes = readFileSync(path!);
      if (a.sha256) expect(digest(bytes), a.id).toEqual({ sha256: a.sha256, bytes: a.bytes });
    }
  });

  it('the media of the package stay under 15 MB', () => {
    let total = 0;
    const walk = (dir: string): void => {
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        if (e.name === 'node_modules' || e.name === 'out' || e.name === 'dist') continue;
        const p = join(dir, e.name);
        if (e.isDirectory()) walk(p);
        else if (/\.(jpe?g|png|webp|glb|mp4)$/i.test(e.name)) total += statSync(p).size;
      }
    };
    walk(PKG);
    expect(total).toBeLessThan(15 * 1024 * 1024);
  });
});

describe('bake:skin, the command', () => {
  it('writes the atlas and puts it in artifacts.json with its sha256 and size', async () => {
    // A copy of the package's artifacts.json is the one the command updates: the real one stays as it is.
    const pic = join(work, 'stripes.png');
    writeFileSync(pic, encodeImage(contrastSource(128, 64), 'png'));
    const artifacts = join(work, 'artifacts.json');
    copyFileSync(join(PKG, 'artifacts.json'), artifacts);
    // Node with tsx as a loader, not the `.bin/tsx` shim: on Windows that shim is a `.cmd` file, which execFile cannot start.
    await exec(process.execPath, ['--import', 'tsx', join(PKG, 'src/bake-skin-cli.ts'), '--texture', pic, '--out', join(work, 'skins'), '--size', '64', '--artifacts', artifacts], { cwd: PKG });
    const file = join(work, 'skins/stripes.jpg');
    const added = readArtifacts(artifacts).find((a) => a.id === 'skin-stripes');
    expect(added).toMatchObject({ kind: 'texture', ...digest(readFileSync(file)) });
    expect(readArtifacts().find((a) => a.id === 'skin-stripes')).toBeUndefined();
  });
});
