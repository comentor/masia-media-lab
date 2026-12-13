/**
 * The neural chapter end to end on a real control pack: the city is rendered in a headless Chromium at 1280x704 (the size the shape
 * gate's threshold was measured at), the depth control video and the reference frame are made from it, a dry run sends the job
 * through gen's ComfyUI dialect to a fake worker in this process, and the gate is held to controls made from the pack's own frames.
 * No GPU, no ComfyUI, no model: a fake worker answers with the beauty frames, so a pass here is the wiring and the gate's
 * discrimination, not a model's output. Skips when there is no Chromium or no ffmpeg unless MML_REQUIRE_RENDER is set (CI sets it).
 *
 * Five frames of the flight (0, 45, 90, 134, 179) keep it to a minute or two; the frames of the whole-city end of the flight (134,
 * 179) hold a pack's own geometry no better than a wrong one (see the README), so the controls that must fail are judged on the frames
 * from the middle of the flight, where the shape gate has something to say, and the clip's verdict is its worst frame.
 *
 * NEURAL_READINGS=<file> writes every control's correlations, frame by frame, to that file: the figures the README quotes are those of a run of this file.
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { cp, mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEFAULTS, gateShape, packTruth, readPack, scoreClip, type Pack, type ScoredClip } from '@masia-media-lab/gates';
import { decodePng, encodePng } from '@masia-media-lab/gen';
import { main } from '../src/cli.ts';
import { FFMPEG } from '../src/control.ts';
import { controlFramesOf, prepare, type Prepared } from '../src/prepare.ts';
import { BODY_MIN_PX, mirroredBeauty, runNeural, type NeuralOptions, type NeuralReport } from '../src/run.ts';
import { LIGHTNING_FILES, MODEL_FILES, MODEL_FILES_14B, NEGATIVE_PROMPT, PROMPT, SAMPLING } from '../src/workflow.ts';
import { beautyOf, edgeRender, filmFrames, pad, writeClip } from '../src/clips.ts';
import { controlClips } from '../src/controls.ts';
import { pipelineReady, whyNoPipeline } from './env.ts';

const ready = pipelineReady(await whyNoPipeline());
const TH = DEFAULTS.shapeCorrMin;
const W = 1280;
const H = 704;
const FRAMES = 5;
const MID = [1, 2]; // clip positions of flight frames 45 and 90: the middle of the flight

const sha = (b: Uint8Array | Buffer): string => createHash('sha256').update(b).digest('hex');
const rel = async (...p: string[]): Promise<Buffer> => readFile(join(...p));

const options = (out: string, seed = 1): NeuralOptions => ({
  out, dry: true, seed, frames: FRAMES, width: W, height: H, fps: 16, steps: SAMPLING.steps, cfg: SAMPLING.cfg, shift: SAMPLING.shift,
  sampler: SAMPLING.sampler, scheduler: SAMPLING.scheduler, prompt: PROMPT, negative: NEGATIVE_PROMPT, models: { ...MODEL_FILES }, reuse: false, timeoutMin: 5,
});

/** Decodes a film to raw grey frames with ffmpeg: what the video says, independent of the code that wrote it. */
function decodeGrey(file: string): Buffer {
  const r = spawnSync(FFMPEG, ['-hide_banner', '-v', 'error', '-i', file, '-f', 'rawvideo', '-pix_fmt', 'gray', '-'], { maxBuffer: 1 << 29 });
  if (r.status !== 0) throw new Error(`ffmpeg could not decode ${file}: ${String(r.stderr)}`);
  return r.stdout;
}

