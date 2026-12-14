/**
 * The sound command. Paths on the command line are relative to where it was run (pnpm passes that as INIT_CWD).
 *
 *   sound adapters                                       the voice adapters and what each needs
 *   sound takes <film.json> --adapter <id> [--lang en]   voice the sentences that have no usable take; writes the film back
 *   sound sfx <whoosh|chime|tick> --out <file.wav>       an effect made by code
 *   sound peaks <file> [--out <peaks.json>]              waveform peaks, cached by the file's sha256
 *   sound layout <film.json> --out <file.svg>            the track layout of audioTimeline as a picture
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { audioTimeline, FilmSpecSchema, hasErrors, validate, type FilmSpec } from '@masia-media-lab/spec';
import { adapterIds, voiceOf, type AdapterConfig } from './adapter.ts';
import { layoutSvg } from './layout.ts';
import { filePeaks } from './peaks.ts';
import { makeSfx, SFX_KINDS, type SfxKind } from './sfx.ts';
import { voiceFilm } from './takes.ts';
import { encodeWav, durationMs } from './wav.ts';
import { sha256Of } from './peaks.ts';

const USAGE = [
  'sound adapters',
  'sound takes <film.json> --adapter fake|kokoro [--lang L] [--voice V] [--speed X] [--seed N] [--set key=value ...]',
  '            [--media media/vo] [--only s01.1,s02.1] [--redo] [--no-pick] [--fit] [--out film.json]',
  'sound sfx whoosh|chime|tick --out <file.wav> [--dur MS] [--seed N] [--pitch HZ] [--peak 0..1]',
  'sound peaks <file> [--per-second N] [--cache DIR] [--out peaks.json]',
  'sound layout <film.json> --out <file.svg> [--lang L] [--width PX]',
].join('\n');

const here = (p: string): string => resolve(process.env['INIT_CWD'] ?? process.cwd(), p);

/** Write a file the command was asked for, making its folder first: `--out sfx/whoosh.wav` with no `sfx/` yet. */
async function writeOut(file: string, data: string | Uint8Array): Promise<void> {
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, data);
}

const num = (v: string | undefined, name: string): number | undefined => {
  if (v === undefined) return undefined;
  const n = Number(v);
  if (!Number.isFinite(n)) throw new Error(`--${name} wants a number, got "${v}"`);
  return n;
};

async function readFilm(file: string): Promise<FilmSpec> {
  return FilmSpecSchema.parse(JSON.parse(await readFile(file, 'utf8')));
}

