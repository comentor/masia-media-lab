import { describe, expect, it } from 'vitest';
import { openCommand, shouldOpen } from '../src/open-browser';

describe('opening the page for a person who started the editor by hand', () => {
  it('opens it from a terminal', () => {
    expect(shouldOpen({}, true)).toBe(true);
  });

  it('does not open it in a pipe, in CI, or when asked not to', () => {
    expect(shouldOpen({}, false)).toBe(false);
    expect(shouldOpen({ CI: 'true' }, true)).toBe(false);
    expect(shouldOpen({ CI: '1' }, true)).toBe(false);
    expect(shouldOpen({ MML_NO_OPEN: '1' }, true)).toBe(false);
    expect(shouldOpen({ CI: '', MML_NO_OPEN: '0' }, true)).toBe(true);
  });

  it('uses the opener of the platform', () => {
    expect(openCommand('http://localhost:4310', 'win32')).toEqual({ command: 'cmd', args: ['/c', 'start', '""', 'http://localhost:4310'] });
    expect(openCommand('http://localhost:4310', 'darwin').command).toBe('open');
    expect(openCommand('http://localhost:4310', 'linux').command).toBe('xdg-open');
  });
});
