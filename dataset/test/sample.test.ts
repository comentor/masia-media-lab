import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readManifest } from '../src/seal.ts';
import { verifyDataset } from '../src/verify.ts';

/** The sample committed with the package: four clips of sixteen frames at 256x144, as the README shows, and it verifies. */
const sample = resolve(import.meta.dirname, '..', 'sample');

describe('the committed sample', () => {
  it('is four clips of both worlds, sixteen frames at 256x144, under 8 MB', () => {
    const lines = readManifest(sample);
    expect(lines.map((l) => l.world)).toEqual(['city', 'city', 'island', 'island']);
    for (const l of lines) expect([l.frames, l.width, l.height]).toEqual([16, 256, 144]);
    expect(lines.reduce((n, l) => n + l.bytes, 0)).toBeLessThan(8 * 1024 * 1024);
  });

  it('passes verify', () => {
    const r = verifyDataset(sample);
    expect(r.failures).toEqual([]);
    expect(r.clips).toHaveLength(4);
  });
});
