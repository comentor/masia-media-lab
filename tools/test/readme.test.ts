/**
 * The catalogue a person reads is the registry: the table in tools/README.md is `toolsTable(REGISTRY)`, every tool has a one-sentence
 * summary, and every "N tools" the docs and the package description say is the number of tools `REGISTRY` holds.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { FLIGHT_TOOLS, KEYFRAME_TOOLS, NEURAL_TOOLS, REGISTRY, SOUND_TOOLS, STEER_TOOLS } from '../src/index.ts';
import { README, tableIn, toolsTable, withTable, TABLE_END, TABLE_START } from '../scripts/readme.ts';

const ROOT = join(import.meta.dirname, '..', '..');
const readme = readFileSync(README, 'utf8');

describe('the table of tools in README.md', () => {
  it('is the registry\'s, row for row (`pnpm --filter @masia-media-lab/studio-tools readme` writes it)', () => {
    expect(tableIn(readme)).toBe(toolsTable(REGISTRY.tools));
  });

  it('names every tool once, in the registry\'s order, with read or write as the registry marks it', () => {
    const rows = tableIn(readme).split('\n').filter((l) => l.startsWith('| `'));
    expect(rows.map((r) => /^\| `([a-z_]+)`/.exec(r)![1])).toEqual(REGISTRY.tools.map((t) => t.name));
    expect(rows.map((r) => r.split(' | ')[1])).toEqual(REGISTRY.tools.map((t) => (t.write ? 'write' : 'read')));
  });

  it('is put between the markers and nowhere else, and a README without them is refused', () => {
    const doc = `# x\n\nabove\n\n${TABLE_START}\nold\n${TABLE_END}\n\nbelow\n`;
    expect(withTable(doc, '| a |')).toBe(`# x\n\nabove\n\n${TABLE_START}\n| a |\n${TABLE_END}\n\nbelow\n`);
    expect(() => withTable('# no markers\n', '| a |')).toThrow(/no <!-- tools-table -->/);
    expect(() => toolsTable([{ name: 'studio_x', write: false }])).toThrow(/no summary for studio_x/);
  });
});

describe('a tool\'s summary', () => {
  it('is one plain sentence: a capital, one full stop at the end, no code, short enough for a table cell', () => {
    for (const t of REGISTRY.tools) {
      const s = t.summary ?? '';
      expect(s, t.name).toMatch(/^[A-Z][^`|]*\.$/);
      expect(s.slice(0, -1), `${t.name}: one sentence`).not.toMatch(/[.!?](\s|$)/);
      expect(s.length, t.name).toBeLessThanOrEqual(150);
      expect(s, `${t.name}: says it in other words than its name`).not.toContain(t.name);
    }
  });
});

/** Every Markdown file at the top of the repository and one folder down, the tools package's description and its index. */
function docs(): string[] {
  const files = ['tools/package.json', 'tools/src/index.ts'];
  for (const entry of readdirSync(ROOT, { withFileTypes: true })) {
    if (entry.isFile() && entry.name.endsWith('.md')) files.push(entry.name);
    if (!entry.isDirectory() || entry.name.startsWith('.') || entry.name === 'node_modules') continue;
    for (const inner of readdirSync(join(ROOT, entry.name), { withFileTypes: true })) {
      if (inner.isFile() && inner.name.endsWith('.md')) files.push(`${entry.name}/${inner.name}`);
    }
  }
  return files;
}

describe('the number of tools the docs give', () => {
  it('is the registry\'s wherever a doc says "N tools", "N typed tools" or "N studio tools"', () => {
    const said: string[] = [];
    for (const file of docs()) {
      const text = readFileSync(join(ROOT, file), 'utf8');
      for (const m of text.matchAll(/\b(\d+) (?:typed |studio )?tools\b/g)) {
        said.push(`${file}: ${m[0]}`);
        expect(Number(m[1]), `${file}: "${m[0]}"`).toBe(REGISTRY.tools.length);
      }
    }
    // the count is said where a reader meets it first: the repository's README, this package's README and its npm description
    for (const file of ['README.md', 'tools/README.md', 'tools/package.json']) expect(said.some((s) => s.startsWith(`${file}:`)), file).toBe(true);
  });

  it('is each group\'s own where this README says how many tools a file holds', () => {
    const words: Record<string, number> = { three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
    const groups: Record<string, number> = { SOUND_TOOLS: SOUND_TOOLS.length, NEURAL_TOOLS: NEURAL_TOOLS.length, KEYFRAME_TOOLS: KEYFRAME_TOOLS.length, STEER_TOOLS: STEER_TOOLS.length, FLIGHT_TOOLS: FLIGHT_TOOLS.length };
    const found = [...readme.matchAll(/holds (\w+) tools .*?exported as `(\w+)`/g)].map((m) => [m[2]!, words[m[1]!]] as const);
    expect(found.map(([group]) => group).sort()).toEqual(Object.keys(groups).sort());
    for (const [group, n] of found) expect(n, group).toBe(groups[group]);
  });
});
