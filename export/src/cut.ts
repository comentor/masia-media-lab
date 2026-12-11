import { copyFileSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { runOrThrow } from './ffmpeg.ts';
import { selectRungs, twoPassArgs, type Rung } from './ladder.ts';
import { probe, type Probe } from './probe.ts';

export interface CutOptions {
  master: string;
  /** Folder for the rungs (default: beside the master). */
  outDir?: string;
  /** Rung names to cut; all that fit by default. */
  only?: string[];
  onRung?: (msg: string) => void;
}

export interface CutRung {
  rung: Rung;
  file: string | null;
  skip: string | null;
  probe: Probe | null;
}

export interface CutResult {
  master: Probe;
  rungs: CutRung[];
  cuesFile: string | null;
}

/**
 * Cut the ladder from a master: for each rung the master can feed, x264 two-pass at the rung's bitrate, then read the file
 * back and check it is the size and rate it should be. The cue sidecar beside the master is copied next to the rungs
 * (film time is the same in every rung, so one sidecar serves them all).
 */
export async function cutLadder(opts: CutOptions): Promise<CutResult> {
  const master = resolve(opts.master);
  if (!existsSync(master)) throw new Error('no such master: ' + master);
  const outDir = resolve(opts.outDir ?? dirname(master));
  mkdirSync(outDir, { recursive: true });
  const base = basename(master).replace(/\.[^.]+$/, '');
  const m = await probe(master);
  const facts = { width: m.width, height: m.height, fps: m.fps, hasAudio: m.hasAudio };
  const rungs: CutRung[] = [];
  for (const sel of selectRungs(facts, opts.only)) {
    if (sel.skip) {
      opts.onRung?.(`${sel.rung.name}: skipped, ${sel.skip}`);
      rungs.push({ rung: sel.rung, file: null, skip: sel.skip, probe: null });
      continue;
    }
    const file = join(outDir, `${base}-${sel.rung.name}.mp4`);
    const passLog = join(outDir, `.${base}-${sel.rung.name}.pass`);
    const { pass1, pass2 } = twoPassArgs({ input: master, output: file, master: facts, rung: sel.rung, passLog });
    opts.onRung?.(`${sel.rung.name}: pass 1`);
    await runOrThrow('ffmpeg', pass1);
    opts.onRung?.(`${sel.rung.name}: pass 2`);
    await runOrThrow('ffmpeg', pass2);
    for (const suffix of ['-0.log', '-0.log.mbtree', '.log', '.log.mbtree']) rmSync(passLog + suffix, { force: true });
    const p = await probe(file);
    const expectFrames = Math.round(m.frames * (sel.rung.fps / m.fps));
    if (p.width !== sel.rung.width || p.height !== sel.rung.height) throw new Error(`${file} is ${p.width}x${p.height}, expected ${sel.rung.width}x${sel.rung.height}`);
    if (Math.abs(p.fps - sel.rung.fps) > 0.01) throw new Error(`${file} runs at ${p.fps} fps, expected ${sel.rung.fps}`);
    if (Math.abs(p.frames - expectFrames) > 1) throw new Error(`${file} holds ${p.frames} frames, expected ${expectFrames}`);
    rungs.push({ rung: sel.rung, file, skip: null, probe: p });
  }
  const cues = master.replace(/\.[^./]+$/, '') + '.cues.json';
  const target = join(outDir, `${base}.cues.json`);
  let cuesFile: string | null = null;
  if (existsSync(cues)) {
    if (resolve(cues) !== resolve(target)) copyFileSync(cues, target);
    cuesFile = target;
  }
  return { master: m, rungs, cuesFile };
}
