/**
 * The keys of the model providers, in one place: which providers there are, where a key is read from, and the file that keeps the keys
 * saved from the editor's Keys panel.
 *
 *   read     the environment first (a variable that is set wins), then the keys file, then there is no key
 *   file     <config folder of the user>/masia-media-lab/keys.json: $XDG_CONFIG_HOME or ~/.config on macOS and Linux, %APPDATA% on
 *            Windows; MML_KEYS_FILE moves it (an absolute path). Never inside the project folder: such a path is refused, so a key
 *            cannot land in a package, in `.work/` or in git
 *   rights   written to a temporary file and renamed over the old one, so a reader never sees half of it. On macOS and Linux the
 *            folder 0700 and the file 0600, and a file found readable by others is set back to 0600 when it is read. On Windows the
 *            file's access list is cut to the user alone (icacls: no inherited entries, one for the user's security id) before the key
 *            is written into it, on every write; the folder keeps the rights of where it is (in %APPDATA%, the user's profile), and a
 *            file's rights are not checked again when it is read. A drive that keeps no access lists (FAT, exFAT) is refused
 *   values   never printed: an error names the variable, not the value, and what a page is told is the last four characters
 *
 * A key reaches a provider in the request that needs it, inside the process that makes the request. Nothing here puts a key into the
 * environment, a command line, a film, a record or a log.
 */
import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { chmod, mkdir, open, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, posix as posixPath, relative, resolve, win32 as winPath } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

export interface Provider {
  /** Short and lower-case: the id the page and the docs use. */
  readonly id: string;
  readonly name: string;
  /** The environment variable the code reads, and the name the keys file keeps the key under. */
  readonly env: string;
  /** What needs the key. */
  readonly usedBy: string;
}

/** Every provider a key is asked for. A neural adapter's `needsEnv` names one of these (a test in the neural package holds them to it). */
export const PROVIDERS: readonly Provider[] = [
  { id: 'anthropic', name: 'Anthropic', env: 'ANTHROPIC_API_KEY', usedBy: "The editor's prompt box through the API (without a key it uses a Claude Code sign-in), and the evals' api runner." },
  { id: 'replicate', name: 'Replicate', env: 'REPLICATE_API_TOKEN', usedBy: 'The neural adapter replicate (LTX-Video), in the neural pass and the bench.' },
  { id: 'runway', name: 'Runway', env: 'RUNWAY_API_KEY', usedBy: 'The neural adapter runway, in the neural pass and the bench.' },
  { id: 'topaz', name: 'Topaz', env: 'TOPAZ_API_KEY', usedBy: 'The neural adapter topaz (an upscale of a clip already made), in the neural pass and the bench.' },
];

export const KEY_NAMES: readonly string[] = PROVIDERS.map((p) => p.env);

/** A key that cannot be saved, a file that cannot be read, a path that is refused. The message never holds a key. */
export class KeyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'KeyError';
  }
}

/** The folder this repository is checked out in (the one with pnpm-workspace.yaml above this package). */
export const PROJECT_ROOT: string = (() => {
  const own = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  for (let at = own; ; ) {
    if (existsSync(join(at, 'pnpm-workspace.yaml'))) return at;
    const up = dirname(at);
    if (up === at) return resolve(own, '..');
    at = up;
  }
})();

const caseless = process.platform === 'win32' || process.platform === 'darwin';

/** Whether `path` is the project folder or anything under it. */
export function insideProject(path: string, root: string = PROJECT_ROOT): boolean {
  const a = caseless ? resolve(root).toLowerCase() : resolve(root);
  const b = caseless ? resolve(path).toLowerCase() : resolve(path);
  const rel = relative(a, b);
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

function outsideProject(path: string): string {
  if (insideProject(path)) {
    throw new KeyError(`The keys file may not be inside the project folder (${PROJECT_ROOT}): a key there can end up in a package, a record or git. Leave MML_KEYS_FILE unset, or point it outside.`);
  }
  return path;
}

/** Where the keys file is (see the top of this file). Throws when MML_KEYS_FILE is relative or points into the project. */
export function keysFile(env: Readonly<Record<string, string | undefined>> = process.env, platform: NodeJS.Platform = process.platform, home: string = homedir()): string {
  // the paths of the platform asked about; the project check only means something on the platform this runs on
  const path = platform === 'win32' ? winPath : posixPath;
  const checked = (file: string): string => (platform === process.platform ? outsideProject(file) : file);
  const chosen = env['MML_KEYS_FILE']?.trim();
  if (chosen) {
    if (!path.isAbsolute(chosen)) throw new KeyError('MML_KEYS_FILE is an absolute path to the keys file.');
    return checked(path.resolve(chosen));
  }
  const base = platform === 'win32' ? (env['APPDATA']?.trim() || path.join(home, 'AppData', 'Roaming')) : (env['XDG_CONFIG_HOME']?.trim() || path.join(home, '.config'));
  return checked(path.join(base, 'masia-media-lab', 'keys.json'));
}

/** The keys file's path as a person reads it: the home folder as `~`. */
export function shortPath(file: string, home: string = homedir()): string {
  const rel = relative(home, file);
  return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel) ? join('~', rel) : file;
}

