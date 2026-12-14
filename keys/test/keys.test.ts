import { mkdtemp, readFile, rm, stat, writeFile, chmod, mkdir, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  KeyError,
  PROJECT_ROOT,
  PROVIDERS,
  deleteKey,
  keyStatus,
  keysFile,
  maskOf,
  missingKeyHelp,
  readKeys,
  resolveKey,
  saveKey,
} from '../src/index.ts';

// made-up keys of the shape .gitleaks.toml lets through: no service ever issued them
const ANTHROPIC = 'recorded-anthropic-key-0001';
const REPLICATE = 'recorded-replicate-key-0002';

let dir: string;
let file: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'mml-keys-'));
  file = join(dir, 'config', 'masia-media-lab', 'keys.json');
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const posix = process.platform !== 'win32';

describe('the providers', () => {
  it('lists every provider once, by the environment variable its code reads', () => {
    expect(PROVIDERS.map((p) => p.env)).toEqual(['ANTHROPIC_API_KEY', 'REPLICATE_API_TOKEN', 'RUNWAY_API_KEY', 'TOPAZ_API_KEY']);
    expect(new Set(PROVIDERS.map((p) => p.id)).size).toBe(PROVIDERS.length);
    for (const p of PROVIDERS) expect(p.usedBy.length).toBeGreaterThan(0);
  });
});

describe('where the file is', () => {
  it('is the config folder of the user: XDG_CONFIG_HOME, else ~/.config, on macOS and Linux', () => {
    expect(keysFile({}, 'darwin', '/home/u')).toBe(join('/home/u', '.config', 'masia-media-lab', 'keys.json'));
    expect(keysFile({ XDG_CONFIG_HOME: '/x/conf' }, 'linux', '/home/u')).toBe(join('/x/conf', 'masia-media-lab', 'keys.json'));
  });

  it('is %APPDATA% on Windows', () => {
    expect(keysFile({ APPDATA: 'C:\\Users\\u\\AppData\\Roaming' }, 'win32', 'C:\\Users\\u')).toBe('C:\\Users\\u\\AppData\\Roaming\\masia-media-lab\\keys.json');
    expect(keysFile({}, 'win32', 'C:\\Users\\u')).toBe('C:\\Users\\u\\AppData\\Roaming\\masia-media-lab\\keys.json');
  });

  it('can be moved with MML_KEYS_FILE, to an absolute path only', () => {
    expect(keysFile({ MML_KEYS_FILE: '/tmp/k.json' }, 'linux', '/home/u')).toBe(resolve('/tmp/k.json'));
    expect(() => keysFile({ MML_KEYS_FILE: 'k.json' }, 'linux', '/home/u')).toThrow(/MML_KEYS_FILE is an absolute path/);
  });

  it('is never inside the project folder: not the root, not a package, not .work', async () => {
    for (const inside of [join(PROJECT_ROOT, 'keys.json'), join(PROJECT_ROOT, 'editor', '.work', 'keys.json'), join(PROJECT_ROOT, 'neural', 'k', 'keys.json')]) {
      expect(() => keysFile({ MML_KEYS_FILE: inside }, process.platform, '/home/u')).toThrow(/inside the project folder/);
      await expect(saveKey(inside, 'ANTHROPIC_API_KEY', ANTHROPIC)).rejects.toThrow(/inside the project folder/);
    }
    // the home folder of someone whose home is the project's parent is fine
    if (posix) expect(keysFile({}, process.platform, resolve(PROJECT_ROOT, '..'))).toBe(join(resolve(PROJECT_ROOT, '..'), '.config', 'masia-media-lab', 'keys.json'));
  });
});

