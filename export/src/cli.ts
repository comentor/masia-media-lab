import { parseArgs } from 'node:util';
import { cadenceOfRate, CADENCE_RULE, frameAtMs, totalDurationMs } from '@masia-media-lab/player/engine';
import { openCapture } from './browser.ts';
import { cutLadder } from './cut.ts';
import { RUNGS } from './ladder.ts';
import { renderMix } from './mix.ts';
import { fromInvocation } from './paths.ts';
import { loadSpecFile, renderFilm, renderStill, requireWorld } from './render.ts';
import { renderScene, SCENE_LAYERS } from './scene.ts';

const USAGE = [
  'film render <spec.json> --out <file.mp4> [--fps N] [--from S] [--to S] [--scene ID [--layers film|engine]] [--scale K] [--lang L]',
  '            (with --scene, --from/--to are seconds inside the scene)',
  '            [--captions off|sentence|karaoke] [--capture raw|png] [--crf N] [--no-masia] [--no-audio]',
  '            [--loudness=LUFS] [--channel chrome] [--root DIR]',
  'film mix <spec.json> --out <file.wav> [--lang L] [--from S] [--to S] [--loudness=LUFS] [--plan]',
  'film cut <master.mp4> [--out DIR] [--rungs ' + RUNGS.map((r) => r.name).join(',') + ']',
  'film still <spec.json> --at S --out <file.png> [--scale K] [--lang L] [--captions off|sentence|karaoke]',
  'film hash <spec.json> --at S [--at S ...] [--scale K]',
  'film cadence --clip-fps N --film-fps N [--rate X] [--seconds S]',
].join('\n');

const num = (v: string | undefined, name: string): number | undefined => {
  if (v === undefined) return undefined;
  const n = Number(v);
  if (!Number.isFinite(n)) throw new Error(`--${name} wants a number, got "${v}"`);
  return n;
};

const oneOf = <T extends string>(v: string | undefined, name: string, allowed: readonly T[]): T | undefined => {
  if (v === undefined) return undefined;
  if (!allowed.includes(v as T)) throw new Error(`--${name} is one of ${allowed.join(', ')}, got "${v}"`);
  return v as T;
};