describe.skipIf(!ready)('a real pack, the dry run, and the shape gate on controls', () => {
  let work = '';
  let run: NeuralReport; // the dry run: seed 1, wiring against the fake worker
  let again: Prepared; // the same request prepared a second time, elsewhere
  let other: Prepared; // seed 2
  let mirroredRun: NeuralReport; // a dry run whose fake worker answered with mirrored frames
  let first: Prepared;
  let pack: Pack;
  const clips = new Map<string, ScoredClip>();

  const score = async (name: string, frames: Parameters<typeof writeClip>[1]): Promise<ScoredClip> => {
    const dir = await writeClip(join(work, 'controls', name), frames);
    const clip = await scoreClip({ kind: 'dir', path: dir }, pack);
    clips.set(name, clip);
    return clip;
  };
  const correlations = (name: string): number[] => clips.get(name)!.frames.map((f) => f.correlation);

  beforeAll(async () => {
    work = await mkdtemp(join(tmpdir(), 'mml-neural-'));
    run = await runNeural(options(join(work, 'dry')));
    first = await prepare({ seed: 1, out: join(work, 'dry', 'prepared'), frames: FRAMES, width: W, height: H, fps: 16, reuse: true });
    again = await prepare({ seed: 1, out: join(work, 'again'), frames: FRAMES, width: W, height: H, fps: 16 });
    other = await prepare({ seed: 2, out: join(work, 'other'), frames: FRAMES, width: W, height: H, fps: 16 });
    // the same pack, a fake worker that mirrors it: no second render, the prepared folder is copied
    await cp(join(work, 'dry', 'prepared'), join(work, 'mirrored', 'prepared'), { recursive: true });
    mirroredRun = await runNeural({ ...options(join(work, 'mirrored')), reuse: true, dryFrames: mirroredBeauty });

    pack = await readPack(first.packDir);
    const own = await beautyOf(first.packDir, first.indexes);
    const foreign = await beautyOf(other.packDir, other.indexes);
    const truths = await Promise.all(first.indexes.map((i) => packTruth(pack, i)));
    const passThrough = { controlVideo: filmFrames(first.controlFile, W, H), geometry: truths.map((t) => edgeRender(t.edges, W, H)) };
    for (const clip of controlClips(own, foreign, passThrough)) await score(clip.name, clip.frames);
    const readings = process.env['NEURAL_READINGS'];
    if (readings) {
      const lines = [`flight frames ${first.indexes.join(' ')}`, ...[...clips.keys()].map((name) => `${name.padEnd(11)} ${correlations(name).map((c) => c.toFixed(3)).join(' ')}`)];
      writeFileSync(readings, `${lines.join('\n')}\n`);
    }
  }, 900_000);

  afterAll(async () => {
    if (work) await rm(work, { recursive: true, force: true });
  });

  describe('what prepare writes', () => {
    it('is a clip of the five chosen frames at the size asked for, with the pack kept beside the two files', async () => {
      expect(run.request.flightFrames).toEqual([0, 45, 90, 134, 179]);
      expect(first.indexes).toEqual([0, 45, 90, 134, 179]);
      expect(pack.width).toBe(W);
      expect(pack.height).toBe(H);
      expect(pack.written).toEqual([0, 45, 90, 134, 179]);
      for (const kind of ['beauty', 'depth', 'normals', 'ids']) expect((await readdir(join(first.packDir, kind))).length).toBe(FRAMES);
      for (const file of ['camera.json', 'manifest.json']) expect((await stat(join(first.packDir, file))).size).toBeGreaterThan(0);
      expect((await stat(first.controlFile)).size).toBeGreaterThan(1000);
    });

    it('uses the pack\'s first beauty frame, byte for byte, as the reference image', async () => {
      expect(sha(await rel(first.refFile!))).toBe(sha(await rel(first.packDir, 'beauty', pad(0))));
      expect(first.refSha256).toBe(sha(await rel(first.refFile!)));
    });

    it('writes PNGs that are the same bytes for the same seed, and a different pack for another seed', async () => {
      expect(again.packHash).toBe(first.packHash);
      expect(first.packHash).not.toBe('');
      expect(again.refSha256).toBe(first.refSha256);
      for (const kind of ['beauty', 'depth', 'normals', 'ids']) {
        for (const i of first.indexes) expect(sha(await rel(again.packDir, kind, pad(i)))).toBe(sha(await rel(first.packDir, kind, pad(i))));
      }
      expect(other.packHash).not.toBe(first.packHash);
      expect(other.refSha256).not.toBe(first.refSha256);
    });

    it('writes the control video as the same bytes twice on this ffmpeg (a claim for one build, not for every x264)', async () => {
      expect(again.controlSha256).toBe(first.controlSha256);
      expect(sha(await rel(again.controlFile))).toBe(sha(await rel(first.controlFile)));
      expect(other.controlSha256).not.toBe(first.controlSha256);
    });

    it('writes a control video whose frames are the depth control frames: five of them, near bright, close to what was encoded', async () => {
      const decoded = decodeGrey(first.controlFile);
      expect(decoded.length).toBe(FRAMES * W * H);
      const wanted = await controlFramesOf(first, [0, 1, 2, 3, 4]);
      for (let k = 0; k < FRAMES; k += 1) {
        const got = decoded.subarray(k * W * H, (k + 1) * W * H);
        let err = 0;
        let sky = 0;
        let skyBlack = 0;
        for (let p = 0; p < W * H; p += 1) {
          err += Math.abs(got[p]! - wanted[k]![p]!);
          if (wanted[k]![p] === 0) {
            sky += 1;
            if (got[p]! <= 24) skyBlack += 1;
          }
        }
        expect(err / (W * H)).toBeLessThan(3); // mean absolute error, 8-bit levels, after H.264 at crf 10 and the video range
        if (sky > 0) expect(skyBlack / sky).toBeGreaterThan(0.97); // the sky stays black
      }
    });
  });

  describe('the dry run through the ComfyUI dialect', () => {
    it('uploads the reference frame as a PNG and the control video as an mp4, and queues one filled graph', async () => {
      const wiring = run.dryWiring!;
      expect(wiring.prompts).toBe(1);
      expect(wiring.uploads).toHaveLength(2);
      const names = wiring.uploads.map((u) => u.name).sort();
      expect(names.find((n) => n.endsWith('.png'))).toMatch(/^[0-9a-f]{16}\.png$/);
      expect(names.find((n) => n.endsWith('.mp4'))).toMatch(/^[0-9a-f]{16}\.mp4$/);
      expect(wiring.inputs['image']).toMatch(/^[0-9a-f]{16}\.png$/);
      expect(wiring.inputs['video']).toMatch(/^[0-9a-f]{16}\.mp4$/);
      expect(wiring.uploads.find((u) => u.name.endsWith('.mp4'))!.bytes).toBe((await stat(first.controlFile)).size);
      expect(wiring.inputs).toMatchObject({
        unet: MODEL_FILES.unet, clip: MODEL_FILES.clip, vae: MODEL_FILES.vae, length: FRAMES, seed: 1, steps: 20, cfg: 3.5, shift: 8, sampler: 'euler', scheduler: 'simple', prefix: 'neural/seed1',
      });
      expect(Object.values(wiring.nodes).sort()).toEqual([
        'CLIPLoader', 'CLIPTextEncode', 'CLIPTextEncode', 'GetVideoComponents', 'KSampler', 'LoadImage', 'LoadVideo', 'ModelSamplingSD3', 'SaveImage', 'UNETLoader', 'VAEDecode', 'VAELoader', 'Wan22FunControlToVideo',
      ]);
    });

    it('fetches the frames back in clip order: frame k of the output is the pack\'s beauty frame of flight frame indexes[k]', async () => {
      const files = (await readdir(join(work, 'dry', 'frames'))).sort();
      expect(files).toEqual(first.indexes.map((_, k) => pad(k)));
      for (let k = 0; k < FRAMES; k += 1) {
        expect(sha(await rel(work, 'dry', 'frames', pad(k)))).toBe(sha(await rel(first.packDir, 'beauty', pad(first.indexes[k]!))));
      }
    });

    it('writes the film, the contact image and a report with the run\'s numbers', async () => {
      const film = decodeGrey(join(work, 'dry', 'output.mp4'));
      expect(film.length).toBe(FRAMES * W * H);
      const contact = decodePng(new Uint8Array(await rel(work, 'dry', 'contact.png')));
      expect(contact.width).toBe(3 * 480 + 4 * 4); // beauty | depth control | output, four gaps
      expect(contact.height).toBe(4 * 264 + 5 * 4); // four moments

      const onDisk = JSON.parse(await readFile(join(work, 'dry', 'report.json'), 'utf8')) as NeuralReport;
      expect(onDisk).toEqual(JSON.parse(JSON.stringify(run)));
      expect(run.kind).toBe('neural-run');
      expect(run.dry).toBe(true);
      expect(run.note).toMatch(/DRY RUN/);
      expect(run.seed).toBe(1);
      expect(run.request).toMatchObject({ frames: FRAMES, width: W, height: H, fps: 16, steps: 20, cfg: 3.5, shift: 8, sampler: 'euler', scheduler: 'simple', models: MODEL_FILES });
      expect(run.request.prompt).toMatch(/spheres/);
      expect(run.generation).toMatchObject({ status: 'ran', outputs: FRAMES, costUsd: 0 });
      expect(run.controlPack).toEqual({ hash: first.packHash, controlSha256: first.controlSha256, refSha256: first.refSha256 });
      for (const t of Object.values(run.wallTimeS)) expect(t).toBeGreaterThan(0);
      expect(run.gate.correlations).toHaveLength(FRAMES);
      expect(run.gate.minCorrelation).toBe(TH);
      expect(JSON.stringify(run)).not.toMatch(/127\.0\.0\.1|localhost/); // the worker's address is not in the report
    });

    it('passes the gate, and reads exactly what the pack\'s own frames read: the output is the pack\'s own beauty', () => {
      expect(run.gate.status).toBe('PASS');
      expect(run.pass).toBe(true);
      expect(run.gate.failedFrames).toBe(0);
      // the clip's worst and median are the summary of the per-frame list the report keeps, and the pack's own reading is made the same way
      expect(run.gate.worstCorrelation).toBe(Math.min(...run.gate.correlations));
      expect(Math.abs(run.gate.worstCorrelation! - run.packOwn.worstCorrelation)).toBeLessThan(0.001);
      expect(Math.abs(run.gate.medianCorrelation! - run.packOwn.medianCorrelation)).toBeLessThan(0.001);
    });

    it('records the pack\'s own reading of every frame, not only its worst and median', () => {
      expect(run.packOwn.correlations).toHaveLength(run.gate.correlations.length);
      run.packOwn.correlations.forEach((c, k) => expect(Math.abs(c - run.gate.correlations[k]!)).toBeLessThan(0.001)); // the output is the pack's own beauty
      expect(Math.min(...run.packOwn.correlations)).toBe(run.packOwn.worstCorrelation);
    });

    it('scores the film the same as the frames it was made from, within what H.264 at crf 12 changes', async () => {
      const film = await scoreClip({ kind: 'film', path: join(work, 'dry', 'output.mp4') }, pack);
      expect(film.mismatch).toBeNull();
      const frames = clips.get('own')!.frames;
      for (let k = 0; k < FRAMES; k += 1) expect(Math.abs(film.frames[k]!.correlation - frames[k]!.correlation)).toBeLessThan(0.1);
      expect(gateShape(film).status).toBe('PASS');
    });

    it('asks the worker nothing the second time: the same request is a cache hit, and the report still holds the verdict', async () => {
      const second = await runNeural({ ...options(join(work, 'dry')), reuse: true });
      expect(second.generation.status).toBe('resumed');
      expect(second.generation.costUsd).toBe(0);
      expect(second.dryWiring!.prompts).toBe(0);
      expect(second.dryWiring!.uploads).toHaveLength(0);
      expect(second.pass).toBe(true);
      expect(second.gate.correlations).toEqual(run.gate.correlations);
      const log = JSON.parse(await readFile(join(work, 'dry', 'gen', 'generation-log.json'), 'utf8')) as { entries?: unknown[] };
      expect(JSON.stringify(log)).toContain('restyle-seed1');
    });

    it('fails the gate when the worker answers with the pack mirrored, and says so in the report', () => {
      expect(mirroredRun.pass).toBe(false);
      expect(mirroredRun.gate.status).toBe('FAIL');
      expect(mirroredRun.gate.worstCorrelation!).toBeLessThan(TH);
      expect(mirroredRun.gate.failedFrames!).toBeGreaterThan(0);
      expect(mirroredRun.packOwn).toEqual(run.packOwn);
    });
  });

  describe('the command: exit codes follow the gate', () => {
    const call = async (argv: string[]): Promise<{ code: number; out: string; err: string }> => {
      const out: string[] = [];
      const err: string[] = [];
      const code = await main(argv, (l) => out.push(l), (l) => err.push(l));
      return { code, out: out.join('\n'), err: err.join('\n') };
    };

    it('exits 0 and prints PASS for the dry run, and 1 and FAIL when the bar alone is set above what any frame can reach', async () => {
      const dir = join(work, 'dry');
      const pass = await call(['--', '--dry', '--out', dir, '--frames', String(FRAMES), '--reuse']);
      expect(pass.code).toBe(0);
      expect(pass.out).toMatch(/^PASS /);
      expect(pass.out).toContain('dry run: a pass here is the wiring, not a model');
      const fail = await call(['--dry', '--out', dir, '--frames', String(FRAMES), '--reuse', '--min-correlation=0.99', '--own-margin', 'none']);
      expect(fail.code).toBe(1);
      expect(fail.out).toMatch(/^FAIL /);
      // with the rule a frame is held to the lower of the bar and its own reading less the margin: the pack's own frames are never under that
      const ruled = await call(['--dry', '--out', dir, '--frames', String(FRAMES), '--reuse', '--min-correlation=0.99']);
      expect(ruled.code).toBe(0);
    });
  });

  describe('the bar against the pack\'s own reading', () => {
    let plain: NeuralReport; // the dry run on the bar alone
    let wide: NeuralReport; // the pack mirrored, every frame held to its own reading less 0.5
    const call = async (argv: string[]): Promise<{ code: number; out: string; err: string }> => {
      const out: string[] = [];
      const err: string[] = [];
      const code = await main(argv, (l) => out.push(l), (l) => err.push(l));
      return { code, out: out.join('\n'), err: err.join('\n') };
    };

    beforeAll(async () => {
      await cp(join(work, 'dry', 'prepared'), join(work, 'plain', 'prepared'), { recursive: true });
      plain = await runNeural({ ...options(join(work, 'plain')), reuse: true, ownMargin: null });
      await cp(join(work, 'dry', 'prepared'), join(work, 'wide', 'prepared'), { recursive: true });
      wide = await runNeural({ ...options(join(work, 'wide')), reuse: true, dryFrames: mirroredBeauty, ownMargin: 0.5 });
    }, 300_000);

    it('judges a frame at the lower of the bar and the pack\'s own reading of it less 0.1, and records the margin, every bar and both counts', () => {
      expect(run.gate.ownMargin).toBe(DEFAULTS.shapeOwnMargin);
      expect(DEFAULTS.shapeOwnMargin).toBe(0.1);
      expect(run.gate.bars).toHaveLength(FRAMES);
      run.gate.bars!.forEach((bar, k) => expect(Math.abs(bar - Math.min(TH, run.packOwn.correlations[k]! - 0.1))).toBeLessThan(0.002));
      expect(run.gate.failedFrames).toBe(0);
      expect(run.gate.failedFramesRelative).toBe(0);
      expect(run.gate.measured).toContain('below the lower of that and the pack\'s own reading less 0.1');
    });

    it('with the margin none judges every frame at the bar, as before the rule, and says so in the report', () => {
      expect(plain.gate.ownMargin).toBeNull();
      expect(plain.gate.bars).toBeNull();
      expect(plain.gate.failedFramesRelative).toBeNull();
      expect(plain.gate.measured).not.toContain('own reading');
      expect(plain.gate.correlations).toEqual(run.gate.correlations);
      expect(plain.packOwn).toEqual(run.packOwn); // the pack's own frames are read either way
      expect(plain.pass).toBe(true);
    });

    it('lets the verdict follow the count under each frame\'s own bar, which is never more than the count under the bar', () => {
      expect(wide.gate.ownMargin).toBe(0.5);
      expect(wide.gate.failedFrames!).toBeGreaterThan(0);
      expect(wide.gate.failedFramesRelative!).toBeLessThanOrEqual(wide.gate.failedFrames!);
      expect(wide.pass).toBe(wide.gate.failedFramesRelative === 0);
      expect(wide.gate.status).toBe(wide.pass ? 'PASS' : 'FAIL');
      wide.gate.bars!.forEach((bar, k) => expect(bar).toBeLessThanOrEqual(Math.min(TH, wide.packOwn.correlations[k]! - 0.5 + 0.002)));
      expect(mirroredRun.gate.ownMargin).toBe(0.1); // the same frames at the default margin: a wider margin lowers every bar, so it fails no more of them
      expect(wide.gate.failedFramesRelative!).toBeLessThanOrEqual(mirroredRun.gate.failedFramesRelative!);
    });

    it('reads the margin from the command line, prints the rule when it is on, and refuses a margin that is not a number from 0 to 1 or none', async () => {
      const dir = join(work, 'dry');
      const base = ['--dry', '--out', dir, '--frames', String(FRAMES), '--reuse'];
      const on = await call([...base, '--own-margin', '0.25']);
      expect(on.code).toBe(0);
      expect(on.out).toContain('the bar is the lower of 0.65 and the pack\'s own reading of the frame less 0.25');
      const off = await call([...base, '--own-margin', 'none']);
      expect(off.code).toBe(0);
      expect(off.out).not.toContain('the bar is the lower of');
      const nan = await call([...base, '--own-margin', 'wide']);
      expect(nan.code).toBe(2);
      expect(nan.err).toContain('--own-margin wants a number');
      const big = await call([...base, '--own-margin', '2']);
      expect(big.code).toBe(2);
      expect(big.err).toContain('--own-margin is a number from 0 to 1');
    });
  });

  describe('frames already on disk: the worker is not called', () => {
    let disk: NeuralReport;
    const call = async (argv: string[]): Promise<{ code: number; out: string; err: string }> => {
      const out: string[] = [];
      const err: string[] = [];
      const code = await main(argv, (l) => out.push(l), (l) => err.push(l));
      return { code, out: out.join('\n'), err: err.join('\n') };
    };

    beforeAll(async () => {
      // the frames the dry run wrote, handed to a second run whose pack is the first one's, kept
      await cp(join(work, 'dry', 'prepared'), join(work, 'disk', 'prepared'), { recursive: true });
      disk = await runNeural({ ...options(join(work, 'disk')), dry: false, framesDir: join(work, 'dry', 'frames'), reuse: true });
      await cp(join(work, 'dry', 'prepared'), join(work, 'disk-mirrored', 'prepared'), { recursive: true });
    }, 300_000);

    it('scores them as the run that made them did, and the report says the worker was not called and does not say where the frames were', async () => {
      expect(disk.source).toBe('disk');
      expect(disk.dry).toBe(false);
      expect(disk.note).toMatch(/FRAMES SUPPLIED FROM DISK/);
      expect(disk.note).toMatch(/worker was not called/);
      expect(disk.generation).toEqual({ status: 'skipped', outputs: FRAMES, costUsd: 0 });
      expect(disk.gate.correlations).toEqual(run.gate.correlations);
      expect(disk.packOwn).toEqual(run.packOwn);
      expect(disk.pass).toBe(true);
      expect(disk.dryWiring).toBeUndefined();
      expect(disk.files['generationLog']).toBeUndefined();
      expect(await readdir(join(work, 'disk'))).not.toContain('gen'); // no runner, no cache, no log: nothing was submitted
      const hashes = (await Promise.all(first.indexes.map((_, k) => rel(work, 'dry', 'frames', pad(k))))).map((b) => sha(b));
      expect(disk.suppliedFrames).toEqual({ count: FRAMES, sha256: sha(Buffer.from(hashes.join('\n'))) });
      const text = await readFile(join(work, 'disk', 'report.json'), 'utf8');
      expect(text).not.toContain('mml-neural-'); // the temporary directory the frames were in
      expect(JSON.parse(text)).toEqual(JSON.parse(JSON.stringify(disk)));
      for (const file of ['output.mp4', 'contact.png']) expect((await stat(join(work, 'disk', file))).size).toBeGreaterThan(1000);
      expect((await readdir(join(work, 'disk', 'frames'))).length).toBe(FRAMES);
    });

    it('exits 1 for frames that lost the shapes, and 0 for frames that kept them, from the command line', async () => {
      const bad = await call(['--frames-dir', join(work, 'mirrored', 'frames'), '--out', join(work, 'disk-mirrored'), '--frames', String(FRAMES), '--reuse']);
      expect(bad.code).toBe(1);
      expect(bad.out).toMatch(/^FAIL /);
      expect(bad.out).toContain('frames supplied from disk, worker not called');
      const report = JSON.parse(await readFile(join(work, 'disk-mirrored', 'report.json'), 'utf8')) as NeuralReport;
      expect(report.source).toBe('disk');
      expect(report.pass).toBe(false);
      expect(report.gate.failedFrames!).toBeGreaterThan(0);
      expect(report.contactFlightFrames).toContain(report.gate.worstFrame); // the contact image shows the frame the gate scored worst
      const good = await call(['--frames-dir', join(work, 'dry', 'frames'), '--out', join(work, 'disk'), '--frames', String(FRAMES), '--reuse']);
      expect(good.code).toBe(0);
      expect(good.out).toMatch(/^PASS /);
    });
  });

  describe('the reference frame (--ref-frame): which of the pack\'s beauty frames the model is shown', () => {
    let mid: NeuralReport;
    let viaCommand: NeuralReport;

    /** A copy of the dry run's prepared folder: the pack is kept, only the files made from it are made again. */
    const copyPrepared = async (name: string): Promise<string> => {
      await cp(join(work, 'dry', 'prepared'), join(work, name, 'prepared'), { recursive: true });
      return join(work, name);
    };

    beforeAll(async () => {
      const dir = await copyPrepared('refmid');
      await mkdir(join(dir, 'frames'), { recursive: true });
      await writeFile(join(dir, 'frames', pad(9)), 'a frame of an earlier run'); // there must be exactly five frames after the run
      mid = await runNeural({ ...options(dir), refFrame: 'mid', reuse: true });
      const cmd = await copyPrepared('refcmd');
      const code = await main(['--dry', '--out', cmd, '--frames', String(FRAMES), '--reuse', '--ref-frame', '134'], () => undefined, () => undefined);
      expect(code).toBe(0);
      viaCommand = JSON.parse(await readFile(join(cmd, 'report.json'), 'utf8')) as NeuralReport;
    }, 300_000);

    it('makes the middle frame of the clip the reference, byte for byte, keeps the pack, and sends that frame to the worker', async () => {
      expect(mid.request.reference).toEqual({ asked: 'mid', position: 2, flightFrame: 90 });
      const ref = await rel(work, 'refmid', 'prepared', 'ref.png');
      expect(sha(ref)).toBe(sha(await rel(first.packDir, 'beauty', pad(90))));
      expect(sha(ref)).not.toBe(first.refSha256);
      expect(mid.controlPack.refSha256).toBe(sha(ref));
      expect(mid.controlPack.hash).toBe(first.packHash); // the same pack: it was not rendered again
      expect(mid.controlPack.controlSha256).toBe(first.controlSha256); // and the depth control video is the same bytes
      expect(mid.dryWiring!.inputs['image']).toBe(`${sha(ref).slice(0, 16)}.png`);
      expect(run.request.reference).toEqual({ asked: 'first', position: 0, flightFrame: 0 });
    });

    it('takes a flight frame number from the command line, and records what it came to', async () => {
      expect(viaCommand.request.reference).toEqual({ asked: '134', position: 3, flightFrame: 134 });
      expect(viaCommand.controlPack.refSha256).toBe(sha(await rel(first.packDir, 'beauty', pad(134))));
    });

    it('keys prepared.json on it: the same request keeps every file, another reference makes the files again and not the pack', async () => {
      const dir = join(work, 'refmid', 'prepared');
      const asked = { seed: 1, out: dir, frames: FRAMES, width: W, height: H, fps: 16, reuse: true };
      const kept = await prepare({ ...asked, refFrame: 'mid' });
      expect([kept.reused, kept.packReused]).toEqual([true, true]);
      const changed = await prepare({ ...asked, refFrame: 'k1' });
      expect([changed.reused, changed.packReused]).toEqual([false, true]);
      expect(changed.refFlightFrame).toBe(45);
      expect(sha(await rel(changed.refFile!))).toBe(sha(await rel(first.packDir, 'beauty', pad(45))));
      expect(JSON.parse(await readFile(join(dir, 'prepared.json'), 'utf8')).mapping).toEqual({ floor: 32, fps: 16, ref: 1, control: 'depth', depthMap: 'minmax', codec: 'h264' });
    });

    it('reads a prepared.json written before the reference could be chosen as the first frame, and keeps what it describes', async () => {
      const dir = join(await copyPrepared('legacy'), 'prepared');
      const now = JSON.parse(await readFile(join(dir, 'prepared.json'), 'utf8')) as { request: Record<string, unknown>; controlSha256: string; refSha256: string; packHash: string };
      await writeFile(join(dir, 'prepared.json'), JSON.stringify({ request: { ...now.request, fps: 16, floor: 32 }, controlSha256: now.controlSha256, refSha256: now.refSha256, packHash: now.packHash }));
      const kept = await prepare({ seed: 1, out: dir, frames: FRAMES, width: W, height: H, fps: 16, reuse: true });
      expect([kept.reused, kept.packReused]).toEqual([true, true]);
    });

    it('clears frames/ before it writes, so a frame of an earlier run is not scored', async () => {
      expect((await readdir(join(work, 'refmid', 'frames'))).sort()).toEqual(first.indexes.map((_, k) => pad(k)));
      expect(mid.gate.correlations).toHaveLength(FRAMES);
    });

    it('does not delete a folder in the way of the pack that is not a pack', async () => {
      const dir = join(work, 'inway');
      await mkdir(join(dir, 'pack'), { recursive: true });
      await writeFile(join(dir, 'pack', 'notes.txt'), 'mine');
      await expect(prepare({ seed: 1, out: dir, frames: FRAMES, width: W, height: H, fps: 16 })).rejects.toThrow(/holds no control pack/);
      expect(await readFile(join(dir, 'pack', 'notes.txt'), 'utf8')).toBe('mine');
    });
  });

  describe('no reference image and a picture from outside (--ref-frame none, --ref-image)', () => {
    const SRC_W = W;
    const SRC_H = 2 * H; // twice the picture's height: a cut from the middle shows the top half's colour above the bottom half's
    const TOP = [200, 40, 40];
    const BOTTOM = [40, 60, 200];
    let sources = '';
    let pngFile = '';
    let jpgFile = '';
    let none: NeuralReport;
    let noneWindows: NeuralReport;
    let photo: NeuralReport;
    let photoWindows: NeuralReport;
    let none14: NeuralReport;
    let photo14: NeuralReport;
    const dir = (name: string): string => join(work, name);
    const copyPrepared = async (name: string): Promise<string> => {
      await cp(join(work, 'dry', 'prepared'), join(dir(name), 'prepared'), { recursive: true });
      return dir(name);
    };
    const reportOf = async (name: string): Promise<NeuralReport> => JSON.parse(await readFile(join(dir(name), 'report.json'), 'utf8')) as NeuralReport;
    /** The pixel of an 8-bit PNG at (x, y). */
    const pixel = (png: Buffer, x: number, y: number): number[] => {
      const img = decodePng(new Uint8Array(png));
      return [...img.data.subarray((y * img.width + x) * 4, (y * img.width + x) * 4 + 3)];
    };
    const near = (got: number[], want: number[], tolerance: number): void => {
      for (let c = 0; c < 3; c += 1) expect(Math.abs(got[c]! - want[c]!), `channel ${c} of ${got} against ${want}`).toBeLessThanOrEqual(tolerance);
    };

    beforeAll(async () => {
      sources = join(work, 'picture-sources');
      await mkdir(sources, { recursive: true });
      const data = new Uint8Array(SRC_W * SRC_H * 4);
      for (let y = 0; y < SRC_H; y += 1) {
        for (let x = 0; x < SRC_W; x += 1) data.set([...(y < H ? TOP : BOTTOM), 255], (y * SRC_W + x) * 4);
      }
      pngFile = join(sources, 'sky.png');
      jpgFile = join(sources, 'sky.jpg');
      await writeFile(pngFile, encodePng({ width: SRC_W, height: SRC_H, data }));
      const made = spawnSync(FFMPEG, ['-hide_banner', '-v', 'error', '-y', '-i', pngFile, '-q:v', '2', jpgFile]);
      if (made.status !== 0) throw new Error(`ffmpeg could not make the JPEG: ${String(made.stderr)}`);

      // no reference: through the command, so the flag is the one read; then with two windows
      const cmd = await copyPrepared('norefcmd');
      expect(await main(['--dry', '--out', cmd, '--frames', String(FRAMES), '--reuse', '--ref-frame', 'none'], () => undefined, () => undefined)).toBe(0);
      none = await reportOf('norefcmd');
      noneWindows = await runNeural({ ...options(await copyPrepared('norefwin')), refFrame: 'none', windows: 2, reuse: true });
      // a picture: a PNG alone, a JPEG with two windows
      photo = await runNeural({ ...options(await copyPrepared('photo')), refImage: pngFile, reuse: true });
      photoWindows = await runNeural({ ...options(await copyPrepared('photowin')), refImage: jpgFile, windows: 2, reuse: true });
      // the 14B pair: the lightning graph started from the beauty frames with no reference (the high-noise model is left out), and a picture through the command
      none14 = await runNeural({
        ...options(await copyPrepared('noref14')), model: '14b', lightning: true, steps: 4, cfg: 1, init: 'beauty', denoise: 0.25, refFrame: 'none', reuse: true,
        models: { ...MODEL_FILES_14B, loraHigh: LIGHTNING_FILES.high, loraLow: LIGHTNING_FILES.low },
      });
      const cmd14 = await copyPrepared('photo14');
      expect(await main(['--dry', '--model', '14b', '--size', `${W}x${H}`, '--out', cmd14, '--frames', String(FRAMES), '--reuse', '--ref-image', jpgFile], () => undefined, () => undefined)).toBe(0);
      photo14 = await reportOf('photo14');
    }, 900_000);

    it('with --ref-frame none leaves the reference out of the graph and uploads the control video alone, and the gate reads the frames as ever', async () => {
      expect(none.request.reference).toEqual({ asked: 'none', position: null, flightFrame: null });
      expect(none.controlPack).toEqual({ hash: first.packHash, controlSha256: first.controlSha256, refSha256: null });
      expect(none.dryWiring!.uploads).toHaveLength(1);
      expect(none.dryWiring!.uploads[0]!.name).toMatch(/\.mp4$/);
      expect(Object.values(none.dryWiring!.nodes)).not.toContain('LoadImage');
      expect(none.dryWiring!.inputs).toMatchObject({ referenceWired: false, video: expect.any(String) });
      expect(none.dryWiring!.inputs['image']).toBeUndefined();
      expect(none.pass).toBe(true);
      expect(none.gate.correlations).toHaveLength(FRAMES);
      // the default run is as it was: a reference, uploaded, and wired
      expect(run.dryWiring!.uploads).toHaveLength(2);
      expect(Object.values(run.dryWiring!.nodes)).toContain('LoadImage');
      expect(run.dryWiring!.inputs['referenceWired']).toBe(true);
    });

    it('writes no ref.png and names none in the report\'s files, and the frames the pack gave are as before', async () => {
      await expect(stat(join(dir('norefcmd'), 'prepared', 'ref.png'))).rejects.toThrow();
      expect(none.files['reference']).toBeUndefined();
      expect(none.files['controlVideo']).toBe('prepared/control.mp4');
      expect(run.files['reference']).toBe('prepared/ref.png');
      expect(sha(await rel(dir('norefcmd'), 'prepared', 'control.mp4'))).toBe(first.controlSha256);
      const written = JSON.parse(await readFile(join(dir('norefcmd'), 'prepared', 'prepared.json'), 'utf8')) as { mapping: unknown; refSha256: unknown };
      expect(written.refSha256).toBeNull();
      expect(written.mapping).toEqual({ floor: 32, fps: 16, ref: 0, reference: { kind: 'none' }, control: 'depth', depthMap: 'minmax', codec: 'h264' });
    });

    it('makes no reference for either window of a clip in windows, and the second job asks for nothing either', async () => {
      expect(noneWindows.request.reference).toEqual({ asked: 'none', position: null, flightFrame: null });
      expect(noneWindows.windows!.map((w) => [w.reference, w.refSha256])).toEqual([[{ position: null, flightFrame: null }, null], [{ position: null, flightFrame: null }, null]]);
      expect(noneWindows.dryWiring!.prompts).toBe(2);
      expect(noneWindows.dryWiring!.uploads).toHaveLength(2); // a control video each
      for (const j of [0, 1]) await expect(stat(join(dir('norefwin'), 'prepared', `window-${j}`, 'ref.png'))).rejects.toThrow();
      expect(noneWindows.pass).toBe(true);
    });

    it('keys prepared.json on it: the same request keeps every file, a frame brings the file back, and the pack is not rendered again', async () => {
      const prep = join(await copyPrepared('norefkey'), 'prepared');
      const asked = { seed: 1, out: prep, frames: FRAMES, width: W, height: H, fps: 16, reuse: true };
      const made = await prepare({ ...asked, refFrame: 'none' });
      expect([made.reused, made.packReused, made.refFile, made.refSha256, made.refPosition, made.refFlightFrame]).toEqual([false, true, null, null, null, null]);
      expect(made.reference).toEqual({ kind: 'none', external: null });
      const kept = await prepare({ ...asked, refFrame: 'none' });
      expect([kept.reused, kept.packReused, kept.refSha256]).toEqual([true, true, null]);
      const back = await prepare(asked);
      expect([back.reused, back.packReused, back.refSha256]).toEqual([false, true, first.refSha256]);
      expect(sha(await rel(prep, 'ref.png'))).toBe(sha(await rel(first.packDir, 'beauty', pad(0))));
      expect(back.reference).toEqual({ kind: 'frame', external: null });
    });

    it('with --ref-image gives the model the picture cut to size from the middle, and records the file by name, size and hash, not by where it was', async () => {
      const ref = await rel(dir('photo'), 'prepared', 'ref.png');
      const img = decodePng(new Uint8Array(ref));
      expect([img.width, img.height]).toEqual([W, H]);
      near(pixel(ref, 640, 10), TOP, 2); // the cut starts a quarter of the way into the picture: the top of the cut is still the top colour
      near(pixel(ref, 640, H / 2 - 2), TOP, 2);
      near(pixel(ref, 640, H / 2 + 2), BOTTOM, 2);
      near(pixel(ref, 5, H - 5), BOTTOM, 2);
      expect(photo.request.reference).toEqual({ asked: 'image', position: null, flightFrame: null, external: { name: 'sky.png', format: 'png', width: SRC_W, height: SRC_H, sha256: sha(await readFile(pngFile)) } });
      expect(photo.controlPack.refSha256).toBe(sha(ref)); // what the model was given
      expect(photo.controlPack.refSha256).not.toBe(first.refSha256);
      expect(photo.controlPack.controlSha256).toBe(first.controlSha256);
      expect(photo.controlPack.hash).toBe(first.packHash);
      expect(photo.dryWiring!.inputs).toMatchObject({ image: `${sha(ref).slice(0, 16)}.png`, referenceWired: true });
      expect(photo.dryWiring!.uploads).toHaveLength(2);
      expect(photo.files['reference']).toBe('prepared/ref.png');
      expect(photo.pass).toBe(true);
      const text = JSON.stringify(photo);
      expect(text).not.toContain(basename(work));
      expect(text).not.toContain(basename(sources));
    });

    it('takes a JPEG, and with --windows makes the same picture the reference of every window', async () => {
      expect(photoWindows.request.reference).toMatchObject({ asked: 'image', position: null, flightFrame: null, external: { name: 'sky.jpg', format: 'jpeg', width: SRC_W, height: SRC_H, sha256: sha(await readFile(jpgFile)) } });
      const [r0, r1] = [await rel(dir('photowin'), 'prepared', 'window-0', 'ref.png'), await rel(dir('photowin'), 'prepared', 'window-1', 'ref.png')];
      expect(sha(r0)).toBe(sha(r1));
      expect(photoWindows.windows!.map((w) => [w.reference, w.refSha256])).toEqual([[{ position: null, flightFrame: null }, sha(r0)], [{ position: null, flightFrame: null }, sha(r0)]]);
      expect(photoWindows.controlPack.refSha256).toBe(sha(r0));
      near(pixel(r0, 640, 100), TOP, 14); // a JPEG's colours are a few levels off
      near(pixel(r0, 640, H - 100), BOTTOM, 14);
      expect(photoWindows.dryWiring!.prompts).toBe(2);
      expect(photoWindows.dryWiring!.uploads).toHaveLength(4);
      expect(new Set(photoWindows.dryWiring!.uploads.map((u) => u.name)).size).toBe(3); // the same picture, twice, under one name
      expect(photoWindows.pass).toBe(true);
    });

    it('works with the 14B pair: no reference in the lightning graph started from the beauty frames, and a picture through the command', async () => {
      expect(none14.request.reference).toEqual({ asked: 'none', position: null, flightFrame: null });
      expect(none14.request.init).toMatchObject({ startStep: 3, highNoiseModelSkipped: true });
      expect(none14.dryWiring!.inputs).toMatchObject({ referenceWired: false, loras: [LIGHTNING_FILES.low] });
      expect(Object.values(none14.dryWiring!.nodes)).not.toContain('LoadImage');
      expect(none14.dryWiring!.uploads).toHaveLength(2); // the control video and the beauty video
      expect(none14.pass).toBe(true);
      const ref = await rel(dir('photo14'), 'prepared', 'ref.png');
      expect(photo14.request.model.name).toBe('14b');
      expect(photo14.request.reference).toMatchObject({ asked: 'image', external: { name: 'sky.jpg', format: 'jpeg' } });
      expect(photo14.dryWiring!.inputs).toMatchObject({ image: `${sha(ref).slice(0, 16)}.png`, referenceWired: true });
      expect(photo14.pass).toBe(true);
    });

    it('keys prepared.json on the picture: the same one keeps every file whatever its name, another makes the file again, and a frame brings the frame back', async () => {
      const prep = join(dir('photo'), 'prepared');
      const asked = { seed: 1, out: prep, frames: FRAMES, width: W, height: H, fps: 16, reuse: true };
      const same = await prepare({ ...asked, refImage: pngFile });
      expect([same.reused, same.packReused, same.refSha256]).toEqual([true, true, photo.controlPack.refSha256]);
      const copy = join(sources, 'renamed.png');
      await cp(pngFile, copy);
      const renamed = await prepare({ ...asked, refImage: copy });
      expect([renamed.reused, renamed.reference.external?.name]).toEqual([true, 'renamed.png']);
      const other = join(sources, 'other.png');
      await writeFile(other, encodePng({ width: 64, height: 36, data: Uint8Array.from({ length: 64 * 36 * 4 }, (_, i) => (i % 4 === 3 ? 255 : (i * 7) % 256)) }));
      const changed = await prepare({ ...asked, refImage: other });
      expect([changed.reused, changed.packReused]).toEqual([false, true]);
      expect(changed.refSha256).not.toBe(photo.controlPack.refSha256);
      expect(changed.reference.external).toMatchObject({ name: 'other.png', width: 64, height: 36 });
      expect(decodePng(new Uint8Array(await rel(prep, 'ref.png')))).toMatchObject({ width: W, height: H }); // a small picture is made larger, not left small
      const back = await prepare(asked);
      expect([back.reused, back.packReused, back.refSha256]).toEqual([false, true, first.refSha256]);
    });

    it('refuses a picture and a frame at once, a file that is not a picture and one that is not there, before anything is rendered', async () => {
      const asked = { seed: 3, out: join(work, 'refused', 'prepared'), frames: FRAMES, width: W, height: H, fps: 16 };
      await expect(prepare({ ...asked, refImage: pngFile, refFrame: 'k1' })).rejects.toThrow(/both say what the reference image is/);
      const text = join(sources, 'notes.txt');
      await writeFile(text, 'not a picture, but more than twenty-four bytes of words');
      await expect(prepare({ ...asked, refImage: text })).rejects.toThrow(/--ref-image is a PNG or a JPEG file/);
      await expect(prepare({ ...asked, refImage: join(sources, 'nowhere.jpg') })).rejects.toThrow(/cannot read the file/);
      await expect(stat(join(work, 'refused', 'prepared'))).rejects.toThrow(); // no pack was rendered for any of them
    });
  });

  describe('the control kinds (--control): what the model is shown instead of the depth', () => {
    const kinds = ['edges', 'depth-edges', 'edges-over-depth'] as const;
    const runs = new Map<string, NeuralReport>();
    const frames = new Map<string, Buffer>();
    let truthEdges: Uint8Array; // the shape gate's own edges of the flight frame at place 2 (flight frame 90)

    beforeAll(async () => {
      for (const kind of kinds) {
        const dir = join(work, `kind-${kind}`);
        await cp(join(work, 'dry', 'prepared'), join(dir, 'prepared'), { recursive: true });
        runs.set(kind, await runNeural({ ...options(dir), control: kind, reuse: true }));
        frames.set(kind, decodeGrey(join(dir, 'prepared', 'control.mp4')));
      }
      truthEdges = (await packTruth(pack, 90)).edges;
    }, 600_000);

    const frame2 = (kind: string): Buffer => frames.get(kind)!.subarray(2 * W * H, 3 * W * H);

    it('records the kind in the report and keeps the pack: only the control video is made again', () => {
      for (const kind of kinds) {
        expect(runs.get(kind)!.request.control).toEqual({ kind, creaseDeg: 20, lodRadiusPx: 6, facetPx: 0, depthMap: kind === 'edges' ? null : 'minmax', clipDepth: null, codec: 'h264' });
        expect(runs.get(kind)!.controlPack.hash).toBe(first.packHash);
        expect(runs.get(kind)!.controlPack.controlSha256).not.toBe(first.controlSha256);
        expect(runs.get(kind)!.gate.status).toBe('PASS'); // the fake worker answers with beauty frames whatever the control
      }
      expect(run.request.control).toEqual({ kind: 'depth', creaseDeg: null, lodRadiusPx: null, facetPx: null, depthMap: 'minmax', clipDepth: null, codec: 'h264' });
      expect(new Set(kinds.map((k) => runs.get(k)!.controlPack.controlSha256)).size).toBe(3);
    });

    it('draws the edges alone as white lines on black: the gate\'s own outline is on, and the inside of a body is not', () => {
      const edges = frame2('edges');
      let on = 0;
      let lit = 0;
      let bright = 0;
      for (let p = 0; p < W * H; p += 1) {
        if (edges[p]! > 160) bright += 1;
        if (truthEdges[p]) {
          on += 1;
          if (edges[p]! > 160) lit += 1;
        }
      }
      expect(on).toBeGreaterThan(10_000);
      expect(lit / on).toBeGreaterThan(0.8); // the outline the shape gate asks for is in the control (a few small bodies become dots instead)
      expect(bright / (W * H)).toBeGreaterThan(0.01);
      expect(bright / (W * H)).toBeLessThan(0.5); // lines, not a filled picture
      let black = 0;
      let white = 0;
      let sampled = 0;
      for (let p = 0; p < W * H; p += 997) {
        sampled += 1;
        if (edges[p]! < 40) black += 1;
        else if (edges[p]! > 160) white += 1;
      }
      expect((black + white) / sampled).toBeGreaterThan(0.95); // black and white, and a little of what H.264 leaves between
    });

    it('draws the edges at full white over 0.6 of the depth, or black over the depth', async () => {
      const [depth, both, over] = [decodeGrey(first.controlFile).subarray(2 * W * H, 3 * W * H), frame2('depth-edges'), frame2('edges-over-depth')];
      const lines = frame2('edges');
      let [bothOn, overOn, depthOn, n] = [0, 0, 0, 0];
      let [bothOff, depthOff, offN] = [0, 0, 0];
      for (let p = 0; p < W * H; p += 1) {
        if (lines[p]! > 200) {
          n += 1;
          bothOn += both[p]!;
          overOn += over[p]!;
          depthOn += depth[p]!;
        } else if (lines[p]! < 20 && depth[p]! > 60) {
          offN += 1;
          bothOff += both[p]!;
          depthOff += depth[p]!;
        }
      }
      expect(bothOn / n).toBeGreaterThan(200); // white on the lines
      expect(overOn / n).toBeLessThan(0.6 * (depthOn / n)); // darker than the depth under it
      expect(offN).toBeGreaterThan(10_000);
      expect(bothOff / depthOff).toBeGreaterThan(0.5); // away from the lines, a little under 0.6 of the depth
      expect(bothOff / depthOff).toBeLessThan(0.7);
    });

    it('keys prepared.json on the kind: another kind makes the video again on the kept pack, and the depth control comes back as the same bytes', async () => {
      const dir = join(work, 'kind-edges', 'prepared');
      const asked = { seed: 1, out: dir, frames: FRAMES, width: W, height: H, fps: 16, reuse: true };
      const same = await prepare({ ...asked, control: 'edges' });
      expect([same.reused, same.packReused]).toEqual([true, true]);
      const stricter = await prepare({ ...asked, control: 'edges', edges: { creaseDeg: 8 } });
      expect([stricter.reused, stricter.packReused]).toEqual([false, true]);
      expect(stricter.edges).toEqual({ creaseDeg: 8, lodRadiusPx: 6 });
      const facets = await prepare({ ...asked, control: 'edges', edges: { creaseDeg: 8, facetPx: 12 } });
      expect([facets.reused, facets.packReused]).toEqual([false, true]); // the facet width is part of the key too
      expect(facets.edges).toEqual({ creaseDeg: 8, lodRadiusPx: 6, facetPx: 12 });
      expect(facets.controlSha256).not.toBe(stricter.controlSha256);
      const back = await prepare(asked);
      expect([back.reused, back.packReused, back.control]).toEqual([false, true, 'depth']);
      expect(back.controlSha256).toBe(first.controlSha256);
    });
  });

  describe('the depth maps (--depth-map) and the codec (--control-codec): how the same depth reaches the model', () => {
    const variants = { frame: { depthMap: 'frame' }, clip: { depthMap: 'clip' }, lossless: { codec: 'lossless' } } as const;
    const runs = new Map<string, NeuralReport>();
    const greys = new Map<string, Buffer>();
    const pixFmt = (file: string): string =>
      spawnSync(process.env['FFPROBE'] || 'ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=pix_fmt', '-of', 'csv=p=0', file], { encoding: 'utf8' }).stdout.trim();

    beforeAll(async () => {
      for (const [name, extra] of Object.entries(variants)) {
        const dir = join(work, `map-${name}`);
        await cp(join(work, 'dry', 'prepared'), join(dir, 'prepared'), { recursive: true });
        runs.set(name, await runNeural({ ...options(dir), ...extra, reuse: true }));
        greys.set(name, decodeGrey(join(dir, 'prepared', 'control.mp4')));
      }
    }, 600_000);

    const at2 = (b: Buffer): Buffer => b.subarray(2 * W * H, 3 * W * H);

    it('records the map, the codec and the depths a clip scale ends at, on a pack that is kept, and the default is unchanged', () => {
      for (const [name, r] of runs) {
        expect(r.controlPack.hash).toBe(first.packHash);
        expect(r.controlPack.controlSha256).not.toBe(first.controlSha256);
        expect(r.gate.status).toBe('PASS');
        expect(r.request.control.kind).toBe('depth');
        expect(r.request.control.depthMap).toBe(name === 'lossless' ? 'minmax' : name);
        expect(r.request.control.codec).toBe(name === 'lossless' ? 'lossless' : 'h264');
      }
      const clip = runs.get('clip')!.request.control.clipDepth!;
      expect(clip.near).toBeGreaterThan(0);
      expect(clip.far).toBeGreaterThan(clip.near);
      expect(runs.get('frame')!.request.control.clipDepth).toBeNull();
      expect(run.request.control.depthMap).toBe('minmax');
    });

    it('keeps the sky black and the depth in order whichever map: it is the same picture drawn on another scale', () => {
      const plain = at2(decodeGrey(first.controlFile));
      for (const name of ['frame', 'clip']) {
        const other = at2(greys.get(name)!);
        let [n, sa, sb, saa, sbb, sab, strays] = [0, 0, 0, 0, 0, 0, 0];
        for (let p = 0; p < W * H; p += 1) {
          if (plain[p]! < 8) {
            if (other[p]! >= 12) strays += 1; // sky stays sky
            continue;
          }
          if (plain[p]! > 45 && other[p]! <= 20) strays += 1; // geometry stays above it (a pixel at an edge may ring in H.264)
          n += 1;
          sa += plain[p]!;
          sb += other[p]!;
          saa += plain[p]! * plain[p]!;
          sbb += other[p]! * other[p]!;
          sab += plain[p]! * other[p]!;
        }
        expect(n).toBeGreaterThan(10_000);
        expect(strays / (W * H)).toBeLessThan(0.005);
        const r = (n * sab - sa * sb) / Math.sqrt((n * saa - sa * sa) * (n * sbb - sb * sb));
        expect(r).toBeGreaterThan(0.6); // another scale, the same near-bright picture
        expect(Buffer.compare(other, plain)).not.toBe(0);
      }
    });

    it('lossless is x264 at 4:4:4 and follows the frames more closely than the default does', async () => {
      expect(pixFmt(first.controlFile)).toBe('yuv420p');
      expect(pixFmt(join(work, 'map-lossless', 'prepared', 'control.mp4'))).toBe('yuv444p');
      expect((await stat(join(work, 'map-lossless', 'prepared', 'control.mp4'))).size).toBeGreaterThan(10_000); // not larger than the default's on a clip this small and smooth: 0.41 MB against 0.55
      const [exact] = await controlFramesOf(first, [2]);
      const error = (decoded: Buffer): number => {
        let sum = 0;
        for (let p = 0; p < W * H; p += 1) sum += Math.abs(decoded[p]! - exact![p]!);
        return sum / (W * H);
      };
      const lossless = error(at2(greys.get('lossless')!));
      expect(lossless).toBeLessThan(error(at2(decodeGrey(first.controlFile))));
      expect(lossless).toBeLessThan(1); // what is left is the 16-235 range every H.264 file here is put on
    });

    it('keys prepared.json on them: another map or codec makes the video again on the kept pack, the edges ignore the map, and the default comes back as the same bytes', async () => {
      const dir = join(work, 'map-clip', 'prepared');
      const asked = { seed: 1, out: dir, frames: FRAMES, width: W, height: H, fps: 16, reuse: true };
      const same = await prepare({ ...asked, depthMap: 'clip' });
      expect([same.reused, same.packReused]).toEqual([true, true]);
      expect(same.clipDepth).toEqual(runs.get('clip')!.request.control.clipDepth);
      expect(JSON.parse(await readFile(join(dir, 'prepared.json'), 'utf8')).clipDepth).toEqual(same.clipDepth);
      const codec = await prepare({ ...asked, depthMap: 'clip', codec: 'lossless' });
      expect([codec.reused, codec.packReused]).toEqual([false, true]);
      const edges = await prepare({ ...asked, control: 'edges' });
      expect([edges.reused, edges.packReused, edges.depthMap]).toEqual([false, true, null]);
      const edgesAgain = await prepare({ ...asked, control: 'edges', depthMap: 'frame' });
      expect(edgesAgain.reused).toBe(true); // the edges draw no depth: the map is not part of what they are
      const back = await prepare(asked);
      expect([back.reused, back.packReused, back.depthMap, back.codec]).toEqual([false, true, 'minmax', 'h264']);
      expect(back.controlSha256).toBe(first.controlSha256);
    });

    it('draws the contact sheet from the same scale', async () => {
      expect((await stat(join(work, 'map-clip', 'contact.png'))).size).toBeGreaterThan(1000);
    });
  });

  describe('the windows (--windows): a clip made in several jobs that share their boundary frames', () => {
    const dir = (): string => join(work, 'win');
    let win: NeuralReport;
    let resumed: NeuralReport;

    beforeAll(async () => {
      await cp(join(work, 'dry', 'prepared'), join(dir(), 'prepared'), { recursive: true });
      win = await runNeural({ ...options(dir()), windows: 2, reuse: true });
      resumed = await runNeural({ ...options(dir()), windows: 2, reuse: true });
    }, 600_000);

    it('cuts the five frames into two windows of three that share flight frame 90, and records what each one is', () => {
      expect(win.request.frames).toBe(5);
      expect(win.request.flightFrames).toEqual([0, 45, 90, 134, 179]);
      expect(win.request.windows).toEqual({ count: 2, framesEach: 3 });
      expect(run.request.windows).toEqual({ count: 1, framesEach: FRAMES });
      expect(win.windows!.map((w) => [w.clipFrames, w.flightFrames])).toEqual([[[0, 2], [0, 90]], [[2, 4], [90, 179]]]);
      expect(win.windows!.map((w) => w.generation)).toEqual([{ status: 'ran', frames: 3, wallTimeS: expect.any(Number) }, { status: 'ran', frames: 3, wallTimeS: expect.any(Number) }]);
      expect(run.windows).toBeUndefined();
      expect(win.controlPack.hash).toBe(first.packHash); // the pack was kept: only the windows' files were made
    });

    it('gives every window its own control video and a reference frame from the middle of it, the pack\'s beauty frame byte for byte', async () => {
      expect(win.request.reference).toEqual({ asked: 'mid', position: 1, flightFrame: 45 });
      expect(win.windows!.map((w) => w.reference)).toEqual([{ position: 1, flightFrame: 45 }, { position: 1, flightFrame: 134 }]);
      expect(sha(await rel(dir(), 'prepared', 'window-0', 'ref.png'))).toBe(sha(await rel(first.packDir, 'beauty', pad(45))));
      expect(sha(await rel(dir(), 'prepared', 'window-1', 'ref.png'))).toBe(sha(await rel(first.packDir, 'beauty', pad(134))));
      const [c0, c1] = [await rel(dir(), 'prepared', 'window-0', 'control.mp4'), await rel(dir(), 'prepared', 'window-1', 'control.mp4')];
      expect([sha(c0), sha(c1)]).toEqual(win.windows!.map((w) => w.controlSha256));
      expect(sha(c0)).not.toBe(sha(c1));
      expect(win.controlPack.controlSha256).toBe(sha(c0)); // the report's own line is the first window's
      expect(decodeGrey(join(dir(), 'prepared', 'window-1', 'control.mp4')).length).toBe(3 * W * H); // three frames, not five
    });

    it('sent two jobs, four uploads, each window\'s own prefix, and joined the answers into the five frames of the clip in order', async () => {
      expect(win.dryWiring!.prompts).toBe(2);
      expect(new Set(win.dryWiring!.uploads.map((u) => u.name)).size).toBe(4);
      const names = (await readdir(join(dir(), 'frames'))).sort();
      expect(names).toEqual(first.indexes.map((_, k) => pad(k)));
      for (const [k, flight] of first.indexes.entries()) expect(sha(await rel(dir(), 'frames', pad(k)))).toBe(sha(await rel(first.packDir, 'beauty', pad(flight))));
      expect(win.gate.correlations).toHaveLength(5);
      expect(win.gate.status).toBe('PASS');
    });

    it('reads the gate per window over the frames the window contributes: the first three, then the last two', () => {
      expect(win.windows!.map((w) => w.gate.frames)).toEqual([3, 2]);
      // the clip and each window are summarised by one function, so the clip's worst is the lowest of the windows' whatever the digits are
      const clipWorst = win.gate.worstCorrelation!;
      expect(clipWorst).toBe(Math.min(...win.gate.correlations));
      for (const w of win.windows!) {
        expect(w.gate.failedFrames).toBe(0);
        expect(w.gate.failedFramesRelative).toBe(0);
        expect(w.gate.worstCorrelation).toBeGreaterThanOrEqual(clipWorst);
      }
      expect(win.windows![1]!.gate.worstFrame).toBeGreaterThanOrEqual(3);
      expect(Math.min(...win.windows!.map((w) => w.gate.worstCorrelation))).toBe(clipWorst);
    });

    it('runs again without calling the worker for a window that is done: each window is a stage of its own', () => {
      expect(resumed.generation.status).toBe('resumed');
      expect(resumed.windows!.map((w) => w.generation.status)).toEqual(['resumed', 'resumed']);
      expect(resumed.windows!.map((w) => w.generation.wallTimeS)).toEqual([null, null]);
      expect(resumed.dryWiring!.prompts).toBe(0);
    });

    it('keys prepared.json on the number of windows, keeps the pack, and refuses a flight frame number for a reference', async () => {
      const prep = join(dir(), 'prepared');
      const asked = { seed: 1, out: prep, frames: FRAMES, width: W, height: H, fps: 16, reuse: true };
      const same = await prepare({ ...asked, windows: 2 });
      expect([same.reused, same.packReused, same.windows.length]).toEqual([true, true, 2]);
      const one = await prepare(asked);
      expect([one.reused, one.packReused, one.windows.length, one.refPosition]).toEqual([false, true, 1, 0]);
      expect(one.controlSha256).toBe(first.controlSha256);
      await expect(prepare({ ...asked, windows: 2, refFrame: '90' })).rejects.toThrow(/with --windows the reference is chosen in each window/);
      await expect(prepare({ ...asked, windows: 3 })).rejects.toThrow(/multiple of 3/);
    });
  });

  describe('a stretch of the flight (--window, --from, --stride): the clip need not start at the first frame', () => {
    let report: NeuralReport;
    const dir = (): string => join(work, 'stretch');

    beforeAll(async () => {
      const code = await main(['--dry', '--out', dir(), '--window', '100..120', '--stride', '10'], () => undefined, () => undefined);
      expect(code).toBe(0);
      report = JSON.parse(await readFile(join(dir(), 'report.json'), 'utf8')) as NeuralReport;
    }, 600_000);

    it('takes the frames of the stretch a stride apart and the gate holds each to the pack frame of the same flight frame', () => {
      expect(report.request.flightFrames).toEqual([100, 110, 120]);
      expect(report.request.frames).toBe(3);
      expect(report.gate.correlations).toHaveLength(3);
      expect(report.pass).toBe(true);
      expect(report.request.reference.flightFrame).toBe(100);
    });

    it('is the same clip as --from with a count, and then the pack is kept', async () => {
      const code = await main(['--dry', '--out', dir(), '--from', '100', '--stride', '10', '--frames', '3', '--reuse'], () => undefined, () => undefined);
      expect(code).toBe(0);
      const again = JSON.parse(await readFile(join(dir(), 'report.json'), 'utf8')) as NeuralReport;
      expect(again.request.flightFrames).toEqual([100, 110, 120]);
      expect(again.controlPack.hash).toBe(report.controlPack.hash);
      expect(again.controlPack.controlSha256).toBe(report.controlPack.controlSha256);
    });
  });

  describe('the 14B pair (--model 14b) through the fake worker', () => {
    const dir = (name: string): string => join(work, name);
    const via14b = async (name: string, more: Partial<NeuralOptions> = {}): Promise<NeuralReport> => {
      await cp(join(work, 'dry', 'prepared'), join(dir(name), 'prepared'), { recursive: true });
      return runNeural({ ...options(dir(name)), model: '14b', models: { ...MODEL_FILES_14B }, reuse: true, ...more });
    };
    const sorted = (r: NeuralReport): string[] => Object.values(r.dryWiring!.nodes).sort();
    const twoModels = [
      'CLIPLoader', 'CLIPTextEncode', 'CLIPTextEncode', 'GetVideoComponents', 'KSamplerAdvanced', 'KSamplerAdvanced', 'LoadImage', 'LoadVideo', 'ModelSamplingSD3', 'ModelSamplingSD3', 'SaveImage',
      'UNETLoader', 'UNETLoader', 'VAEDecode', 'VAELoader', 'Wan22FunControlToVideo',
    ];

    it('queues the two-model graph with both files, the 2.1 VAE and a sampler for each half of the steps, and the gate reads its frames as ever', async () => {
      const r = await via14b('m14');
      expect(r.pass).toBe(true);
      expect(r.gate.correlations).toHaveLength(FRAMES);
      expect(r.dryWiring!.prompts).toBe(1);
      expect(sorted(r)).toEqual(twoModels);
      expect(r.dryWiring!.inputs).toMatchObject({
        unets: [MODEL_FILES_14B.unet, MODEL_FILES_14B.unetLow], vae: 'wan_2.1_vae.safetensors', clip: MODEL_FILES_14B.clip, length: FRAMES, seed: 1, steps: 20, cfg: 3.5, shift: 8, sampler: 'euler', scheduler: 'simple', prefix: 'neural/seed1',
        loras: [],
        samplers: [
          { addNoise: 'enable', start: 0, end: 10, leftover: 'enable', latentFrom: 'Wan22FunControlToVideo' },
          { addNoise: 'disable', start: 10, end: 10000, leftover: 'disable', latentFrom: 'KSamplerAdvanced' },
        ],
      });
      expect(r.dryWiring!.uploads).toHaveLength(2); // the same two uploads: the reference and the control video
    });

    it('records which model and which graph ran, where the two hand over, and that the 5B run is a run of the 5B', async () => {
      const r = JSON.parse(await readFile(join(dir('m14'), 'report.json'), 'utf8')) as NeuralReport;
      expect(r.request.model).toEqual({ name: '14b', id: 'wan2.2-fun-control-14b', workflow: 'wan22-fun-control-14b.json', twoModels: { switchStep: 10, switchSigma: 0.889 }, lightning: null });
      expect(r.request.models).toEqual({ ...MODEL_FILES_14B });
      expect(run.request.model).toEqual({ name: '5b', id: 'wan2.2-fun-control-5b', workflow: 'wan22-fun-control-5b.json', twoModels: null, lightning: null });
      expect(sorted(run)).not.toEqual(twoModels);
      expect(r.controlPack).toEqual(run.controlPack); // the same control and reference: only the graph differs
    });

    it('runs the command with --lightning: 4 steps (2 and 2), cfg 1, a LoRA on each model, and says the LoRAs are the image-to-video ones', async () => {
      await cp(join(work, 'dry', 'prepared'), join(dir('m14-light'), 'prepared'), { recursive: true });
      const code = await main(['--dry', '--model', '14b', '--lightning', '--size', `${W}x${H}`, '--frames', String(FRAMES), '--reuse', '--out', dir('m14-light')], () => undefined, () => undefined);
      expect(code).toBe(0);
      const r = JSON.parse(await readFile(join(dir('m14-light'), 'report.json'), 'utf8')) as NeuralReport;
      expect(r.request).toMatchObject({ steps: 4, cfg: 1, shift: 8, width: W, height: H, frames: FRAMES });
      expect(r.request.models).toEqual({ ...MODEL_FILES_14B, loraHigh: LIGHTNING_FILES.high, loraLow: LIGHTNING_FILES.low });
      expect(r.request.model.twoModels).toEqual({ switchStep: 2, switchSigma: 0.889 });
      expect(r.request.model.lightning).toMatchObject({ loraHigh: LIGHTNING_FILES.high, loraLow: LIGHTNING_FILES.low });
      expect(r.request.model.lightning!.note).toMatch(/image-to-video/);
      expect(r.request.model.lightning!.note).toMatch(/not made for Fun Control/);
      expect(r.dryWiring!.inputs).toMatchObject({
        loras: [LIGHTNING_FILES.high, LIGHTNING_FILES.low], steps: 4, cfg: 1,
        samplers: [{ start: 0, end: 2, addNoise: 'enable' }, { start: 2, end: 10000, addNoise: 'disable' }],
      });
      expect(sorted(r)).toEqual([...twoModels, 'LoraLoaderModelOnly', 'LoraLoaderModelOnly'].sort());
    });

    it('runs --lightning with the guidance raised on the high-noise sampler alone and its LoRA weaker: the graph carries both numbers and the report says so', async () => {
      await cp(join(work, 'dry', 'prepared'), join(dir('m14-split'), 'prepared'), { recursive: true });
      const code = await main(['--dry', '--model', '14b', '--lightning', '--cfg', '1', '--cfg-high', '3.5', '--lora-strength-high', '0.5', '--size', `${W}x${H}`, '--frames', String(FRAMES), '--reuse', '--out', dir('m14-split')], () => undefined, () => undefined);
      expect(code).toBe(0);
      const r = JSON.parse(await readFile(join(dir('m14-split'), 'report.json'), 'utf8')) as NeuralReport;
      expect(r.pass).toBe(true);
      expect(r.request).toMatchObject({ steps: 4, cfg: 1 });
      expect(r.request.model.twoModels).toEqual({ switchStep: 2, switchSigma: 0.889, cfgHigh: 3.5, cfgLow: 1 });
      expect(r.request.model.lightning).toMatchObject({ loraHigh: LIGHTNING_FILES.high, loraLow: LIGHTNING_FILES.low, strengthHigh: 0.5, strengthLow: 1 });
      expect(r.dryWiring!.inputs).toMatchObject({ loras: [LIGHTNING_FILES.high, LIGHTNING_FILES.low], loraStrengths: [0.5, 1], samplerCfg: [3.5, 1], cfg: 3.5 });
      // a run that does not say any of it has the plain numbers, and a report with no word about them
      const plain = JSON.parse(await readFile(join(dir('m14-light'), 'report.json'), 'utf8')) as NeuralReport;
      expect(plain.dryWiring!.inputs).toMatchObject({ loraStrengths: [1, 1], samplerCfg: [1, 1] });
      expect(plain.request.model.twoModels).not.toHaveProperty('cfgHigh');
      expect(plain.request.model.lightning).not.toHaveProperty('strengthHigh');
    });

    it('refuses guidance for the 5B, a LoRA strength without --lightning, and a number outside ComfyUI\'s range, before anything is prepared', async () => {
      const dry = options(dir('m14-refused-strength'));
      await expect(runNeural({ ...dry, cfgHigh: 3 })).rejects.toThrow(/--cfg-high and --cfg-low .* --model 14b/);
      await expect(runNeural({ ...dry, model: '14b', models: { ...MODEL_FILES_14B }, loraStrengthLow: 0.5 })).rejects.toThrow(/give --lightning with them/);
      await expect(runNeural({ ...dry, model: '14b', models: { ...MODEL_FILES_14B }, cfgHigh: 101 })).rejects.toThrow(/--cfg-high is a number from 0 to 100/);
      await expect(runNeural({ ...dry, model: '14b', lightning: true, models: { ...MODEL_FILES_14B, loraHigh: 'a', loraLow: 'b' }, loraStrengthHigh: Number.NaN })).rejects.toThrow(/--lora-strength-high is a number from -100 to 100/);
      await expect(runNeural({ ...dry, model: '14b', models: { ...MODEL_FILES_14B }, init: 'beauty', denoise: 0.25, cfgHigh: 2 })).rejects.toThrow(/do not use/);
      await expect(stat(join(dir('m14-refused-strength'), 'prepared'))).rejects.toThrow(); // nothing was rendered
    });

    it('starts from the beauty frames at a step: both models from a denoise above a half, only the low-noise one under it', async () => {
      const high = await via14b('m14-init-high', { init: 'beauty', denoise: 0.75 });
      expect(high.request.init).toEqual({ source: 'beauty', denoise: 0.75, startSigma: 0.96, startStep: 5, highNoiseModelSkipped: false });
      expect(high.dryWiring!.uploads).toHaveLength(3);
      expect(high.dryWiring!.inputs['unets']).toEqual([MODEL_FILES_14B.unet, MODEL_FILES_14B.unetLow]);
      expect(high.dryWiring!.inputs['samplers']).toEqual([
        { addNoise: 'enable', start: 5, end: 10, leftover: 'enable', latentFrom: 'VAEEncode' },
        { addNoise: 'disable', start: 10, end: 10000, leftover: 'disable', latentFrom: 'KSamplerAdvanced' },
      ]);
      const low = await via14b('m14-init-low', { init: 'beauty', denoise: 0.25 });
      expect(low.request.init).toEqual({ source: 'beauty', denoise: 0.25, startSigma: 0.727, startStep: 15, highNoiseModelSkipped: true });
      expect(low.dryWiring!.inputs['unets']).toEqual([MODEL_FILES_14B.unetLow]); // the high-noise model is not in the graph, so it is not loaded
      expect(low.dryWiring!.inputs['samplers']).toEqual([{ addNoise: 'enable', start: 15, end: 10000, leftover: 'disable', latentFrom: 'VAEEncode' }]);
      for (const r of [high, low]) {
        expect(r.pass).toBe(true);
        expect(r.gate.correlations).toHaveLength(FRAMES);
        expect(r.controlPack.controlSha256).toBe(first.controlSha256);
        expect(r.controlPack.refSha256).toBe(first.refSha256);
      }
    });

    it('makes a single still (--frames 1 --from n): one pack frame, a one-frame control video, a length of 1 in the graph, and a gate that reads the one frame', async () => {
      const out = dir('m14-still');
      const code = await main(['--dry', '--model', '14b', '--frames', '1', '--from', '90', '--size', `${W}x${H}`, '--out', out], () => undefined, () => undefined);
      expect(code).toBe(0);
      const r = JSON.parse(await readFile(join(out, 'report.json'), 'utf8')) as NeuralReport;
      expect(r.request.frames).toBe(1);
      expect(r.request.flightFrames).toEqual([90]);
      expect(r.request.reference.flightFrame).toBe(90);
      expect(r.dryWiring!.inputs).toMatchObject({ length: 1 });
      expect(sorted(r)).toEqual(twoModels);
      expect(r.pass).toBe(true);
      expect(r.gate.correlations).toHaveLength(1);
      expect(r.gate.failedFrames).toBe(0);
      expect(r.gate.worstFrame).toBe(90); // the flight frame the one frame answers
      expect(r.gate.medianCorrelation).toBe(r.gate.worstCorrelation);
      expect(r.gate.worstCorrelation).toBe(r.gate.correlations[0]);
      expect(await readdir(join(out, 'frames'))).toEqual(['f0000.png']);
      expect(decodeGrey(join(out, 'prepared', 'control.mp4'))).toHaveLength(W * H); // one frame of the control video
    });

    it('refuses a pair that is not one, LoRAs without --lightning, and --lightning on the 5B, before anything is prepared', async () => {
      const dry = options(dir('m14-refused'));
      await expect(runNeural({ ...dry, model: '14b' })).rejects.toThrow(/--unet-low/);
      await expect(runNeural({ ...dry, model: '14b', models: { ...MODEL_FILES_14B }, steps: 1 })).rejects.toThrow(/--steps is 2 or more/);
      await expect(runNeural({ ...dry, lightning: true })).rejects.toThrow(/--model 14b/);
      await expect(runNeural({ ...dry, models: { ...MODEL_FILES_14B } })).rejects.toThrow(/--unet-low/);
      await expect(runNeural({ ...dry, model: '14b', models: { ...MODEL_FILES_14B, loraHigh: 'a', loraLow: 'b' } })).rejects.toThrow(/give --lightning with them/);
      await expect(runNeural({ ...dry, model: '14b', lightning: true, models: { ...MODEL_FILES_14B } })).rejects.toThrow(/--lora-high and --lora-low/);
      await expect(stat(join(dir('m14-refused'), 'prepared'))).rejects.toThrow(); // nothing was rendered
    });
  });

  describe('starting from the beauty frames (--init beauty --denoise)', () => {
    const dir = (): string => join(work, 'init');
    let started: NeuralReport;
    let resumed: NeuralReport;
    let denoised: NeuralReport;

    beforeAll(async () => {
      await cp(join(work, 'dry', 'prepared'), join(dir(), 'prepared'), { recursive: true });
      started = await runNeural({ ...options(dir()), init: 'beauty', denoise: 0.3, reuse: true });
      resumed = await runNeural({ ...options(dir()), init: 'beauty', denoise: 0.3, reuse: true });
      denoised = await runNeural({ ...options(dir()), init: 'beauty', denoise: 0.4, reuse: true });
    }, 600_000);

    it('records what it started from, how far it denoises and about where on the noise scale that begins', () => {
      expect(started.request.init).toEqual({ source: 'beauty', denoise: 0.3, startSigma: 0.774 });
      expect(run.request.init).toBeNull();
      expect(started.request.shift).toBe(8);
      expect(started.files['initVideo']).toBe('prepared/init.mp4');
      expect(started.controlPack.hash).toBe(first.packHash); // the pack was kept: only the beauty video was added
    });

    it('makes a video of the clip\'s beauty frames, at the clip\'s size and length, that is the pack\'s own picture', async () => {
      const file = join(dir(), 'prepared', 'init.mp4');
      expect(sha(await rel(file))).toBe(started.controlPack.initSha256);
      const grey = decodeGrey(file);
      expect(grey.length).toBe(FRAMES * W * H);
      for (const [k, flight] of first.indexes.entries()) {
        const beauty = decodePng(new Uint8Array(await rel(first.packDir, 'beauty', pad(flight))));
        const luma = (i: number): number => 0.299 * beauty.data[i * 4]! + 0.587 * beauty.data[i * 4 + 1]! + 0.114 * beauty.data[i * 4 + 2]!;
        let [sa, sb, saa, sbb, sab] = [0, 0, 0, 0, 0];
        const n = W * H;
        for (let i = 0; i < n; i += 1) {
          const [a, b] = [luma(i), grey[k * n + i]!];
          sa += a; sb += b; saa += a * a; sbb += b * b; sab += a * b;
        }
        const r = (sab - (sa * sb) / n) / Math.sqrt((saa - (sa * sa) / n) * (sbb - (sb * sb) / n));
        expect(r).toBeGreaterThan(0.99); // H.264 at crf 10 keeps the picture: the frame is the beauty frame, not another
      }
    });

    it('sends a third upload and a graph whose sampler is fed the encoded frames and denoises by the share asked', () => {
      const wiring = started.dryWiring!;
      expect(wiring.prompts).toBe(1);
      expect(wiring.uploads).toHaveLength(3);
      expect(wiring.uploads.map((u) => u.name.split('.')[1]).sort()).toEqual(['mp4', 'mp4', 'png']);
      expect(wiring.inputs['initVideo']).toMatch(/^[0-9a-f]{16}\.mp4$/);
      expect(wiring.uploads.find((u) => u.name === wiring.inputs['initVideo'])!.name).not.toBe(wiring.inputs['video']);
      expect(wiring.inputs).toMatchObject({ denoise: 0.3, latentFrom: 'VAEEncode', length: FRAMES, shift: 8 });
      expect(Object.values(wiring.nodes).filter((c) => c === 'LoadVideo')).toHaveLength(2);
      expect(Object.values(wiring.nodes)).toContain('VAEEncode');
    });

    it('is still a run: five frames in, the gate read, the control and the reference as before', async () => {
      expect(started.gate.correlations).toHaveLength(FRAMES);
      expect(started.pass).toBe(true);
      expect(started.controlPack.controlSha256).toBe(first.controlSha256);
      expect(started.controlPack.refSha256).toBe(first.refSha256);
    });

    it('resumes a run that is the same and runs again when only the denoise changed', () => {
      expect(resumed.generation.status).toBe('resumed');
      expect(resumed.dryWiring!.prompts).toBe(0);
      expect(denoised.generation.status).toBe('ran');
      expect(denoised.dryWiring!.prompts).toBe(1);
      expect(denoised.dryWiring!.inputs['denoise']).toBe(0.4);
    });

    it('keys prepared.json on the beauty video, keeps the pack, and drops a video a later request does not want', async () => {
      const prep = join(dir(), 'prepared');
      const asked = { seed: 1, out: prep, frames: FRAMES, width: W, height: H, fps: 16, reuse: true };
      const same = await prepare({ ...asked, init: true });
      expect([same.reused, same.packReused, same.init, same.windows[0]!.initFile]).toEqual([true, true, true, join(prep, 'init.mp4')]);
      const without = await prepare(asked);
      expect([without.reused, without.packReused, without.init, without.windows[0]!.initFile]).toEqual([false, true, false, null]);
      await expect(stat(join(prep, 'init.mp4'))).rejects.toThrow();
      expect(without.controlSha256).toBe(first.controlSha256);
      const back = await prepare({ ...asked, init: true });
      expect([back.reused, back.packReused, back.windows[0]!.initSha256]).toEqual([false, true, started.controlPack.initSha256]);
    });
  });

  describe('the temporal diagnostic: a clip that is the right shapes one place late', () => {
    const dir = (): string => join(work, 'late');
    let late: NeuralReport;

    beforeAll(async () => {
      await cp(join(work, 'dry', 'prepared'), join(dir(), 'prepared'), { recursive: true });
      // frame k shows the pack's frame k + 1 (the last stays): the geometry is right and the time is not
      late = await runNeural({ ...options(dir()), reuse: true, dryFrames: (beauty) => [...beauty.slice(1), beauty[beauty.length - 1]!] });
    }, 600_000);

    it('reads every frame against the pack frames two places either side, and reaches the best of them at least as high as the frame\'s own', () => {
      for (const report of [run, late, mirroredRun]) {
        const t = report.gate.temporal!;
        expect(t.radius).toBe(2);
        expect(t.bestOffset).toHaveLength(FRAMES);
        expect(t.bestCorrelation).toHaveLength(FRAMES);
        for (let k = 0; k < FRAMES; k += 1) {
          expect(t.bestCorrelation[k]!).toBeGreaterThanOrEqual(report.gate.correlations[k]! - 0.001);
          expect(Math.abs(t.bestOffset[k]!)).toBeLessThanOrEqual(2);
        }
        expect(t.framesBestElsewhere).toBe(t.bestOffset.filter((o) => o !== 0).length);
        expect(Object.values(t.bestOffsets).reduce((a, b) => a + b, 0)).toBe(FRAMES);
        expect(t.failedFramesReachingTheBarElsewhere).toBeLessThanOrEqual(report.gate.failedFrames!);
      }
    });

    it('finds nothing to say about a clip that passes, and says what happened to one that is late: the frames best read one place on', () => {
      expect(run.gate.temporal!.failedFramesReachingTheBarElsewhere).toBe(0);
      expect(run.gate.temporal!.bestOffset.filter((o) => o === 0).length).toBeGreaterThanOrEqual(3);
      expect(late.pass).toBe(false);
      const t = late.gate.temporal!;
      expect(t.bestOffsets['1']).toBeGreaterThanOrEqual(2);
      expect(t.framesBestElsewhere).toBeGreaterThanOrEqual(2);
      expect(t.failedFramesReachingTheBarElsewhere).toBeGreaterThanOrEqual(1);
    });

    it('is the numbers of the report the command line prints one line about, only when the gate failed', async () => {
      const lines: string[] = [];
      await cp(join(dir(), 'frames'), join(work, 'late-frames'), { recursive: true }); // --frames-dir may not be the folder the command writes
      const code = await main(['--frames-dir', join(work, 'late-frames'), '--reuse', '--out', dir(), '--frames', String(FRAMES)], (l) => lines.push(l), () => undefined);
      expect(code).toBe(1);
      expect(lines.join('\n')).toMatch(/temporal diagnostic, not judged: \d of 5 frames correlate better with a pack frame up to 2 places away than with their own; \d of the \d frames under 0\.65 reach it/);
    });
  });

  describe('the edge strength and the bodies: two readings in the report, never judged', () => {
    it('reads the pack\'s own frames as exactly as hard as the render and every body kept, and a mirrored clip as neither', () => {
      const s = run.gate.strength!;
      expect(s.ratios).toHaveLength(FRAMES);
      expect(s.ratios.every((r) => r === 1)).toBe(true);
      expect([s.medianRatio, s.lowestRatio]).toEqual([1, 1]);
      const b = run.gate.bodies!;
      expect(b.minPx).toBe(BODY_MIN_PX);
      expect(b.seen).toBeGreaterThan(FRAMES);
      expect(b.kept / b.seen).toBeGreaterThan(0.9);
      expect(b.countPerFrame).toHaveLength(FRAMES);
      expect(b.keptPerFrame.every((k, i) => k <= b.countPerFrame[i]!)).toBe(true);
      const m = mirroredRun.gate.strength!;
      // a mirrored picture keeps the edges of a body that is its own mirror image, so this is a comparison with the pack's own frames, not a fixed share
      expect(m.medianRatio).toBeLessThan(0.75);
      expect(mirroredRun.gate.bodies!.seen).toBe(b.seen);
      expect(mirroredRun.gate.bodies!.kept).toBeLessThan(b.kept);
    });

    it('is printed as one line by the command line, only when the gate failed', async () => {
      const lines: string[] = [];
      await cp(join(work, 'mirrored', 'frames'), join(work, 'mirrored-frames'), { recursive: true });
      await cp(join(work, 'dry', 'prepared'), join(work, 'strength-fail', 'prepared'), { recursive: true });
      const code = await main(['--frames-dir', join(work, 'mirrored-frames'), '--reuse', '--out', join(work, 'strength-fail'), '--frames', String(FRAMES)], (l) => lines.push(l), () => undefined);
      expect(code).toBe(1);
      expect(lines.join('\n')).toMatch(/edge strength and bodies, not judged: along the geometry's edges the output's gradient is 0\.\d+ of the pack render's \(median; lowest 0\.\d+ at clip frame \d\); \d+ of \d+ bodies of 24 px or more keep half their outline or more/);
      const passing: string[] = [];
      await cp(join(work, 'dry', 'prepared'), join(work, 'strength-pass', 'prepared'), { recursive: true });
      expect(await main(['--dry', '--reuse', '--out', join(work, 'strength-pass'), '--frames', String(FRAMES)], (l) => passing.push(l), () => undefined)).toBe(0);
      expect(passing.join('\n')).not.toMatch(/edge strength and bodies/);
    });
  });

  describe('the sky: how much of the pack\'s sky is lit in the output, a reading in the report, never judged', () => {
    it('reads the frames the dry run answered with as it reads the pack\'s own render, with a share for every frame', () => {
      const sky = run.gate.sky!;
      expect(sky.shares).toHaveLength(FRAMES);
      expect(sky).toEqual(run.packOwn.sky);
      expect([sky.lumaOver, sky.overShare]).toEqual([DEFAULTS.shapeSkyLuma, DEFAULTS.shapeSkyShare]);
      expect(sky.framesRead).toBeGreaterThan(0);
      expect(sky.framesOver).toBeLessThanOrEqual(sky.framesRead);
      expect(sky.worstShare!).toBeGreaterThanOrEqual(sky.medianShare!);
      expect(sky.shares.some((v) => v === sky.worstShare)).toBe(true);
    });

    it('reads a clip of white frames as a lit sky in every frame, says so on the command line, and leaves the verdict to the correlation', async () => {
      const white = join(work, 'white-frames');
      await mkdir(white, { recursive: true });
      for (let k = 0; k < FRAMES; k += 1) await writeFile(join(white, pad(k)), encodePng({ width: W, height: H, data: new Uint8Array(W * H * 4).fill(255) }));
      await cp(join(work, 'dry', 'prepared'), join(work, 'sky-white', 'prepared'), { recursive: true });
      const lines: string[] = [];
      expect(await main(['--frames-dir', white, '--out', join(work, 'sky-white'), '--frames', String(FRAMES), '--reuse'], (l) => lines.push(l), () => undefined)).toBe(1);
      const report = JSON.parse(await readFile(join(work, 'sky-white', 'report.json'), 'utf8')) as NeuralReport;
      const sky = report.gate.sky!;
      expect([sky.medianShare, sky.worstShare]).toEqual([1, 1]);
      expect(sky.framesOver).toBe(sky.framesRead);
      expect(sky.shares.every((v) => v === null || v === 1)).toBe(true);
      expect(report.packOwn.sky).toEqual(run.packOwn.sky);
      expect(lines.join('\n')).toMatch(/sky, not judged: of the pixels the pack marks as sky, 1 are lit \(luma over 30\) at the median frame and 1 at the most \(flight frame \d+\); \d of \d frames have more than 0\.1 of them lit; the pack's own render: /);
    });
  });

  describe('the sampler flags (--sampler, --scheduler, --cfg, --shift): what the 5B\'s own template uses can be asked for', () => {
    it('sends them to the worker and records them, on a pack that is kept', async () => {
      const dir = join(work, 'uni');
      await cp(join(work, 'dry', 'prepared'), join(dir, 'prepared'), { recursive: true });
      const code = await main(['--dry', '--out', dir, '--frames', String(FRAMES), '--reuse', '--sampler', 'uni_pc', '--scheduler', 'simple', '--cfg', '5', '--shift', '8'], () => undefined, () => undefined);
      expect(code).toBe(0);
      const report = JSON.parse(await readFile(join(dir, 'report.json'), 'utf8')) as NeuralReport;
      expect(report.request).toMatchObject({ sampler: 'uni_pc', scheduler: 'simple', cfg: 5, shift: 8 });
      expect(report.dryWiring!.inputs).toMatchObject({ sampler: 'uni_pc', scheduler: 'simple', cfg: 5, shift: 8 });
      expect(report.request.negativePrompt).toBe(NEGATIVE_PROMPT);
    });
  });

  describe('the shape gate on controls made from the pack\'s own frames (one machine\'s readings are in the README)', () => {
    const verdict = (name: string) => gateShape(clips.get(name)!);
    const worst = (name: string) => Math.min(...correlations(name));
    const midMax = (name: string) => Math.max(...MID.map((k) => correlations(name)[k]!));

    it('passes the pack\'s own beauty frames and the same frames regraded (inverted, dimmed, grain): a restyle that keeps the geometry passes', () => {
      expect(verdict('own').status).toBe('PASS');
      expect(verdict('regrade').status).toBe('PASS');
      expect(worst('own')).toBeGreaterThan(TH + 0.02);
      expect(worst('regrade')).toBeGreaterThan(TH + 0.02);
    });

    it('passes the pictures that are the pack\'s answer and no restyle: the control video itself decoded, and the geometry\'s edges drawn (the gate cannot tell a copy from a restyle)', () => {
      expect(clips.get('control-video')!.frames).toHaveLength(FRAMES);
      expect(verdict('control-video').status).toBe('PASS');
      expect(verdict('geometry-edges').status).toBe('PASS');
      expect(worst('control-video')).toBeGreaterThan(TH + 0.02);
      expect(worst('geometry-edges')).toBeGreaterThan(worst('own'));
    });

    it('fails a different seed\'s frames: the right kind of picture, the wrong geometry', () => {
      expect(verdict('other-seed').status).toBe('FAIL');
      expect(midMax('other-seed')).toBeLessThan(TH - 0.3);
    });

    it('fails the geometry shifted by 12 pixels and the geometry mirrored', () => {
      expect(verdict('shift-12px').status).toBe('FAIL');
      expect(verdict('mirror').status).toBe('FAIL');
      expect(midMax('shift-12px')).toBeLessThan(TH); // every frame from the middle of the flight fails on its own
      expect(midMax('mirror')).toBeLessThan(TH - 0.3);
    });

    it('fails frames blurred to mush', () => {
      expect(verdict('mush').status).toBe('FAIL');
      expect(midMax('mush')).toBeLessThan(TH - 0.4);
    });

    it('reads a shift of 6 pixels below the unshifted frames and above the 12 pixel one, mid-flight: the score falls with the offset', () => {
      for (const k of MID) {
        const [own, s6, s12] = [correlations('own')[k]!, correlations('shift-6px')[k]!, correlations('shift-12px')[k]!];
        expect(own).toBeGreaterThan(s6);
        expect(s6).toBeGreaterThan(s12);
      }
    });
  });
});