describe('the store', () => {
  it('saves a key, reads it back, and keeps the file and its folder to the user alone (0600, 0700)', async () => {
    await saveKey(file, 'ANTHROPIC_API_KEY', `  ${ANTHROPIC}\n`);
    expect(await readKeys(file)).toEqual({ ANTHROPIC_API_KEY: ANTHROPIC });
    if (posix) {
      expect((await stat(file)).mode & 0o777).toBe(0o600);
      expect((await stat(join(dir, 'config', 'masia-media-lab'))).mode & 0o777).toBe(0o700);
    }
    // a second key and a replaced one; no temporary file is left beside it
    await saveKey(file, 'REPLICATE_API_TOKEN', REPLICATE);
    await saveKey(file, 'ANTHROPIC_API_KEY', `${ANTHROPIC}x`);
    expect(await readKeys(file)).toEqual({ ANTHROPIC_API_KEY: `${ANTHROPIC}x`, REPLICATE_API_TOKEN: REPLICATE });
    expect(await readdir(join(dir, 'config', 'masia-media-lab'))).toEqual(['keys.json']);
  });

  it('tightens a file someone made readable to others back to 0600 when it is read', async () => {
    if (!posix) return;
    await saveKey(file, 'ANTHROPIC_API_KEY', ANTHROPIC);
    await chmod(file, 0o644);
    await readKeys(file);
    expect((await stat(file)).mode & 0o777).toBe(0o600);
  });

  it('deletes a key, and the file with its last key', async () => {
    await saveKey(file, 'ANTHROPIC_API_KEY', ANTHROPIC);
    await saveKey(file, 'REPLICATE_API_TOKEN', REPLICATE);
    expect(await deleteKey(file, 'ANTHROPIC_API_KEY')).toBe(true);
    expect(await readFile(file, 'utf8')).not.toContain(ANTHROPIC);
    expect(await deleteKey(file, 'ANTHROPIC_API_KEY')).toBe(false);
    expect(await deleteKey(file, 'REPLICATE_API_TOKEN')).toBe(true);
    await expect(stat(file)).rejects.toThrow();
  });

  it('takes only the providers it knows, and a key of printable characters with no spaces; the refusal never repeats the value', async () => {
    await expect(saveKey(file, 'HOME', ANTHROPIC)).rejects.toThrow(/not a provider key: ANTHROPIC_API_KEY, REPLICATE_API_TOKEN, RUNWAY_API_KEY, TOPAZ_API_KEY/);
    for (const bad of ['short', `${ANTHROPIC} two`, `${ANTHROPIC}\u0000`, `${ANTHROPIC}\nX-Other: 1`, 'é'.repeat(20), 'x'.repeat(2000)]) {
      const err = await saveKey(file, 'ANTHROPIC_API_KEY', bad).then(() => null, (e: unknown) => e as Error);
      expect(err, JSON.stringify(bad)).toBeInstanceOf(KeyError);
      expect(err!.message).not.toContain(bad.trim().slice(0, 12));
    }
    await expect(stat(file)).rejects.toThrow();
  });

  it('says a damaged file is damaged without printing what is in it', async () => {
    await mkdir(join(dir, 'config', 'masia-media-lab'), { recursive: true });
    await writeFile(file, `{"keys":{"ANTHROPIC_API_KEY":"${ANTHROPIC}"`, { mode: 0o600 });
    const err = await readKeys(file).then(() => null, (e: unknown) => e as Error);
    expect(err?.message).toMatch(/is not a keys file.*fix it or delete it/);
    expect(err?.message).not.toContain(ANTHROPIC);
  });
});

describe('which key is used', () => {
  it('takes the environment first, then the file, then none', async () => {
    await saveKey(file, 'ANTHROPIC_API_KEY', ANTHROPIC);
    expect(await resolveKey('ANTHROPIC_API_KEY', { ANTHROPIC_API_KEY: 'recorded-anthropic-key-0009' }, file)).toEqual({ value: 'recorded-anthropic-key-0009', from: 'env' });
    expect(await resolveKey('ANTHROPIC_API_KEY', { ANTHROPIC_API_KEY: '  ' }, file)).toEqual({ value: ANTHROPIC, from: 'file' });
    expect(await resolveKey('ANTHROPIC_API_KEY', {}, file)).toEqual({ value: ANTHROPIC, from: 'file' });
    expect(await resolveKey('REPLICATE_API_TOKEN', {}, file)).toBeNull();
    // a name that is not a provider's is read from the environment only
    expect(await resolveKey('EXAMPLE_VIDEO_KEY', { EXAMPLE_VIDEO_KEY: 'recorded-example-key-0001' }, file)).toEqual({ value: 'recorded-example-key-0001', from: 'env' });
    expect(await resolveKey('EXAMPLE_VIDEO_KEY', {}, file)).toBeNull();
  });

  it('a missing file is no key, not a crash', async () => {
    expect(await resolveKey('ANTHROPIC_API_KEY', {}, join(dir, 'none.json'))).toBeNull();
  });
});

describe('what the page is told', () => {
  it('a status per provider: set, not set or from the environment, with the last four characters only', async () => {
    await saveKey(file, 'ANTHROPIC_API_KEY', ANTHROPIC);
    await saveKey(file, 'RUNWAY_API_KEY', 'recorded-runway-key-0003');
    const status = await keyStatus(file, { RUNWAY_API_KEY: 'recorded-runway-key-0777', TOPAZ_API_KEY: 'recorded-topaz-key-0004' });
    expect(status.map((s) => [s.id, s.state, s.mask, s.saved])).toEqual([
      ['anthropic', 'file', '••••0001', true],
      ['replicate', 'unset', null, false],
      ['runway', 'env', '••••0777', true],
      ['topaz', 'env', '••••0004', false],
    ]);
    const text = JSON.stringify(status);
    for (const v of [ANTHROPIC, 'recorded-runway-key-0003', 'recorded-runway-key-0777', 'recorded-topaz-key-0004']) expect(text).not.toContain(v);
  });

  it('masks to the last four characters', () => {
    expect(maskOf('recorded-topaz-key-0004')).toBe('••••0004');
  });

  it('says which key is missing and the two places to put it; a name that is not a provider\'s goes in the environment only', () => {
    expect(missingKeyHelp(['REPLICATE_API_TOKEN'], '/home/u/.config/masia-media-lab/keys.json')).toBe(
      "set REPLICATE_API_TOKEN in the environment, or save it in the editor's Keys panel (pnpm dev, then ⋯ → Keys), which keeps it in /home/u/.config/masia-media-lab/keys.json",
    );
    expect(missingKeyHelp(['EXAMPLE_VIDEO_KEY'], '/k.json')).toBe('set EXAMPLE_VIDEO_KEY in the environment');
  });
});
