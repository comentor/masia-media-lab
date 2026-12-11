import { readFileSync, readdirSync, statSync } from 'node:fs';
import { extname, join, relative, sep } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DOCS_DIR, EXAMPLES_DIR, FILM_DIR, ROOT_DIR } from './helpers.ts';

/**
 * This chapter is read by outsiders, so it must not carry private names, hosts, paths or non-English text.
 * The patterns are assembled from pieces so that this file does not contain what it forbids.
 */
const j = (...parts: string[]) => parts.join('');
const BS = String.fromCharCode(92); // a backslash
const BANNED: [string, RegExp][] = [
  ['a vendor name from the brief', new RegExp(`${BS}b(${j('run', 'way')}|${j('he', 'ra')}|${j('ale', 'ph')})${BS}b`, 'i')],
  ['a family name', new RegExp(`${j('gali', 'un')}|${BS}b(${j('th', 'ea')}|${j('kus', 'ia')})${BS}b`, 'i')],
  ['a machine or account name', new RegExp(`${j('yen', 'ot')}|${j('log', 'hi')}|${j('come', 'ntor')}`, 'i')],
  ['a Windows path', new RegExp(`[A-Za-z]:[${BS}${BS}/][^/]`)],
  ['a home directory', new RegExp(j('/us', 'ers/'), 'i')],
  ['an email domain', new RegExp(j('@g', 'mail'), 'i')],
  ['a secret store word', new RegExp(j('vau', 'lt'), 'i')],
  ['a Russian-domain host', new RegExp(`${BS}.${j('r', 'u')}${BS}b`, 'i')],
  ['Cyrillic text', new RegExp(`[${BS}u0400-${BS}u04FF]`)],
];

const TEXT = new Set(['.md', '.json', '.mjs', '.ts', '.mts', '.yml', '.yaml', '']);
const SKIP_DIRS = new Set(['node_modules', '.cache', '.trailer-work', 'media', 'out']);

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) {
      if (!SKIP_DIRS.has(name)) walk(p, out);
    } else if (TEXT.has(extname(name))) {
      out.push(p);
    }
  }
  return out;
}

const files = [...walk(EXAMPLES_DIR), ...walk(DOCS_DIR)].filter((f) => !f.endsWith('pnpm-lock.yaml'));

describe('private names and paths', () => {
  it('scans the chapter, not nothing', () => {
    const rel = files.map((f) => relative(ROOT_DIR, f).split(sep).join('/'));
    expect(rel).toContain('examples/lore-film/README.md');
    expect(rel).toContain('docs/rendering.md');
    expect(rel.length).toBeGreaterThan(8);
  });

  for (const [what, re] of BANNED) {
    it(`no ${what}`, () => {
      const hits: string[] = [];
      for (const f of files) {
        readFileSync(f, 'utf8')
          .split('\n')
          .forEach((line, i) => {
            if (re.test(line)) hits.push(`${relative(FILM_DIR, f)}:${i + 1}`);
          });
      }
      expect(hits).toEqual([]);
    });
  }
});
