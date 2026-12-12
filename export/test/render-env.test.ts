import { describe, expect, it } from 'vitest';
import { REQUIRE_RENDER, renderReady } from './render-env.ts';

describe('whether a render test may skip', () => {
  it('runs when nothing is missing, with or without the CI variable', () => {
    expect(renderReady(null, {})).toBe(true);
    expect(renderReady(null, { [REQUIRE_RENDER]: '1' })).toBe(true);
  });

  it('skips when something is missing and the variable is not set, so a clone without a browser still runs the other tests', () => {
    expect(renderReady('ffmpeg and ffprobe are not both on the PATH', {})).toBe(false);
    expect(renderReady('Chromium does not start (nope)', { [REQUIRE_RENDER]: '' })).toBe(false);
  });

  it('fails, saying what is missing, when the variable is set', () => {
    expect(() => renderReady('ffmpeg and ffprobe are not both on the PATH', { [REQUIRE_RENDER]: '1' })).toThrow(
      /MML_REQUIRE_RENDER is set.*may not skip.*ffmpeg and ffprobe are not both on the PATH/,
    );
  });
});