async function main(argv: string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      out: { type: 'string' },
      fps: { type: 'string' },
      from: { type: 'string' },
      to: { type: 'string' },
      scene: { type: 'string' },
      layers: { type: 'string' },
      scale: { type: 'string' },
      lang: { type: 'string' },
      captions: { type: 'string' },
      capture: { type: 'string' },
      crf: { type: 'string' },
      channel: { type: 'string' },
      root: { type: 'string' },
      rungs: { type: 'string' },
      at: { type: 'string', multiple: true },
      'no-masia': { type: 'boolean' },
      'no-audio': { type: 'boolean' },
      'clip-fps': { type: 'string' },
      'film-fps': { type: 'string' },
      rate: { type: 'string' },
      seconds: { type: 'string' },
      loudness: { type: 'string' },
      plan: { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  const [cmd, target] = positionals;
  if (values.help || !cmd) {
    console.log(USAGE);
    return cmd ? 0 : 2;
  }

  if (cmd === 'render') {
    if (!target || !values.out) throw new Error('film render <spec.json> --out <file.mp4>');
    const specFile = fromInvocation(target);
    const layers = oneOf(values.layers, 'layers', SCENE_LAYERS);
    if (values.scene === undefined && layers !== undefined) throw new Error('--layers needs --scene: it says which layers of that scene to render');
    const common = {
      specFile,
      out: fromInvocation(values.out),
      fps: num(values.fps, 'fps'),
      scale: num(values.scale, 'scale'),
      lang: values.lang,
      captions: oneOf(values.captions, 'captions', ['off', 'sentence', 'karaoke'] as const),
      format: oneOf(values.capture, 'capture', ['raw', 'png'] as const),
      crf: num(values.crf, 'crf'),
      channel: values.channel,
      root: values.root ? fromInvocation(values.root) : undefined,
      masia: values['no-masia'] ? false : undefined,
      audio: values['no-audio'] ? false : undefined,
      loudness: num(values.loudness, 'loudness'),
      onProgress: (p: { done: number; total: number; rate: number; etaS: number }) => process.stderr.write(`\r${p.done}/${p.total} frames, ${p.rate.toFixed(1)} fps, ${Math.round(p.etaS)} s left   `),
    };
    const r = values.scene !== undefined
      ? await renderScene({ ...common, scene: values.scene, fromS: num(values.from, 'from'), toS: num(values.to, 'to'), ...(layers !== undefined ? { layers } : {}) })
      : await renderFilm({ ...common, fromS: num(values.from, 'from'), toS: num(values.to, 'to') });
    process.stderr.write('\n');
    for (const w of r.warnings) console.error('warning: ' + w);
    console.log(`${r.out}: ${r.probe.width}x${r.probe.height} ${r.probe.fps} fps, ${r.frames} frames, ${r.durationS.toFixed(2)} s, ${(r.probe.bytes / 1e6).toFixed(2)} MB, ${r.probe.kbps} kbit/s, rendered in ${r.elapsedS.toFixed(1)} s (${(r.frames / r.elapsedS).toFixed(1)} frames/s)`);
    console.log(`${r.cuesFile}: cue sidecar`);
    return 0;
  }

  if (cmd === 'mix') {
    if (!target || !values.out) throw new Error('film mix <spec.json> --out <file.wav>');
    const fromS = num(values.from, 'from');
    const toS = num(values.to, 'to');
    const r = await renderMix({
      specFile: fromInvocation(target),
      out: fromInvocation(values.out),
      ...(values.lang !== undefined ? { lang: values.lang } : {}),
      ...(fromS !== undefined ? { fromMs: Math.round(fromS * 1000) } : {}),
      ...(toS !== undefined ? { toMs: Math.round(toS * 1000) } : {}),
      ...(values.loudness !== undefined ? { loudness: num(values.loudness, 'loudness')! } : {}),
    });
    for (const w of r.warnings) console.error('warning: ' + w);
    if (values.plan) console.log(JSON.stringify(r.plan, null, 2));
    const l = r.loudness;
    const level = l ? `, ${l.before.integrated.toFixed(1)} LUFS ${l.gainDb >= 0 ? '+' : ''}${l.gainDb} dB${l.limited ? ' (limited)' : ''} = ${l.after.integrated.toFixed(1)} LUFS (true peak ${l.after.truePeak.toFixed(1)} dBTP)` : '';
    console.log(`${r.out}: ${r.plan.clips.length} clip(s) in ${r.plan.lang}, ${((r.plan.toMs - r.plan.fromMs) / 1000).toFixed(3)} s${level}`);
    return 0;
  }

  if (cmd === 'cut') {
    if (!target) throw new Error('film cut <master.mp4>');
    const r = await cutLadder({
      master: fromInvocation(target),
      outDir: values.out ? fromInvocation(values.out) : undefined,
      only: values.rungs?.split(',').map((s) => s.trim()).filter(Boolean),
      onRung: (m) => console.error(m),
    });
    console.log(`master: ${r.master.width}x${r.master.height} ${r.master.fps} fps, ${r.master.frames} frames`);
    for (const c of r.rungs) {
      if (c.skip || !c.probe) console.log(`${c.rung.name}: skipped (${c.skip})`);
      else console.log(`${c.rung.name}: ${c.file} ${c.probe.width}x${c.probe.height} ${c.probe.fps} fps, ${c.probe.frames} frames, ${(c.probe.bytes / 1e6).toFixed(2)} MB, ${c.probe.kbps} kbit/s (target ${c.rung.kbps})`);
    }
    if (r.cuesFile) console.log(`${r.cuesFile}: cue sidecar`);
    return 0;
  }

  if (cmd === 'still') {
    if (!target || !values.out || !values.at?.[0]) throw new Error('film still <spec.json> --at S --out <file.png>');
    const r = await renderStill({
      specFile: fromInvocation(target),
      out: fromInvocation(values.out),
      atS: num(values.at[0], 'at')!,
      fps: num(values.fps, 'fps'),
      scale: num(values.scale, 'scale'),
      lang: values.lang,
      captions: oneOf(values.captions, 'captions', ['off', 'sentence', 'karaoke'] as const),
      root: values.root ? fromInvocation(values.root) : undefined,
      channel: values.channel,
      masia: values['no-masia'] ? false : undefined,
    });
    console.log(r.out + ': ' + r.width + 'x' + r.height + ' PNG, frame at ' + r.tMs + ' ms, ' + Math.round(r.bytes / 1024) + ' KiB');
    return 0;
  }

  if (cmd === 'hash') {
    if (!target) throw new Error('film hash <spec.json> --at S');
    const specFile = fromInvocation(target);
    const { spec } = loadSpecFile(specFile);
    const times = (values.at?.length ? values.at : ['0']).map((s) => num(s, 'at')!);
    const session = await openCapture({ specFile, scale: num(values.scale, 'scale'), lang: values.lang, root: values.root ? fromInvocation(values.root) : undefined, channel: values.channel });
    try {
      requireWorld(session.info);
      for (const s of times) {
        const ms = frameAtMs(Math.round(s * spec.fps), spec.fps);
        console.log(`${s} s (${ms} ms)  ${await session.hash(ms)}`);
      }
      console.log(`film length ${totalDurationMs(spec)} ms at ${spec.fps} fps`);
    } finally {
      await session.close();
    }
    return 0;
  }

  if (cmd === 'cadence') {
    const clipFps = num(values['clip-fps'], 'clip-fps');
    const filmFps = num(values['film-fps'], 'film-fps');
    if (!clipFps || !filmFps) throw new Error('film cadence --clip-fps N --film-fps N [--rate X]');
    const v = cadenceOfRate({ clipFps, filmFps, rate: num(values.rate, 'rate') ?? 1, seconds: num(values.seconds, 'seconds') });
    console.log(JSON.stringify({ clipFps, filmFps, rate: num(values.rate, 'rate') ?? 1, ...v }, null, 2));
    console.log('rule: ' + CADENCE_RULE);
    return v.irregular ? 1 : 0;
  }

  console.error(`unknown command "${cmd}"`);
  console.error(USAGE);
  return 2;
}

main(process.argv.slice(2)).then(
  (code) => process.exit(code),
  (e: unknown) => {
    console.error(e instanceof Error ? e.message : String(e));
    process.exit(1);
  },
);
