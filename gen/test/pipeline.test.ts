import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { anchoredClipStages, readReport, type AnchorSpec, type TakeSpec } from '../src/pipeline.ts';
import { decodePng, encodePng } from '../src/png.ts';
import { FakeProvider } from '../src/providers/fake.ts';
import { ridgeFrame, shiftRgba } from '../src/synthetic.ts';
import { StageFailed } from '../src/runner.ts';
import { main } from '../src/cli.ts';
import { cleanupTmp, openRunner, tmp } from './helpers.ts';

cleanupTmp();

const base = ridgeFrame({ width: 320, height: 180, seed: 3 });
const anchors: AnchorSpec[] = [0, 0.5, 1].map((at, i) => ({ name: `a${i}`, at, png: encodePng(shiftRgba(base, 6 * at)) }));
const take = (id: string, drift: number, extra: Partial<TakeSpec> = {}): TakeSpec => ({
  id, provider: 'fake', model: 'acme/clip', prompt: 'approach', params: { slide: 6, drift }, seed: 1, seconds: 5, ...extra,
});
const provider = () => new FakeProvider({ usdPerCall: 0, usdPerSecond: 0.1 });

describe('anchored clip pipeline', () => {
  it('scores every take against every anchor and names the one that kept its shapes', async () => {
    const runner = await openRunner(await tmp(), provider(), 5);
    const report = await runner.run(anchoredClipStages({ anchors, takes: [take('wander', 3), take('steady', 0), take('loose', 0.6)] }));
    expect(report.ok).toBe(true);
    expect(report.stages.map((s) => s.id)).toEqual(['anchors', 'take-wander', 'take-steady', 'take-loose', 'score']);

    const result = await readReport(runner);
    const by = Object.fromEntries(result.takes.map((t) => [t.take, t]));
    expect(result.best).toBe('steady');
    expect(by['steady']!.min).toBeGreaterThanOrEqual(90);
    expect(by['steady']!.verdict).toBe('aligned');
    expect(by['wander']!.verdict).not.toBe('aligned');
    expect(by['steady']!.min).toBeGreaterThan(by['loose']!.min);
    expect(by['loose']!.min).toBeGreaterThan(by['wander']!.min);
    expect(result.passing[0]).toBe('steady');
    expect(result.passing).not.toContain('wander');
    expect(by['steady']!.anchors.map((a) => a.anchor)).toEqual(['a0', 'a1', 'a2']);
    expect(by['steady']!.frames).toBe(10); // 5 s at 2 frames a second
  });

  it('sends the first and last anchor to the model and no more', async () => {
    const p = provider();
    const runner = await openRunner(await tmp(), p, 5);
    await runner.run(anchoredClipStages({ anchors, takes: [take('t', 0)] }));
    const sent = p.submitted[0]!;
    expect(Object.keys(sent.files).sort()).toEqual(['end_image', 'start_image']);
    expect(sent.files['start_image']!.sha256).toBe(runner.outputsOf('anchors')['a0']!.sha256);
    expect(sent.files['end_image']!.sha256).toBe(runner.outputsOf('anchors')['a2']!.sha256);
    expect(sent.params['duration']).toBe(5);
    expect(sent.outputSeconds).toBe(5);
  });

  it('draws an evidence sheet per take', async () => {
    const runner = await openRunner(await tmp(), provider(), 5);
    await runner.run(anchoredClipStages({ anchors, takes: [take('t', 0)] }));
    const art = runner.outputsOf('score')['sheet-t']!;
    const sheet = decodePng(await runner.cache.get(art.sha256));
    expect(sheet.width).toBeGreaterThan(3 * 200); // one column per anchor
    expect(sheet.height).toBeGreaterThan(2 * 100); // reference above, generated below
  });

  it('resumes: nothing runs twice, and a changed take re-runs only itself and, if its clip changed, the score', async () => {
    const dir = await tmp();
    const p = provider();
    const stages = (extra: Partial<TakeSpec> = {}) => anchoredClipStages({ anchors, takes: [take('a', 0), take('b', 0.6, extra)] });
    await (await openRunner(dir, p, 5)).run(stages());
    expect(p.submitted).toHaveLength(2);

    const same = await (await openRunner(dir, p, 5)).run(stages());
    expect(same.stages.every((s) => s.status === 'resumed')).toBe(true);
    expect(p.submitted).toHaveLength(2);

    // a new prompt is a new job, but this model returns the same bytes: the score has nothing new to look at
    const reworded = await (await openRunner(dir, p, 5)).run(stages({ prompt: 'approach, slower' }));
    expect(reworded.stages.map((s) => `${s.id}:${s.status}`)).toEqual(['anchors:resumed', 'take-a:resumed', 'take-b:ran', 'score:resumed']);
    expect(p.submitted).toHaveLength(3);

    // a take whose clip really changed is scored again
    const moved = await (await openRunner(dir, p, 5)).run(stages({ params: { slide: 6, drift: 1.5 } }));
    expect(moved.stages.map((s) => `${s.id}:${s.status}`)).toEqual(['anchors:resumed', 'take-a:resumed', 'take-b:ran', 'score:ran']);
    expect(p.submitted).toHaveLength(4);
  });

  it('re-runs everything after a new anchor picture', async () => {
    const dir = await tmp();
    const p = provider();
    await (await openRunner(dir, p, 5)).run(anchoredClipStages({ anchors, takes: [take('a', 0)] }));
    const moved = anchors.map((a, i) => (i === 0 ? { ...a, png: encodePng(shiftRgba(base, 2)) } : a));
    const report = await (await openRunner(dir, p, 5)).run(anchoredClipStages({ anchors: moved, takes: [take('a', 0)] }));
    expect(report.stages.map((s) => s.status)).toEqual(['ran', 'ran', 'ran']);
  });

  it('stops at the take the cap cannot afford and keeps the earlier ones', async () => {
    const dir = await tmp();
    const p = provider(); // $0.50 a take
    const stages = anchoredClipStages({ anchors, takes: [take('a', 0), take('b', 0, { seed: 2 }), take('c', 0, { seed: 3 })] });
    const err = await (await openRunner(dir, p, 1.2)).run(stages).catch((e: unknown) => e as StageFailed);
    expect(err).toBeInstanceOf(StageFailed);
    expect((err as StageFailed).stageId).toBe('take-c');
    expect(p.submitted).toHaveLength(2);
    const resumed = await (await openRunner(dir, p, 2)).run(stages);
    expect(resumed.stages.map((s) => s.status)).toEqual(['resumed', 'resumed', 'resumed', 'ran', 'ran']);
    expect(p.submitted).toHaveLength(3);
  });

  it('needs a start and an end, and unique names', () => {
    expect(() => anchoredClipStages({ anchors: [anchors[0]!], takes: [] })).toThrow(/start and an end/);
    expect(() => anchoredClipStages({ anchors: [anchors[0]!, { ...anchors[1]!, name: 'a0' }], takes: [] })).toThrow(/duplicate/);
  });
});

