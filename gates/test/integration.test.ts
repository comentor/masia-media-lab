/**
 * The gates on real files: each fixture carries one flaw (or none) and the CLI's own code path measures it.
 * Needs ffmpeg and ffprobe on the PATH (or FFMPEG / FFPROBE); nothing else.
 */
import { spawnSync } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { check, run, type GateId } from '../src/cli.ts';
import { probe } from '../src/ffmpeg.ts';
import type { GateResult } from '../src/types.ts';
import { buildFixtures, FPS, type Fixtures } from './fixtures.ts';

let fx: Fixtures;
beforeAll(async () => {
  fx = await buildFixtures();
}, 240_000);
afterAll(async () => {
  await fx?.cleanup();
});

async function capture(argv: string[]): Promise<{ code: number; out: string; err: string }> {
  const out: string[] = [];
  const err: string[] = [];
  const code = await run(argv, (l) => out.push(l), (l) => err.push(l));
  return { code, out: out.join('\n'), err: err.join('\n') };
}

async function gate(file: string, id: GateId, opts: Parameters<typeof check>[1] = {}): Promise<GateResult> {
  const { results } = await check(file, { ...opts, only: [id] });
  return results[0]!;
}

describe('a clean film', () => {
  it('passes every gate that can be measured, and skips the ones that need a second file', async () => {
    const { results } = await check(fx.path.good, { expectFps: FPS, expectDurationS: 6 });
    const byId = Object.fromEntries(results.map((r) => [r.id, r]));
    for (const id of ['media', 'cadence', 'black-frozen', 'loudness', 'silence', 'flicker']) {
      expect(byId[id]!.status, `${id}: ${byId[id]!.measured} ${byId[id]!.detail.join('; ')}`).toBe('PASS');
    }
    expect(byId.seam!.status).toBe('SKIP');
    expect(byId.sidecar!.status).toBe('SKIP');
  });

  it('reads the loudness of a sine at -11 dBFS as about -14 LUFS', async () => {
    const r = await gate(fx.path.good, 'loudness');
    expect(r.data.integratedLufs as number).toBeGreaterThan(-14.5);
    expect(r.data.integratedLufs as number).toBeLessThan(-13.5);
  });
});

describe('a film that does not say how long its sound is', () => {
  const both = ['loudness', 'silence'] as const;

  it('is built as claimed: no length in the container or in the sound, only zeros in the mp4', async () => {
    for (const name of ['noLength', 'noLengthGap', 'noLengthTail', 'noLengthLoud', 'zeroLength'] as const) {
      const info = await probe(fx.path[name]);
      expect(info.audio, name).not.toBeNull();
      expect(info.audio!.durationS, name).toBeNull();
      expect(info.durationS, name).toBeNull();
    }
  });

  it.each(['noLength', 'zeroLength'] as const)('measures the sound of %s instead of skipping, and passes it when it is fine', async (name) => {
    const { results } = await check(fx.path[name], { only: [...both] });
    for (const r of results) expect(r.status, `${r.id}: ${r.measured} ${r.detail.join('; ')}`).toBe('PASS');
    expect(results.find((r) => r.id === 'loudness')!.data.integratedLufs as number).toBeGreaterThan(-14.5);
    expect(results.find((r) => r.id === 'silence')!.data.quietStretches).toBe(0);
  });

  it('fails a hole in the sound the same way it fails one in a file that has a length', async () => {
    const r = await gate(fx.path.noLengthGap, 'silence');
    expect(r.status).toBe('FAIL');
    expect(r.detail.join(' ')).toMatch(/gap 0:02\.\d - 0:05\.\d/);
  });

  it('fails a silent ending, which needs the length of the sound to be told from a gap', async () => {
    const r = await gate(fx.path.noLengthTail, 'silence');
    expect(r.status).toBe('FAIL');
    expect(r.detail.join(' ')).toMatch(/silent ending: 0:02\.\d - 0:0[56]\.\d/);
  });

  it('fails a sound that is too loud', async () => {
    const r = await gate(fx.path.noLengthLoud, 'loudness');
    expect(r.status).toBe('FAIL');
    expect(r.data.integratedLufs as number).toBeGreaterThan(-10);
  });

  it('does not let the run pass with those gates skipped: a bad sound exits 1, a good one exits 0 even under --strict', async () => {
    expect((await capture(['check', fx.path.noLengthGap, '--only', 'loudness,silence'])).code).toBe(1);
    expect((await capture(['check', fx.path.noLengthLoud, '--only', 'loudness,silence'])).code).toBe(1);
    expect((await capture(['check', fx.path.noLength, '--only', 'loudness,silence', '--strict'])).code).toBe(0);
  });

  it('fails the media gate of a file that says its length is 0 s, as it does one that says nothing', async () => {
    for (const name of ['noLength', 'zeroLength'] as const) {
      const r = await gate(fx.path[name], 'media');
      expect(r.status, name).toBe('FAIL');
      expect(r.detail.join(' '), name).toContain('does not say its length');
    }
  });
});

