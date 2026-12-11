import { describe, expect, it } from 'vitest';
import { RUNGS, rungFilter, selectRungs, twoPassArgs } from '../src/ladder.ts';

const master = (width: number, height: number, fps: number, hasAudio = false) => ({ width, height, fps, hasAudio });

describe('rung selection', () => {
  it('lists the three rungs of the ladder', () => {
    expect(RUNGS.map((r) => r.name)).toEqual(['540p30', '720p60', '1080p60']);
    expect(RUNGS.map((r) => [r.width, r.height, r.fps])).toEqual([
      [960, 540, 30],
      [1280, 720, 60],
      [1920, 1080, 60],
    ]);
  });

  it('cuts every rung from a 1080p60 master', () => {
    expect(selectRungs(master(1920, 1080, 60)).map((s) => s.skip)).toEqual([null, null, null]);
  });

  it('never goes up: a 720p30 master feeds only the 540p30 rung', () => {
    const sel = selectRungs(master(1280, 720, 30));
    expect(sel.map((s) => s.skip === null)).toEqual([true, false, false]);
    expect(sel[1]!.skip).toMatch(/needs 60/);
    expect(sel[2]!.skip).toMatch(/taller/);
  });

  it('a 720p60 master feeds 540p30 and 720p60', () => {
    expect(selectRungs(master(1280, 720, 60)).map((s) => s.skip === null)).toEqual([true, true, false]);
  });

  it('narrows by name and rejects an unknown one', () => {
    expect(selectRungs(master(1920, 1080, 60), ['720p60']).map((s) => s.rung.name)).toEqual(['720p60']);
    expect(() => selectRungs(master(1920, 1080, 60), ['4k'])).toThrow(/unknown rung/);
  });
});

describe('rung filter', () => {
  it('drops every other frame going from 60 to 30 fps, then scales', () => {
    expect(rungFilter(master(1920, 1080, 60), RUNGS[0]!)).toBe('framestep=2,scale=960:540:flags=lanczos');
  });
  it('only scales when the rate matches', () => {
    expect(rungFilter(master(1920, 1080, 60), RUNGS[1]!)).toBe('scale=1280:720:flags=lanczos');
  });
  it('is a pass-through for a master that is already the rung', () => {
    expect(rungFilter(master(1280, 720, 60), RUNGS[1]!)).toBe('null');
  });
  it('uses the fps filter when the rates are not a whole ratio', () => {
    expect(rungFilter(master(960, 540, 50), RUNGS[0]!)).toBe('fps=30');
  });
});

describe('two-pass arguments', () => {
  const rung = RUNGS[1]!;
  const { pass1, pass2 } = twoPassArgs({ input: 'm.mp4', output: 'o.mp4', master: master(1920, 1080, 60, true), rung, passLog: 'log' });

  it('runs the analysis pass without audio into a null output', () => {
    expect(pass1).toContain('-an');
    expect(pass1.slice(pass1.indexOf('-pass'), pass1.indexOf('-pass') + 2)).toEqual(['-pass', '1']);
    expect(pass1[pass1.length - 2]).toBe('null');
  });

  it('encodes the second pass with the rung bitrate, a 2 s GOP and the audio kept', () => {
    expect(pass2.slice(pass2.indexOf('-pass'), pass2.indexOf('-pass') + 2)).toEqual(['-pass', '2']);
    expect(pass2[pass2.indexOf('-b:v') + 1]).toBe('3900k');
    expect(pass2[pass2.indexOf('-maxrate') + 1]).toBe('5850k');
    expect(pass2[pass2.indexOf('-g') + 1]).toBe('120');
    expect(pass2).toContain('aac');
    expect(pass2[pass2.length - 1]).toBe('o.mp4');
    expect(pass2).toContain('+faststart');
  });

  it('shares every video setting between the passes (two-pass needs identical settings)', () => {
    const video = (a: string[]) => a.slice(0, a.indexOf('-pass'));
    expect(video(pass1)).toEqual(video(pass2));
  });

  it('drops audio when the master has none', () => {
    const r = twoPassArgs({ input: 'm.mp4', output: 'o.mp4', master: master(1920, 1080, 60), rung, passLog: 'log' });
    expect(r.pass2).toContain('-an');
    expect(r.pass2).not.toContain('aac');
  });
});