describe('command line', () => {
  const run = async (...argv: string[]) => {
    const out: string[] = [];
    const err: string[] = [];
    const code = await main(argv, { out: (l) => out.push(l), err: (l) => err.push(l) });
    return { code, out: out.join('\n'), err: err.join('\n') };
  };

  it('plans x10 slow motion', async () => {
    const r = await run('plan', '--source-fps', '24', '--frames', '25', '--target-fps', '24', '--duration', '10', '--rate', '0.1');
    expect(r.code).toBe(0);
    expect(r.out).toContain('240 output frames: 24 exact, 216 interpolated, 0 held at cuts');
    expect(r.out).toContain('24 source pairs');
    expect(r.out).toContain('a uniform x10 bake would miss 0 of 216');
  });

  it('plans through an eased clock and prints JSON on request', async () => {
    const r = await run('plan', '--source-fps', '24', '--frames', '97', '--target-fps', '60', '--duration', '6', '--rate', '0.1', '--switch', '3', '--ramp', '1', '--json');
    const plan = JSON.parse(r.out) as { frames: unknown[]; counts: Record<string, number> };
    expect(plan.frames).toHaveLength(360);
    expect(plan.counts['interp']).toBeGreaterThan(0);
  });

  it('scores two PNG files', async () => {
    const dir = await tmp();
    await writeFile(join(dir, 'a.png'), encodePng(base));
    await writeFile(join(dir, 'b.png'), encodePng(shiftRgba(base, 30)));
    const r = await run('score', join(dir, 'a.png'), join(dir, 'b.png'));
    expect(r.code).toBe(0);
    expect(JSON.parse(r.out).score).toBeLessThan(70);
  });

  it('walks the offline demo: a refusal at the cap, a resume, a score, a free rerun', async () => {
    const dir = await tmp();
    const r = await run('demo', '--dir', join(dir, 'demo'));
    expect(r.code).toBe(0);
    expect(r.out).toMatch(/failed\s+take-seedance/);
    expect(r.out).toContain('would cross the cap');
    expect(r.out).toMatch(/resumed\s+take-kling-std/);
    expect(r.out).toContain('best take: kling-std');
    expect(r.out.split('3. run again')[1]).toContain('run total $2.090');
    const log = JSON.parse(await readFile(join(dir, 'demo', 'generation-log.json'), 'utf8')) as { totalUsd: number; entries: unknown[] };
    expect(log.totalUsd).toBe(2.09);
    expect(log.entries).toHaveLength(3); // the refused job left nothing, the rerun made no job
  });

  it('runs the example spec as a dry run and respects --max-usd', async () => {
    const dir = await tmp();
    expect((await run('make-anchors', '--out', join(dir, 'anchors'))).code).toBe(0);
    await writeFile(join(dir, 'spec.json'), await readFile(new URL('../examples/anchored-clip.json', import.meta.url)));
    const ok = await run('run', join(dir, 'spec.json'), '--dir', join(dir, 'run'), '--max-usd', '5');
    expect(ok.code).toBe(0);
    expect(ok.out).toContain('dry run');
    expect(ok.out).toContain('best take:');
    const tight = await run('run', join(dir, 'spec.json'), '--dir', join(dir, 'tight'), '--max-usd', '0.5');
    expect(tight.code).toBe(1);
    expect(tight.err).toContain('cap');
  });

  it('refuses --live without a token instead of guessing', async () => {
    const saved = process.env['REPLICATE_API_TOKEN'];
    delete process.env['REPLICATE_API_TOKEN'];
    try {
      const dir = await tmp();
      await run('make-anchors', '--out', join(dir, 'anchors'));
      await writeFile(join(dir, 'spec.json'), await readFile(new URL('../examples/anchored-clip.json', import.meta.url)));
      const r = await run('run', join(dir, 'spec.json'), '--dir', join(dir, 'run'), '--live');
      expect(r.code).toBe(1);
      expect(r.err).toContain('REPLICATE_API_TOKEN');
    } finally {
      if (saved !== undefined) process.env['REPLICATE_API_TOKEN'] = saved;
    }
  });

  it('prints usage for an unknown command', async () => {
    const r = await run('frobnicate');
    expect(r.code).toBe(2);
    expect(r.out).toContain('mml-gen');
  });
});
