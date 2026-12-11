import { openSync, readSync, closeSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { FILM_DIR, pad2, readJson, type Scenes } from './helpers.ts';

const MEDIA = join(FILM_DIR, 'media');
const scenes = readJson<Scenes>('data/scenes.json');

const MB = 1024 * 1024;

/** Top-level boxes of an mp4: [type, offset, size]. */
function topBoxes(file: string): [string, number, number][] {
  const fd = openSync(file, 'r');
  const size = statSync(file).size;
  const out: [string, number, number][] = [];
  try {
    let pos = 0;
    const head = Buffer.alloc(16);
    while (pos + 8 <= size) {
      readSync(fd, head, 0, 16, pos);
      let boxSize = head.readUInt32BE(0);
      const type = head.toString('latin1', 4, 8);
      if (boxSize === 1) boxSize = Number(head.readBigUInt64BE(8));
      if (boxSize === 0) boxSize = size - pos;
      out.push([type, pos, boxSize]);
      if (boxSize < 8) break;
      pos += boxSize;
    }
  } finally {
    closeSync(fd);
  }
  return out;
}

/** Movie duration in seconds, from the mvhd box inside moov. */
function mp4Duration(file: string): number {
  const moov = topBoxes(file).find(([t]) => t === 'moov');
  if (!moov) throw new Error('no moov box');
  const buf = readFileSync(file).subarray(moov[1], moov[1] + moov[2]);
  const at = buf.indexOf('mvhd', 0, 'latin1');
  const body = at + 4; // version/flags start here
  const version = buf.readUInt8(body);
  if (version === 1) return Number(buf.readBigUInt64BE(body + 24)) / buf.readUInt32BE(body + 20);
  const timescale = buf.readUInt32BE(body + 12);
  const duration = buf.readUInt32BE(body + 16);
  return duration / timescale;
}

/** Width and height from the first SOF marker of a JPEG. */
function jpegSize(file: string): { width: number; height: number } {
  const b = readFileSync(file);
  expect(b.readUInt16BE(0)).toBe(0xffd8);
  let p = 2;
  while (p + 9 < b.length) {
    if (b[p] !== 0xff) throw new Error('lost marker sync');
    const marker = b[p + 1]!;
    const len = b.readUInt16BE(p + 2);
    if ((marker >= 0xc0 && marker <= 0xcf) && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      return { height: b.readUInt16BE(p + 5), width: b.readUInt16BE(p + 7) };
    }
    p += 2 + len;
  }
  throw new Error('no SOF marker');
}

describe('trailer.mp4', () => {
  const file = join(MEDIA, 'trailer.mp4');

  it('fits the 10 MB budget', () => {
    expect(statSync(file).size).toBeLessThanOrEqual(10 * MB);
  });

  it('is H.264 + AAC in an mp4 with the moov box before the media (faststart)', () => {
    const boxes = topBoxes(file).map(([t]) => t);
    expect(boxes[0]).toBe('ftyp');
    expect(boxes.indexOf('moov')).toBeGreaterThan(-1);
    expect(boxes.indexOf('moov')).toBeLessThan(boxes.indexOf('mdat'));
    const head = readFileSync(file).toString('latin1');
    expect(head).toContain('avc1');
    expect(head).toContain('mp4a');
  });

  it('runs 45-60 s', () => {
    const d = mp4Duration(file);
    expect(d).toBeGreaterThanOrEqual(45);
    expect(d).toBeLessThanOrEqual(60);
  });
});

describe('trailer-preview.webp', () => {
  const file = join(MEDIA, 'trailer-preview.webp');
  const b = readFileSync(file);

  it('fits the 6 MB budget', () => {
    expect(b.length).toBeLessThanOrEqual(6 * MB);
  });

  it('is an animated WebP of 800x450', () => {
    expect(b.toString('latin1', 0, 4)).toBe('RIFF');
    expect(b.toString('latin1', 8, 12)).toBe('WEBP');
    expect(b.toString('latin1', 12, 16)).toBe('VP8X');
    expect(b.readUInt8(20) & 0x02).toBe(0x02); // animation flag
    expect(1 + b.readUIntLE(24, 3)).toBe(800);
    expect(1 + b.readUIntLE(27, 3)).toBe(450);
    expect(b.indexOf('ANIM', 0, 'latin1')).toBeGreaterThan(0);
  });
});

describe('scene stills', () => {
  for (const s of scenes.scenes) {
    const name = `scene-${pad2(s.scene)}.jpg`;
    it(`${name} is 1280 px wide and 150 KB or less`, () => {
      const file = join(MEDIA, name);
      expect(statSync(file).size).toBeLessThanOrEqual(150 * 1000);
      const { width, height } = jpegSize(file);
      expect(width).toBe(1280);
      expect(height).toBeGreaterThan(600);
    });
  }
});
