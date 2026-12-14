import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Repo-wide: a size the code prints carries the unit it was computed in. Dividing by 1024 (or 1 << 20, 1048576) gives KiB and MiB, so
 * a line that does that and writes `KB` or `MB` next to it states a number 2.4 % (KiB) or 4.9 % (MiB) off what it says. The
 * check reads every tracked source outside the tests (the scripts' logs, the CLIs, the editor's page, the tools' messages)
 * line by line; a binary divisor and a decimal label on one line fail it.
 */
const ROOT = resolve(import.meta.dirname, '..', '..');
const BINARY = /\/\s*\(?\s*1024\b|\b1024\s*\*\s*1024\b|\b1_?048_?576\b|\b1\s*<<\s*(?:10|20|30)\b|\b1024\s*\*\*\s*[23]\b|\b2\s*\*\*\s*(?:10|20|30)\b/;
const DECIMAL_LABEL = /\b(?:kB|KB|MB|GB)\b/;

describe('size units', () => {
  const sources = execFileSync('git', ['ls-files', '-z', '--', '*.ts', '*.tsx', '*.mts', '*.mjs', '*.js', '*.cjs'], { cwd: ROOT, encoding: 'utf8' })
    .split('\0')
    .filter((f) => f !== '' && !/(^|\/)(test|tests|__snapshots__)\//.test(f) && !/\.test\.[cm]?[jt]sx?$/.test(f));

  it('reads the sources', () => {
    expect(sources.length).toBeGreaterThan(200);
    expect(sources).toContain('site/build.mjs');
  });

  it('prints KiB and MiB where it divides by 1024', () => {
    const wrong: string[] = [];
    for (const f of sources) {
      readFileSync(join(ROOT, f), 'utf8')
        .split('\n')
        .forEach((line, i) => {
          if (BINARY.test(line) && DECIMAL_LABEL.test(line)) wrong.push(`${f}:${i + 1}: ${line.trim().slice(0, 140)}`);
        });
    }
    expect(wrong).toEqual([]);
  });
});
