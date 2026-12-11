import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = join(import.meta.dirname, '../src');

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? sources(p) : p.endsWith('.ts') ? [p] : [];
  });
}

/** Places that may touch the wall clock: the dev page (the rAF timestamp), the tripwire itself, the Node file server. */
const ALLOWED = new Set(['dev/main.ts', 'guard.ts']);
const BANNED = [/Math\.random\s*\(/, /Date\.now\s*\(/, /new Date\s*\(/, /performance\.now\s*\(/, /requestAnimationFrame\s*\(/, /setTimeout\s*\(/, /setInterval\s*\(/];

describe('purity of the engine source', () => {
  const files = sources(SRC).map((p) => ({ rel: relative(SRC, p).replaceAll('\\', '/'), text: readFileSync(p, 'utf8') }));

  it('found the sources', () => {
    expect(files.length).toBeGreaterThan(20);
  });

  it('reads no clock, no timer and no unseeded random outside the allowed files', () => {
    const hits: string[] = [];
    for (const f of files) {
      if (ALLOWED.has(f.rel)) continue;
      // strip comments so prose that names a banned call does not trip the scan
      const code = f.text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
      for (const re of BANNED) if (re.test(code)) hits.push(`${f.rel}: ${re.source}`);
    }
    expect(hits).toEqual([]);
  });
});
