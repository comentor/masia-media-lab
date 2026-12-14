/**
 * `pnpm --filter @masia-media-lab/neural bench -- --pack <dir> --adapter <id> --scene <name> --out <dir>`: a model with the pack's
 * control and without it, the same prompt, seed, length and size, read by the same gates (bench.ts). `bench -- table` makes the table
 * from every record under a folder, and `--write <file>` puts it between the markers of a README.
 *
 * Exit code: 0 done (whatever the gates said: a failed gate is a row of the table), 2 the command was used wrongly or a run broke.
 */
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import { adapterIds, type AdapterConfig } from './adapter.ts';
import { ARMS, benchRecords, benchTable, runBench, writeTableInto, type Arm } from './bench.ts';
import { withoutLeadingDashes } from './cli.ts';
import { PASS_FPS } from './pass.ts';

export const BENCH_USAGE = `bench -- --pack <dir> --adapter <id> --scene <name> --out <dir> [options]
bench -- table [--dir <folder>] [--write <file>]

Runs the adapter twice on the pack: with its control (--set control=on) and without it (control=off: only the first frame or the text,
as the model allows), with the same prompt, seed, length and size. Each side is a neural pass in <out>/with and <out>/without; the
record (bench.json) and a sheet of five moments (sheet.jpg: the pack, without, with) go to --record (default <out>).

  --pack <dir>          the control pack (required)
  --adapter <id>        the model: a file in src/adapters/
  --scene <name>        what the pack is of (city, island): the table's first column (required)
  --out <dir>           where the two passes go (required)
  --record <dir>        where bench.json and sheet.jpg go (default --out)
  --clip <name>         the clip's name within the scene (default <scene>-s<seed>)
  --label <text>        the model's name in the table (default the "with" side's model)
  --seed <n>            the seed of both sides (default 1)
  --prompt <text>       the prompt of both sides
  --fps <n>             the rate the clip plays at (default ${PASS_FPS})
  --arm with|without    run one side only; the other is kept from the record already in --record
  --set <key=value>     a setting of the adapter's own (again for more); control is set by the bench
  --poll-ms <n>, --timeout-min <n>   how the jobs are waited on (3000 ms, 45 min)

  table                 the Markdown table of every bench.json under --dir (default bench), printed, or put between
                        <!-- bench-table --> and <!-- /bench-table --> of --write <file>`;

class UsageError extends Error {}

export async function benchMain(argv: readonly string[], out: (line: string) => void = console.log, err: (line: string) => void = console.error): Promise<number> {
  let values;
  let positionals: string[];
  try {
    ({ values, positionals } = parseArgs({
      args: withoutLeadingDashes(argv),
      allowPositionals: true,
      options: {
        pack: { type: 'string' }, adapter: { type: 'string' }, scene: { type: 'string' }, out: { type: 'string' }, record: { type: 'string' }, clip: { type: 'string' },
        label: { type: 'string' }, seed: { type: 'string' }, prompt: { type: 'string' }, fps: { type: 'string' }, arm: { type: 'string' }, set: { type: 'string', multiple: true },
        'poll-ms': { type: 'string' }, 'timeout-min': { type: 'string' }, dir: { type: 'string' }, write: { type: 'string' }, help: { type: 'boolean', short: 'h' },
      },
    }));
  } catch (error) {
    err(`${(error as Error).message}\n\n${BENCH_USAGE}`);
    return 2;
  }
  if (values.help) {
    out(BENCH_USAGE);
    return 0;
  }
  try {
    if (positionals[0] === 'table') {
      const found = await benchRecords(values.dir ?? 'bench');
      if (found.length === 0) throw new UsageError(`no bench.json under ${values.dir ?? 'bench'}`);
      const table = benchTable(found.map((f) => f.record));
      if (values.write) {
        await writeTableInto(values.write, table);
        out(`the table of ${found.length} records is in ${values.write}`);
      } else out(table);
      return 0;
    }
    if (positionals.length > 0) throw new UsageError(`unknown: ${positionals.join(' ')}`);
    if (!values.pack) throw new UsageError('--pack <dir> is required');
    if (!values.adapter) throw new UsageError(`--adapter <id> is required: ${(await adapterIds()).join(', ')}`);
    if (!values.scene) throw new UsageError('--scene <name> is required');
    if (!values.out) throw new UsageError('--out <dir> is required');
    const seed = Number(values.seed ?? 1);
    if (!Number.isInteger(seed) || seed < 0) throw new UsageError(`--seed is a whole number, got '${values.seed}'`);
    const fps = values.fps === undefined ? undefined : Number(values.fps);
    if (fps !== undefined && !(fps > 0)) throw new UsageError(`--fps is a number over 0, got '${values.fps}'`);
    if (values.arm !== undefined && !(ARMS as readonly string[]).includes(values.arm)) throw new UsageError(`--arm is with or without, got '${values.arm}'`);
    const config: Record<string, string | number | boolean> = {};
    for (const kv of values.set ?? []) {
      const at = kv.indexOf('=');
      if (at < 1) throw new UsageError(`--set takes key=value, got '${kv}'`);
      if (kv.slice(0, at) === 'control') throw new UsageError('control is what the bench sets (on, then off): leave it out of --set');
      config[kv.slice(0, at)] = kv.slice(at + 1);
    }
    if (values['poll-ms'] !== undefined) config['pollMs'] = Number(values['poll-ms']);
    if (values['timeout-min'] !== undefined) config['timeoutMin'] = Number(values['timeout-min']);
    const record = await runBench({
      pack: values.pack,
      adapter: values.adapter,
      adapterConfig: config as AdapterConfig,
      out: values.out,
      ...(values.record !== undefined ? { record: values.record } : {}),
      scene: values.scene,
      ...(values.clip !== undefined ? { clip: values.clip } : {}),
      ...(values.label !== undefined ? { label: values.label } : {}),
      seed,
      ...(values.prompt !== undefined ? { prompt: values.prompt } : {}),
      ...(fps !== undefined ? { fps } : {}),
      ...(values.arm !== undefined ? { arms: [values.arm as Arm] } : {}),
      progress: out,
    });
    out(benchTable([record]));
    return 0;
  } catch (error) {
    err(error instanceof UsageError ? `${error.message}\n\n${BENCH_USAGE}` : `bench: ${(error as Error).message}`);
    return 2;
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) process.exitCode = await benchMain(process.argv.slice(2));