describe('media', () => {
  it('fails a film promised at another rate or length', async () => {
    expect((await gate(fx.path.good, 'media', { expectFps: 60 })).status).toBe('FAIL');
    expect((await gate(fx.path.good, 'media', { expectDurationS: 268.5 })).status).toBe('FAIL');
    expect((await gate(fx.path.good, 'media', { expectWidth: 1920, expectHeight: 1080 })).status).toBe('FAIL');
  });
});

describe('cadence', () => {
  it('fails a 24 fps picture on a 30 fps grid: a repeat every fifth frame', async () => {
    const r = await gate(fx.path.judder, 'cadence');
    expect(r.status).toBe('FAIL');
    expect(r.data.repeated as number).toBeGreaterThan(20);
  });

  it('sees a single repeated frame and tolerates it', async () => {
    const r = await gate(fx.path.dup, 'cadence');
    expect(r.data.repeated as number).toBeGreaterThanOrEqual(1);
    expect(r.status).toBe('PASS');
  });
});

describe('black and frozen', () => {
  it('fails half a second of black', async () => {
    const r = await gate(fx.path.black, 'black-frozen');
    expect(r.status).toBe('FAIL');
    expect(r.detail[0]).toMatch(/^black 0:02\./);
  });

  it('fails a picture that stops for four seconds, and lets a declared hold through', async () => {
    expect((await gate(fx.path.frozen, 'black-frozen')).status).toBe('FAIL');
    expect((await gate(fx.path.frozen, 'black-frozen', { hold: [[2.5, 7.5]] })).status).toBe('PASS');
  });
});

describe('loudness and silence', () => {
  it('fails a clip at full scale', async () => {
    const r = await gate(fx.path.loud, 'loudness');
    expect(r.status).toBe('FAIL');
    expect(r.detail.join(' ')).toContain('true peak');
  });

  it('fails a silent opening of 1.5 s, which is under the length of a gap but over the 1 s the sound may take to begin', async () => {
    const r = await gate(fx.path.silentLead, 'silence');
    expect(r.status).toBe('FAIL');
    expect(r.detail[0]).toMatch(/^silent opening: 0:00\.0 - 0:01\./);
  });

  it('fails a three second hole in the sound', async () => {
    const r = await gate(fx.path.gap, 'silence');
    expect(r.status).toBe('FAIL');
    expect(r.detail[0]).toMatch(/^gap 0:02/);
  });
});

describe('a file that cannot be vouched for', () => {
  it('fails a one-frame mp4 instead of passing it', async () => {
    const r = await capture(['check', fx.path.oneFrame, '--no-sound']);
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/media\s+FAIL/);
  });

  it('fails a sidecar file that holds null, which is not the same as giving no sidecar', async () => {
    const file = join(fx.dir, 'null.cues.json');
    await writeFile(file, 'null');
    const r = await gate(fx.path.good, 'sidecar', { sidecar: file });
    expect(r.status).toBe('FAIL');
  });
});

describe('--hold', () => {
  it.each(['1.2.3-4', '1-2.3.4', '1..2-3', '-', '1-'])('refuses %s instead of turning it into NaN', async (hold) => {
    const r = await capture(['check', fx.path.good, '--hold', hold]);
    expect(r.code).toBe(2);
    expect(r.err).toMatch(/--hold wants a-b pairs/);
  });

  it('still takes decimals and several pairs', async () => {
    const r = await capture(['check', fx.path.good, '--only', 'black-frozen', '--hold', '2.5-7.5, 8-9.25']);
    expect(r.code).toBe(0);
  });
});

describe('flicker', () => {
  it('fails a 12 Hz pulse of the whole picture', async () => {
    const r = await gate(fx.path.flicker, 'flicker');
    expect(r.status).toBe('FAIL');
    expect(r.data.strongestHz as number).toBeGreaterThan(11);
    expect(r.data.strongestHz as number).toBeLessThan(13);
  });
});

