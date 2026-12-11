import { describe, expect, it } from 'vitest';
import { fastRanges, frameAt, planRetime, RETIME, sourceAt, videoTimeOf, type RetimeOptions } from '../scripts/demo-retime';
import type { Mark } from '../scripts/demo-shared';

const options: RetimeOptions = { speed: 3, readSeconds: () => 2, holdSeconds: 3, introSeconds: 2, maxSeconds: 1000 };
const total = (pieces: Array<{ out: number }>): number => pieces.reduce((sum, p) => sum + p.out, 0);

describe('retiming the recording', () => {
  it('holds a tool call that is followed too quickly by the next one', () => {
    const marks: Mark[] = [
      { kind: 'entry', t: 10, chars: 80 },
      { kind: 'entry', t: 10.5, chars: 80 },
      { kind: 'end', t: 11 },
    ];
    const { pieces } = planRetime(marks, options);
    expect(pieces).toEqual([
      { from: 10, to: 10.5, out: 2 },
      { from: 10.5, to: 11, out: 2 },
    ]);
  });

  it('plays a long wait for the model faster, after the time needed to read the last call', () => {
    const marks: Mark[] = [
      { kind: 'entry', t: 0, chars: 10 },
      { kind: 'entry', t: 11, chars: 10 },
      { kind: 'end', t: 12 },
    ];
    const { pieces } = planRetime(marks, options);
    expect(pieces[0]).toEqual({ from: 0, to: 2, out: 2 });
    expect(pieces[1]).toEqual({ from: 2, to: 11, out: 3 });
    expect(fastRanges(pieces)).toEqual([[2, 5]]);
  });

  it('shows the model thinking (a sent prompt up to its first call) at the faster speed, and typing as it happened', () => {
    const marks: Mark[] = [
      { kind: 'type', t: 0, prompt: 1 },
      { kind: 'sent', t: 2.5, prompt: 1 },
      { kind: 'entry', t: 8.5, chars: 10 },
      { kind: 'end', t: 10.5 },
    ];
    const { pieces } = planRetime(marks, options);
    expect(pieces[0]).toEqual({ from: 0, to: 2.5, out: 2.5 });
    expect(pieces[1]).toEqual({ from: 2.5, to: 8.5, out: 2 });
  });

  it('plays the preview running as it happened, and holds the result of a prompt before it', () => {
    const marks: Mark[] = [
      { kind: 'done', t: 0, prompt: 3 },
      { kind: 'play', t: 4 },
      { kind: 'end', t: 9 },
    ];
    const { pieces } = planRetime(marks, options);
    expect(pieces[0]).toEqual({ from: 0, to: 3, out: 3 });
    expect(pieces[1]).toEqual({ from: 3, to: 4, out: 1 });
    expect(pieces[2]).toEqual({ from: 4, to: 9, out: 5 });
    expect(fastRanges(pieces)).toEqual([]);
  });

  it('squeezes the reading time until the video fits, and says by how much', () => {
    const marks: Mark[] = Array.from({ length: 30 }, (_, i) => ({ kind: 'entry' as const, t: i, chars: 10 }));
    marks.push({ kind: 'end', t: 30 });
    const roomy = planRetime(marks, { ...options, maxSeconds: 1000 });
    const tight = planRetime(marks, { ...options, maxSeconds: 40 });
    expect(roomy.squeeze).toBe(1);
    expect(tight.squeeze).toBeLessThan(1);
    expect(tight.seconds).toBeLessThan(roomy.seconds);
    expect(tight.seconds).toBeCloseTo(total(tight.pieces), 9);
  });

  it('maps video time back to recorded time, holding the last picture of a held piece', () => {
    const pieces = [
      { from: 10, to: 10.5, out: 2 },
      { from: 10.5, to: 19.5, out: 3 },
    ];
    expect(sourceAt(pieces, 0)).toBe(10);
    expect(sourceAt(pieces, 0.25)).toBeCloseTo(10.25, 9);
    expect(sourceAt(pieces, 1.9)).toBe(10.5);
    expect(sourceAt(pieces, 3.5)).toBeCloseTo(10.5 + (1.5 / 3) * 9, 9);
    expect(videoTimeOf(pieces, 10.25)).toBeCloseTo(0.25, 9);
    expect(videoTimeOf(pieces, 15)).toBeCloseTo(2 + (4.5 / 9) * 3, 9);
  });

  it('finds the picture that was on screen at a recorded time', () => {
    const times = [0, 0.4, 0.9, 3.2];
    expect(frameAt(times, -1)).toBe(0);
    expect(frameAt(times, 0.4)).toBe(1);
    expect(frameAt(times, 1)).toBe(2);
    expect(frameAt(times, 99)).toBe(3);
  });

  it('keeps the shipped settings inside the 60 to 90 second brief', () => {
    expect(RETIME.maxSeconds).toBeLessThanOrEqual(90);
    expect(RETIME.speed).toBeGreaterThanOrEqual(2);
    expect(RETIME.speed).toBeLessThanOrEqual(4);
  });
});