const NAME = /^[A-Z_][A-Z0-9_]*$/;
/** Printable ASCII with no space: what every provider's key is, and nothing that could break a request header. */
const VALUE = /^[\x21-\x7e]{16,512}$/;

function knownName(name: string): string {
  if (!KEY_NAMES.includes(name)) {
    throw new KeyError(`${NAME.test(name) ? name : 'That'} is not a provider key: ${KEY_NAMES.join(', ')}.`);
  }
  return name;
}

const posix = process.platform !== 'win32';

/** The saved keys, by variable name. No file is no keys; a file that is not a keys file is an error that says so (and not what is in it). */
export async function readKeys(file: string): Promise<Record<string, string>> {
  let text: string;
  try {
    if (posix) {
      const info = await stat(file);
      if ((info.mode & 0o077) !== 0) await chmod(file, 0o600);
    }
    text = await readFile(file, 'utf8');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return {};
    throw new KeyError(`The keys file ${file} cannot be read (${(err as NodeJS.ErrnoException).code ?? 'error'}).`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    parsed = null;
  }
  const keys = (parsed as { keys?: unknown } | null)?.keys;
  if (!keys || typeof keys !== 'object' || Array.isArray(keys) || !Object.values(keys).every((v) => typeof v === 'string')) {
    throw new KeyError(`${file} is not a keys file (JSON with a "keys" object of strings): fix it or delete it, then save the keys again.`);
  }
  const out: Record<string, string> = {};
  for (const [name, value] of Object.entries(keys as Record<string, string>)) if (KEY_NAMES.includes(name) && VALUE.test(value)) out[name] = value;
  return out;
}

const run = promisify(execFile);
/** A Windows tool by its full path, so a program of the same name in the working folder or on PATH is never the one run. */
const system32 = (exe: string): string => winPath.join(process.env['SystemRoot'] ?? 'C:\\Windows', 'System32', exe);
/** What the Windows tools are run with: no variable of this process (a key set in the environment included), only where Windows is. */
const toolEnv = (): Record<string, string> => ({ SystemRoot: process.env['SystemRoot'] ?? 'C:\\Windows' });

let userSid: Promise<string> | undefined;
/** The security id of the user this process runs as (`S-1-5-21-…`), asked of whoami once. */
function currentUserSid(): Promise<string> {
  userSid ??= run(system32('whoami.exe'), ['/user', '/fo', 'csv', '/nh'], { windowsHide: true, env: toolEnv() }).then(({ stdout }) => {
    const sid = /"(S-1-[0-9-]+)"\s*$/m.exec(stdout)?.[1];
    if (!sid) throw new Error('whoami named no security id');
    return sid;
  });
  userSid.catch(() => (userSid = undefined));
  return userSid;
}

/** icacls on one file; a failure is told with what icacls said. */
async function icacls(file: string, args: string[]): Promise<void> {
  try {
    await run(system32('icacls.exe'), [file, ...args, '/q'], { windowsHide: true, env: toolEnv() });
  } catch (err) {
    const said = `${(err as { stdout?: string }).stdout ?? ''} ${(err as { stderr?: string }).stderr ?? ''}`.replace(/\s+/g, ' ').trim();
    throw new KeyError(`The keys file ${file} could not be made readable by your user alone, so it was not written: icacls ${args[0]} failed (${said || (err as Error).message}).`);
  }
}

/**
 * A file's access list in the security descriptor language, as icacls saves it: `D:` and its flags (P: protected, inherits
 * nothing), then one `(type;flags;rights;;;who)` an entry, `who` a security id or its short name (SY for SYSTEM, BA for the
 * Administrators group, WD for Everyone). `D:NO_ACCESS_CONTROL` on a drive that keeps no lists. The same in every language of Windows.
 */
export async function accessList(file: string): Promise<string> {
  const saved = `${file}.${randomBytes(4).toString('hex')}.acl`;
  try {
    await icacls(file, ['/save', saved]);
    const dacl = (await readFile(saved)).toString('utf16le').replace(/^\uFEFF/, '').split(/\r?\n/).find((line) => line.startsWith('D:'));
    if (!dacl) throw new KeyError(`icacls saved no access list for ${file}.`);
    return dacl;
  } finally {
    await rm(saved, { force: true });
  }
}

/** The entries of an access list (`D:PAI(A;;FA;;;SY)(…)`) as `[type, flags, rights, …, who]`. */
const entriesOf = (dacl: string): string[][] => [...dacl.matchAll(/\(([^()]*)\)/g)].map((m) => m[1]!.split(';'));

/** Whether an entry's `who` is the user of this security id (SDDL writes the computer's own administrator, id ending in -500, as LA). */
const isUser = (who: string | undefined, sid: string): boolean => who === sid || (who === 'LA' && sid.endsWith('-500'));

/** Whether an access list is the one this package sets: inherits nothing, one entry, full control, for this security id. */
function isUserAlone(dacl: string, sid: string): boolean {
  const flags = /^D:([A-Z]*)/.exec(dacl)?.[1] ?? '';
  const entries = entriesOf(dacl);
  return flags.includes('P') && entries.length === 1 && entries[0]!.length === 6 && entries[0]![0] === 'A' && entries[0]![1] === '' && entries[0]![2] === 'FA' && isUser(entries[0]![5], sid);
}

/**
 * Cuts a file's access list on Windows to the user alone, by security id (the same in every language): the file belongs to the
 * user (a file an elevated administrator makes belongs to the Administrators group), inherits nothing, and has one entry, full
 * control for the user; every other entry is removed, the file's own too: a new file in a folder that hands down nothing gets
 * SYSTEM and the Administrators group written on it, and icacls on some machines keeps the entries it stops inheriting as the
 * file's own. An administrator can still take the file over, as root can elsewhere. The list
 * is read back, and refused on a drive that keeps none (FAT, exFAT), where icacls answers as if it had worked.
 */
async function toUserAlone(file: string): Promise<void> {
  const sid = await currentUserSid();
  await icacls(file, ['/inheritance:r', '/grant:r', `*${sid}:(F)`]);
  await icacls(file, ['/setowner', `*${sid}`]);
  let dacl = await accessList(file);
  if (dacl === 'D:NO_ACCESS_CONTROL') {
    throw new KeyError(
      `The keys file ${file} is on a drive that keeps no access rights (FAT or exFAT): anyone on this computer could read it, so it was not written. Leave MML_KEYS_FILE unset, or point it at a folder on an NTFS drive.`,
    );
  }
  const others = [...new Set(entriesOf(dacl).map((e) => e[5]).filter((who): who is string => !!who && !isUser(who, sid)))];
  if (others.length > 0) {
    await icacls(file, ['/remove', ...others.map((who) => `*${who}`)]);
    dacl = await accessList(file);
  }
  if (!isUserAlone(dacl, sid)) {
    throw new KeyError(`The keys file ${file} could not be made readable by your user alone, so it was not written: its access list is ${dacl}, your security id ${sid}.`);
  }
}

/** A rename over a file someone has open fails on Windows (a reader of the keys, a virus scanner): tried again for about three seconds. */
async function renameOver(from: string, to: string): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    try {
      await rename(from, to);
      return;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code ?? '';
      if (posix || attempt >= 9 || !['EPERM', 'EACCES', 'EBUSY'].includes(code)) throw err;
      await new Promise((done) => setTimeout(done, 20 * 2 ** Math.min(attempt, 5)));
    }
  }
}