describe('seam', () => {
  it('passes a scene that starts on the last frame of the one before, with difference 0', async () => {
    const r = await gate(fx.path.seamCont, 'seam', { prev: fx.path.seamA });
    expect(r.status).toBe('PASS');
    expect(r.data.worstMaxAbs).toBe(0);
  });

  it('passes the same seam under --seam-exact, the lossless frames being identical', async () => {
    const r = await capture(['check', fx.path.seamCont, '--only', 'seam', '--prev', fx.path.seamA, '--seam-exact', '--json']);
    expect(r.code).toBe(0);
    expect((JSON.parse(r.out) as { gates: Array<{ data: { worstBigShare: number } }> }).gates[0]!.data.worstBigShare).toBe(0);
    expect((await capture(['check', fx.path.seamJump, '--only', 'seam', '--prev', fx.path.seamA, '--seam-exact'])).code).toBe(1);
  });

  it('fails a scene that starts on another picture', async () => {
    const r = await gate(fx.path.seamJump, 'seam', { prev: fx.path.seamA });
    expect(r.status).toBe('FAIL');
  });

  it('judges a cut inside one file', async () => {
    expect((await gate(fx.path.inCont, 'seam', { seams: ['3'] })).status).toBe('PASS');
    expect((await gate(fx.path.inJump, 'seam', { seams: ['3'] })).status).toBe('FAIL');
  });

  it('fails pictures of different sizes', async () => {
    expect((await gate(fx.path.goodHalf, 'seam', { prev: fx.path.seamA })).status).toBe('FAIL');
  });
});

describe('sidecar', () => {
  const sidecarFor = async (file: string, edit: (sc: ReturnType<typeof base>) => void = () => undefined): Promise<string> => {
    const info = await probe(file);
    const ms = Math.round((info.durationS ?? 0) * 1000);
    const sc = base(ms);
    edit(sc);
    const out = join(fx.dir, `sidecar-${Math.random().toString(36).slice(2)}.json`);
    await writeFile(out, JSON.stringify(sc));
    return out;
  };
  const base = (ms: number) => ({
    schema: 1,
    lang: 'en',
    durationMs: ms,
    pages: [
      { blockId: 'a', startMs: 0, pageMs: 2000, voiceMs: 1800, words: [{ text: 'one', startMs: 100, endMs: 500 }] },
      { blockId: 'b', startMs: 2000, pageMs: ms - 2000, voiceMs: 3000, words: [{ text: 'two', startMs: 100, endMs: 500 }] },
    ],
  });

  it('passes a sidecar that spans the film and a rendition that decimates it', async () => {
    const sidecar = await sidecarFor(fx.path.good);
    const r = await gate(fx.path.good, 'sidecar', { sidecar, rungs: [fx.path.goodHalf] });
    expect(r.status, r.detail.join('; ')).toBe('PASS');
  });

  it('fails a sidecar whose words overlap', async () => {
    const sidecar = await sidecarFor(fx.path.good, (sc) => {
      sc.pages[0]!.words = [
        { text: 'one', startMs: 100, endMs: 700 },
        { text: 'two', startMs: 600, endMs: 900 },
      ];
    });
    const r = await gate(fx.path.good, 'sidecar', { sidecar });
    expect(r.status).toBe('FAIL');
  });

  it('judges the cadence of each page on its own when a sidecar is given', async () => {
    const sidecar = await sidecarFor(fx.path.judder);
    const r = await gate(fx.path.judder, 'cadence', { sidecar });
    expect(r.status).toBe('FAIL');
    expect(r.detail.join(' ')).toContain('page 1');
  });
});

describe('the command line', () => {
  it('exits 0 and prints a table for a clean film', async () => {
    const r = await capture(['check', fx.path.good, '--expect-fps', '30', '--expect-duration', '6']);
    expect(r.code).toBe(0);
    expect(r.out).toContain('GATE');
    expect(r.out).toContain('cadence');
    expect(r.out).toMatch(/PASS {2}\(\d+ pass, 0 fail, 2 skipped\)/);
  });

  it('exits 1 for a film with a failing gate and says which', async () => {
    const r = await capture(['check', fx.path.judder]);
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/cadence\s+FAIL/);
  });

  it('turns a skipped gate into a failure with --strict', async () => {
    expect((await capture(['check', fx.path.good, '--strict'])).code).toBe(1);
  });

  it('prints JSON with every gate', async () => {
    const r = await capture(['check', fx.path.good, '--json']);
    const parsed = JSON.parse(r.out) as { status: string; gates: Array<{ id: string; status: string }> };
    expect(parsed.gates.map((g) => g.id)).toEqual(['media', 'cadence', 'black-frozen', 'loudness', 'silence', 'seam', 'flicker', 'sidecar']);
    expect(parsed.status).toBe('PASS');
  });

  it('exits 2 for a file that is not there and for a flag that is not known', async () => {
    expect((await capture(['check', join(fx.dir, 'missing.mp4')])).code).toBe(2);
    expect((await capture(['check', fx.path.good, '--nope'])).code).toBe(2);
    expect((await capture(['check', fx.path.good, '--expect-fps', 'fast'])).code).toBe(2);
  });

  it('runs from the bin launcher too', () => {
    const r = spawnSync(process.execPath, [join(import.meta.dirname, '..', 'bin', 'gates.mjs'), 'check', fx.path.good, '--only', 'media', '--json'], { encoding: 'utf8' });
    expect(r.status).toBe(0);
    expect((JSON.parse(r.stdout) as { gates: unknown[] }).gates).toHaveLength(1);
  });
});
