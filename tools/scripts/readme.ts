/**
 * The table of every tool in `tools/README.md`, made from `REGISTRY`: name, whether it reads or writes, and its one-sentence summary.
 * The README holds it between `<!-- tools-table -->` and `<!-- /tools-table -->`; `test/readme.test.ts` fails when the two differ.
 *
 *   node --experimental-transform-types --no-warnings scripts/readme.ts           rewrites the table in README.md
 *   node --experimental-transform-types --no-warnings scripts/readme.ts --check   exit 1 when README.md is not the registry's table
 *
 * (`pnpm --filter @masia-media-lab/studio-tools readme` runs the first.)
 */
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { ToolDef } from '../src/define.ts';

export const TABLE_START = '<!-- tools-table -->';
export const TABLE_END = '<!-- /tools-table -->';

const cell = (text: string): string => text.replace(/\|/g, '\\|').replace(/\s*\n\s*/g, ' ');

/** The block between the markers: a line with the counts, then one row per tool in the registry's order. */
export function toolsTable(tools: readonly Pick<ToolDef, 'name' | 'summary' | 'write'>[]): string {
  const missing = tools.filter((t) => !t.summary).map((t) => t.name);
  if (missing.length > 0) throw new Error(`no summary for ${missing.join(', ')}`);
  const reads = tools.filter((t) => !t.write).length;
  return [
    `${tools.length} tools, in the order of \`REGISTRY\`: ${reads} read the film, ${tools.length - reads} can change it. Made from`,
    '`src/registry.ts` by `pnpm --filter @masia-media-lab/studio-tools readme`; `test/readme.test.ts` fails when this table and',
    'the registry differ.',
    '',
    '| Tool | Reads or writes | What it does |',
    '|---|---|---|',
    ...tools.map((t) => `| \`${t.name}\` | ${t.write ? 'write' : 'read'} | ${cell(t.summary!)} |`),
  ].join('\n');
}

/** The text between the markers of a README (trimmed), or an error that names what is missing. */
export function tableIn(readme: string): string {
  const a = readme.indexOf(TABLE_START);
  const b = readme.indexOf(TABLE_END);
  if (a < 0 || b < a) throw new Error(`README.md has no ${TABLE_START} … ${TABLE_END} block`);
  return readme.slice(a + TABLE_START.length, b).trim();
}

/** The README with `table` between its markers, and nothing else changed. */
export function withTable(readme: string, table: string): string {
  tableIn(readme);
  const a = readme.indexOf(TABLE_START) + TABLE_START.length;
  return `${readme.slice(0, a)}\n${table}\n${readme.slice(readme.indexOf(TABLE_END))}`;
}

export const README = fileURLToPath(new URL('../README.md', import.meta.url));

async function main(argv: readonly string[]): Promise<number> {
  const { REGISTRY } = await import('../src/registry.ts');
  const readme = await readFile(README, 'utf8');
  const next = withTable(readme, toolsTable(REGISTRY.tools));
  if (argv.includes('--check')) {
    if (next === readme) return 0;
    process.stderr.write('tools/README.md: the table of tools is not the registry\'s; run `pnpm --filter @masia-media-lab/studio-tools readme`\n');
    return 1;
  }
  if (next !== readme) await writeFile(README, next);
  process.stdout.write(`tools/README.md: ${REGISTRY.tools.length} tools\n`);
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) process.exitCode = await main(process.argv.slice(2));
