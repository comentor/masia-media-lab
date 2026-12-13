import { describe, expect, it } from 'vitest';
import { cliOf, packOptions, wantedFrames } from '../src/control-run';

// The options every pack command shares are checked before a browser starts: a size that is NaN would otherwise reach the page
// as a canvas of no size, and a frame list with nothing in it would write an empty pack and say so as if it had worked.

const opts = (...argv: string[]) => cliOf(argv).opt;

describe('the frame size and the seed', () => {
  it('default to 1280x720 and seed 1, and take whole numbers', () => {
    expect(packOptions(opts())).toEqual({ seed: 1, width: 1280, height: 720 });
    expect(packOptions(opts('--width', '640', '--height', '360', '--seed', '7'))).toEqual({ seed: 7, width: 640, height: 360 });
  });

  it.each([
    ['--width', 'abc'],
    ['--width', ''],
    ['--width', ' '],
    ['--width', '0'],
    ['--width', '-640'],
    ['--width', '640.5'],
    ['--width', '99999'],
    ['--height', 'NaN'],
    ['--seed', 'x'],
    ['--seed', '-1'],
    ['--seed', '1.5'],
  ])('refuse %s %j, and say which option', (flag, value) => {
    expect(() => packOptions(opts(flag, value))).toThrow(new RegExp(`${flag} wants a whole number`));
  });
});

describe('the frames asked for', () => {
  const only = (value: string) => wantedFrames(opts('--only', value), 720);

  it('take a list, once each and in order, and skip an empty entry', () => {
    expect(only('9,3,9')).toEqual([3, 9]);
    expect(only('5,')).toEqual([5]);
    expect(only(' 7 , 8 ')).toEqual([7, 8]);
  });

  it.each(['', ' ', ',', ' , '])('refuse a list with no frame in it: %j', (value) => {
    expect(() => only(value)).toThrow(/--only wants frame indices/);
  });

  it.each(['a', '1.5', '-1', '0x10', '1e2'])('refuse an entry that is not a frame index: %j', (value) => {
    expect(() => only(value)).toThrow(/is not a frame index/);
  });

  it('refuse a frame past the end of the flight, and a range that is backwards or past it', () => {
    expect(() => only('720')).toThrow(/outside 0\.\.719/);
    expect(() => wantedFrames(opts('--frames', '5..2'), 720)).toThrow(/outside/);
    expect(() => wantedFrames(opts('--frames', '0..720'), 720)).toThrow(/outside/);
    expect(() => wantedFrames(opts('--frames', '3'), 720)).toThrow(/wants a\.\.b/);
    expect(wantedFrames(opts('--frames', '2..4'), 720)).toEqual([2, 3, 4]);
    expect(wantedFrames(opts(), 3)).toEqual([0, 1, 2]);
  });
});