async function main(argv: string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      adapter: { type: 'string' },
      lang: { type: 'string' },
      voice: { type: 'string' },
      speed: { type: 'string' },
      seed: { type: 'string' },
      set: { type: 'string', multiple: true },
      media: { type: 'string' },
      only: { type: 'string' },
      redo: { type: 'boolean' },
      'no-pick': { type: 'boolean' },
      fit: { type: 'boolean' },
      out: { type: 'string' },
      dur: { type: 'string' },
      pitch: { type: 'string' },
      peak: { type: 'string' },
      'per-second': { type: 'string' },
      cache: { type: 'string' },
      width: { type: 'string' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  const [cmd, target] = positionals;
  if (values.help || !cmd) {
    console.log(USAGE);
    return cmd ? 0 : 2;
  }

  if (cmd === 'adapters') {
    for (const id of await adapterIds()) {
      const v = await voiceOf(id);
      console.log(`${id.padEnd(8)} ${v.info.model} (voice ${v.info.voice}; ${v.info.langs.join(', ')}; needs ${v.info.needs}; ${v.info.deterministic ? 'deterministic' : 'not deterministic'}): ${v.info.what}`);
    }
    return 0;
  }

  if (cmd === 'takes') {
    if (!target || !values.adapter) throw new Error('sound takes <film.json> --adapter <id>');
    const file = here(target);
    const spec = await readFilm(file);
    const lang = values.lang ?? spec.languages[0]!;
    const config: Record<string, string | number> = {};
    for (const kv of values.set ?? []) {
      const at = kv.indexOf('=');
      if (at <= 0) throw new Error(`--set key=value, got "${kv}"`);
      config[kv.slice(0, at)] = kv.slice(at + 1);
    }
    if (values.voice !== undefined) config['voice'] = values.voice;
    if (values.speed !== undefined) config['speed'] = num(values.speed, 'speed')!;
    const voice = await voiceOf(values.adapter, config as AdapterConfig);
    const t = Date.now();
    const r = await voiceFilm(spec, {
      lang, voice, filmDir: dirname(file),
      ...(values.media !== undefined ? { mediaDir: values.media } : {}),
      ...(values.seed !== undefined ? { seed: num(values.seed, 'seed')! } : {}),
      ...(values.only !== undefined ? { only: values.only.split(',') } : {}),
      redo: values.redo === true, pick: values['no-pick'] !== true, fit: values.fit === true,
      progress: (line) => console.error(`  ${line}`),
    });
    const out = values.out ? here(values.out) : file;
    const problems = validate(r.spec);
    if (hasErrors(problems)) throw new Error(`the voiced film would not validate: ${problems.filter((p) => p.severity === 'error').map((p) => p.message).join('; ')}`);
    await writeOut(out, `${JSON.stringify(r.spec, null, 2)}\n`);
    for (const m of r.made) {
      const fit = m.fittedEndMs !== undefined ? `, window now ends at ${m.fittedEndMs} ms` : '';
      const over = m.overMs !== undefined ? `, ${m.overMs} ms longer than its window` : '';
      console.log(`${m.sentenceId} ${m.takeId}: ${m.src} ${m.durMs} ms ${m.bytes} B${fit}${over}`);
    }
    for (const s of r.skipped) console.log(`${s.sentenceId}: skipped, ${s.why}`);
    console.log(`${r.made.length} take(s) by ${voice.id} (${voice.info.voice}) in ${((Date.now() - t) / 1000).toFixed(1)} s; wrote ${out}`);
    return 0;
  }

  if (cmd === 'sfx') {
    if (!target || !values.out) throw new Error('sound sfx <kind> --out <file.wav>');
    if (!(SFX_KINDS as readonly string[]).includes(target)) throw new Error(`an effect is one of ${SFX_KINDS.join(', ')}, got "${target}"`);
    const pcm = makeSfx(target as SfxKind, {
      ...(values.dur !== undefined ? { durMs: num(values.dur, 'dur')! } : {}),
      ...(values.seed !== undefined ? { seed: num(values.seed, 'seed')! } : {}),
      ...(values.pitch !== undefined ? { pitchHz: num(values.pitch, 'pitch')! } : {}),
      ...(values.peak !== undefined ? { peak: num(values.peak, 'peak')! } : {}),
    });
    const wav = encodeWav(pcm);
    await writeOut(here(values.out), wav);
    console.log(`${values.out}: ${target}, ${durationMs(pcm)} ms, ${wav.length} B, sha256 ${sha256Of(wav)}`);
    return 0;
  }

  if (cmd === 'peaks') {
    if (!target) throw new Error('sound peaks <file>');
    const r = await filePeaks(here(target), {
      ...(values.cache !== undefined ? { cacheDir: here(values.cache) } : {}),
      ...(values['per-second'] !== undefined ? { perSecond: num(values['per-second'], 'per-second')! } : {}),
    });
    if (values.out) await writeOut(here(values.out), `${JSON.stringify(r.peaks)}\n`);
    console.log(`${target}: ${r.peaks.durMs} ms, ${r.peaks.min.length} slices, ${r.cached ? 'from the cache' : 'measured'} (${r.path})`);
    return 0;
  }

  if (cmd === 'layout') {
    if (!target || !values.out) throw new Error('sound layout <film.json> --out <file.svg>');
    const spec = await readFilm(here(target));
    const lang = values.lang ?? spec.languages[0]!;
    const svg = layoutSvg(audioTimeline(spec, lang), { ...(values.width !== undefined ? { width: num(values.width, 'width')! } : {}), title: `${spec.title}, sound in ${lang}` });
    await writeOut(here(values.out), svg);
    console.log(`${values.out}: ${svg.length} B`);
    return 0;
  }

  throw new Error(`unknown command "${cmd}"\n${USAGE}`);
}

main(process.argv.slice(2)).then(
  (code) => process.exit(code),
  (err: unknown) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  },
);
