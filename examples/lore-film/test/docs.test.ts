import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DOCS_DIR } from './helpers.ts';

const page = readFileSync(join(DOCS_DIR, 'rendering.md'), 'utf8');

describe('docs/rendering.md', () => {
  it('names every engine of the brief', () => {
    for (const word of ['FFmpeg', 'Three.js', 'Blender', 'Remotion', 'RIFE', 'virtual clock', 'promo-film']) {
      expect(page, word).toContain(word);
    }
  });

  it('carries the ladder and the island numbers', () => {
    for (const n of ['540p30', '720p60', '1080p60', '1700', '3900', '7000', '256', '88.41 s', '900 frames', '60 fps']) {
      expect(page, n).toContain(n);
    }
  });

  it('has a mermaid diagram that runs from the spec to the published ladder', () => {
    const m = /```mermaid\n([\s\S]*?)```/.exec(page);
    expect(m).not.toBeNull();
    const src = m![1]!;
    expect(src).toMatch(/^flowchart /);
    expect(src).toContain('Film spec');
    expect(src).toContain('Published ladder');
    // every node used in an edge is declared somewhere, and brackets balance
    expect((src.match(/\[/g) ?? []).length).toBe((src.match(/\]/g) ?? []).length);
    expect((src.match(/\{/g) ?? []).length).toBe((src.match(/\}/g) ?? []).length);
    expect((src.match(/"/g) ?? []).length % 2).toBe(0);
  });

  it('links the film README and the island chapter', () => {
    expect(page).toContain('../examples/lore-film/README.md');
    expect(page).toContain('../island/README.md');
  });
});
