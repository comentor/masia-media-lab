import { describe, expect, it } from 'vitest';
import { gateLoudness } from '../src/gates/loudness.ts';
import { detectMinS, gateSilence } from '../src/gates/silence.ts';
import { DEFAULTS } from '../src/thresholds.ts';

describe('loudness', () => {
  it('passes the web norm: -14 LUFS, a true peak under -1 dBTP', () => {
    expect(gateLoudness({ integrated: -13.8, range: 7, truePeak: -1.6 }).status).toBe('PASS');
  });

  it('fails a true peak over the ceiling even when the level is right (AAC overshoot)', () => {
    const r = gateLoudness({ integrated: -14, range: 6, truePeak: -0.5 });
    expect(r.status).toBe('FAIL');
    expect(r.detail.join(' ')).toContain('true peak');
  });

  it('fails a film 11 LU under its voice: a bed at -28 LUFS', () => {
    expect(gateLoudness({ integrated: -28.4, range: 4, truePeak: -8 }).status).toBe('FAIL');
  });

  it('fails a loudness range over 12 LU', () => {
    expect(gateLoudness({ integrated: -14, range: 15.5, truePeak: -3 }).status).toBe('FAIL');
  });

  it('takes the target from the caller: a -16 LUFS explainer', () => {
    const l = { integrated: -16, range: 8, truePeak: -1.5 };
    expect(gateLoudness(l).status).toBe('PASS');
    expect(gateLoudness(l, { targetLufs: -23, toleranceLu: 1 }).status).toBe('FAIL');
  });

  it('calls digital silence a failure, not a pass', () => {
    expect(gateLoudness({ integrated: Number.NEGATIVE_INFINITY, range: 0, truePeak: Number.NEGATIVE_INFINITY }).status).toBe('FAIL');
  });

  it('fails when nothing was measured: a sound that was not measured is not a sound that passed', () => {
    const r = gateLoudness(null);
    expect(r.status).toBe('FAIL');
    expect(r.measured).toContain('could not be measured');
  });
});

describe('silence', () => {
  it('asks silencedetect for the shortest stretch any of its rules looks at: the opening is judged at 1 s, a gap at 2 s', () => {
    expect(detectMinS(DEFAULTS)).toBe(DEFAULTS.leadMaxS);
    expect(detectMinS({ ...DEFAULTS, silenceMinS: 0.5 })).toBe(0.5);
    expect(detectMinS({ ...DEFAULTS, leadMaxS: 0, silenceMinS: 0 })).toBeGreaterThan(0);
  });

  it('passes a sound with no hole', () => {
    expect(gateSilence([], 60).status).toBe('PASS');
  });

  it('fails a gap of 9.2 s between two pages (the German cut between its pages 7 and 8)', () => {
    const r = gateSilence([{ startS: 130.1, endS: 139.3 }], 268.5);
    expect(r.status).toBe('FAIL');
    expect(r.detail[0]).toContain('gap');
  });

  it('tolerates a pause shorter than two seconds, which silencedetect would not even report', () => {
    expect(gateSilence([{ startS: 10, endS: 11.5 }], 60).status).toBe('PASS');
  });

  it('fails a silent opening and a long silent ending', () => {
    expect(gateSilence([{ startS: 0, endS: 2.5 }], 60).status).toBe('FAIL');
    expect(gateSilence([{ startS: 50, endS: 60 }], 60).status).toBe('FAIL');
  });

  it('allows a short tail of silence', () => {
    expect(gateSilence([{ startS: 58, endS: 60 }], 60).status).toBe('PASS');
  });

  it('fails when the sound was not measured', () => {
    const r = gateSilence(null, null);
    expect(r.status).toBe('FAIL');
    expect(r.measured).toContain('could not be measured');
    expect(gateSilence(null, 60).status).toBe('FAIL');
  });

  it('fails when the length of the sound is not known, because a silent ending cannot then be told from a gap', () => {
    const r = gateSilence([], null);
    expect(r.status).toBe('FAIL');
    expect(r.measured).toContain('length of the sound is unknown');
  });
});