async function writeKeys(file: string, keys: Record<string, string>): Promise<void> {
  outsideProject(file);
  if (Object.keys(keys).length === 0) {
    await rm(file, { force: true, maxRetries: posix ? 0 : 5 });
    return;
  }
  const dir = dirname(file);
  await mkdir(dir, { recursive: true, mode: 0o700 });
  if (posix) await chmod(dir, 0o700);
  const body = `${JSON.stringify({ about: 'Provider keys of masia-media-lab, saved from the editor\'s Keys panel. An environment variable of the same name wins over this file.', keys }, null, 2)}\n`;
  const temp = `${file}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
  try {
    if (posix) {
      await writeFile(temp, body, { mode: 0o600, flag: 'wx' });
    } else {
      // made empty, cut to the user alone, and only then given the keys: the file never holds a key others may read
      await writeFile(temp, '', { flag: 'wx' });
      await toUserAlone(temp);
      const handle = await open(temp, 'r+');
      try {
        await handle.writeFile(body);
      } finally {
        await handle.close();
      }
    }
    // a rename within the folder keeps the temporary file's access list
    await renameOver(temp, file);
  } catch (err) {
    await rm(temp, { force: true });
    if (err instanceof KeyError) throw err;
    throw new KeyError(`The keys file ${file} cannot be written (${(err as NodeJS.ErrnoException).code ?? 'error'}).`);
  }
  if (posix) await chmod(file, 0o600);
}

/** Saves a provider's key (trimmed). Refuses a name that is not a provider's and a value that is not a key, without repeating the value. */
export async function saveKey(file: string, name: string, value: string): Promise<void> {
  outsideProject(file);
  knownName(name);
  const key = value.trim();
  if (!VALUE.test(key)) throw new KeyError(`A key is 16 to 512 printable characters with no spaces; the one given for ${name} is not, so it was not saved.`);
  const keys = await readKeys(file);
  keys[name] = key;
  await writeKeys(file, keys);
}

/** Deletes a saved key; the file goes with its last key. False when there was none to delete. */
export async function deleteKey(file: string, name: string): Promise<boolean> {
  outsideProject(file);
  knownName(name);
  const keys = await readKeys(file);
  if (!(name in keys)) return false;
  delete keys[name];
  await writeKeys(file, keys);
  return true;
}

export interface FoundKey {
  readonly value: string;
  readonly from: 'env' | 'file';
}

/**
 * The key under `name`: the environment's when it is set, else the saved one (for a provider's name only), else null. The file is
 * `keysFile(env)` unless one is given.
 */
export async function resolveKey(name: string, env: Readonly<Record<string, string | undefined>> = process.env, file?: string): Promise<FoundKey | null> {
  const fromEnv = env[name]?.trim();
  if (fromEnv) return { value: fromEnv, from: 'env' };
  if (!KEY_NAMES.includes(name)) return null;
  const saved = (await readKeys(file ?? keysFile(env)))[name];
  return saved ? { value: saved, from: 'file' } : null;
}

/** The last four characters, after four dots: all a page is ever shown of a key. */
export const maskOf = (value: string): string => `••••${value.slice(-4)}`;

export interface KeyStatus extends Provider {
  /** `env`: the environment has it (it wins); `file`: saved in the keys file; `unset`: neither. */
  readonly state: 'env' | 'file' | 'unset';
  /** The key in use, masked; null when there is none. */
  readonly mask: string | null;
  /** Whether the keys file holds one (under an environment variable that wins, it is kept but not used). */
  readonly saved: boolean;
}

/** The status of every provider, from the saved keys and the environment. */
export function statusOf(keys: Readonly<Record<string, string>>, env: Readonly<Record<string, string | undefined>> = process.env): KeyStatus[] {
  return PROVIDERS.map((p) => {
    const fromEnv = env[p.env]?.trim();
    const saved = keys[p.env];
    const used = fromEnv || saved;
    return { ...p, state: fromEnv ? 'env' : saved ? 'file' : 'unset', mask: used ? maskOf(used) : null, saved: saved !== undefined };
  });
}

export async function keyStatus(file: string, env: Readonly<Record<string, string | undefined>> = process.env): Promise<KeyStatus[]> {
  return statusOf(await readKeys(file), env);
}

/**
 * What to tell someone who ran a thing that needs keys there are none of, after "no key: ": the variables, and the places they can go.
 * A name that is not a provider's (a model plugged in from outside) is read from the environment only, and is told so.
 */
export function missingKeyHelp(names: readonly string[], file: string): string {
  const list = names.join(', ');
  if (!names.every((n) => KEY_NAMES.includes(n))) return `set ${list} in the environment`;
  const it = names.length === 1 ? 'it' : 'them';
  return `set ${list} in the environment, or save ${it} in the editor's Keys panel (pnpm dev, then ⋯ → Keys), which keeps ${it} in ${file}`;
}
