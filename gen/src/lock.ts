/**
 * One run at a time in a run directory: a lock file that names its owner (`{ pid, host, token, at }`), is taken over only when
 * that owner is gone, and is released only by the run whose token it still carries.
 *
 * The film store locks a film file the same way (`tools/src/json-file-store.ts`) under another policy: a write there holds its
 * lock for a moment and waits a few seconds for the one before it, where a run here holds its lock for as long as it runs and
 * is refused at once while another run is alive. The two stay separate on purpose: sharing them would make this package depend
 * on the published studio tools for a lock alone.
 */
import { randomUUID } from 'node:crypto';
import { hostname } from 'node:os';
import { link, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises';

/** Who holds a run directory: written into the lock file, so a release can tell its own lock from another's. */
export interface LockOwner {
  pid: number;
  host: string;
  token: string;
  at: string;
}

/** Another run holds the directory. Its log, its state and its cap belong to that run until it ends. */
export class RunnerBusy extends Error {
  readonly lockFile: string;
  readonly owner: LockOwner | undefined;
  constructor(lockFile: string, owner: LockOwner | undefined) {
    const who = owner ? `pid ${owner.pid}${owner.host ? ` on ${owner.host}` : ''}, since ${owner.at}` : 'its owner cannot be read';
    super(
      `${lockFile}: another run is using this directory (${who}). One run at a time keeps the log and the cap true; wait for it to end. ` +
        'If no run is alive any more, delete that file.',
    );
    this.name = 'RunnerBusy';
    this.lockFile = lockFile;
    this.owner = owner;
  }
}

/** What a file system answers for a file that is busy for a moment (Windows, while another process creates or deletes it). */
const BUSY_CODES: ReadonlySet<string> = new Set(['EPERM', 'EBUSY', 'EACCES']);
/** A lock file with no readable owner is a lock being written; one this old is a lock that was never finished. */
const UNFINISHED_MS = 5000;
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** Tokens of the locks this process holds right now: a lock that names this pid but none of these is a dead process's. */
const held = new Set<string>();

function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM'; // it exists, and is not ours to signal
  }
}

function parseOwner(text: string): LockOwner | undefined {
  try {
    const o = JSON.parse(text) as Partial<LockOwner> | null;
    if (o && typeof o === 'object' && Number.isInteger(o.pid) && typeof o.token === 'string') {
      return { pid: o.pid as number, host: typeof o.host === 'string' ? o.host : '', token: o.token, at: typeof o.at === 'string' ? o.at : '' };
    }
  } catch {
    /* not a lock this code wrote */
  }
  return undefined;
}

type Verdict = 'alive' | 'dead' | 'unfinished';

function judge(owner: LockOwner | undefined, ageMs: number): Verdict {
  if (!owner) return ageMs > UNFINISHED_MS ? 'dead' : 'unfinished';
  // Another machine's pid says nothing here, so its lock counts as alive until somebody deletes it.
  if (owner.host && owner.host !== hostname()) return 'alive';
  if (owner.pid === process.pid) return held.has(owner.token) ? 'alive' : 'dead'; // our pid, not our lock: a dead process's, pid reused
  return pidAlive(owner.pid) ? 'alive' : 'dead';
}

/**
 * Take the exclusive lock on a run directory: `file` is created with `wx` and holds `{ pid, host, token, at }`. A lock whose owner
 * is alive refuses with `RunnerBusy`; one whose owner is gone is taken over. The returned function releases the lock, and only
 * deletes the file while it still holds this call's token.
 */
export async function lockRunDir(file: string): Promise<() => Promise<void>> {
  const owner: LockOwner = { pid: process.pid, host: hostname(), token: randomUUID(), at: new Date().toISOString() };
  const body = `${JSON.stringify(owner)}\n`;
  held.add(owner.token);
  try {
    for (let tries = 0; ; tries++) {
      if (tries > 200) throw new RunnerBusy(file, undefined);
      try {
        await writeFile(file, body, { flag: 'wx' });
        break;
      } catch (err) {
        const code = (err as NodeJS.ErrnoException).code ?? '';
        if (BUSY_CODES.has(code)) {
          await sleep(15);
          continue;
        }
        if (code !== 'EEXIST') throw err;
      }
      let text: string;
      let ageMs: number;
      try {
        text = await readFile(file, 'utf8');
        ageMs = Date.now() - (await stat(file)).mtimeMs;
      } catch (err) {
        const code = (err as NodeJS.ErrnoException).code ?? '';
        if (code === 'ENOENT' || BUSY_CODES.has(code)) continue; // gone, or busy for a moment: ask again
        throw err;
      }
      const seen = parseOwner(text);
      const verdict = judge(seen, ageMs);
      if (verdict === 'alive') throw new RunnerBusy(file, seen);
      if (verdict === 'unfinished') {
        if (tries >= 20) throw new RunnerBusy(file, seen); // a writer that never finished: say so instead of waiting for ever
        await sleep(25);
        continue;
      }
      await takeOver(file, text);
    }
  } catch (err) {
    held.delete(owner.token);
    throw err;
  }
  return async () => {
    held.delete(owner.token);
    const text = await readFile(file, 'utf8').catch(() => undefined);
    if (text !== undefined && parseOwner(text)?.token === owner.token) await unlink(file).catch(() => undefined);
  };
}

/**
 * Remove the dead owner's lock that was judged as `judged`. The file is moved aside first and checked there: when two runs take
 * over the same dead lock, only one move finds it, and a move that caught a lock somebody created in between puts it back.
 */
async function takeOver(file: string, judged: string): Promise<void> {
  const aside = `${file}.${randomUUID()}.stale`;
  try {
    await rename(file, aside);
  } catch {
    return; // somebody else took it over first, or it is busy: the caller looks again
  }
  const moved = await readFile(aside, 'utf8').catch(() => undefined);
  if (moved === judged) {
    await unlink(aside).catch(() => undefined);
    return;
  }
  // not the lock that was judged: a run started in between, and its lock was moved. Give it back.
  try {
    await link(aside, file);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'EEXIST') await rename(aside, file).catch(() => undefined); // no hard links here
  }
  await unlink(aside).catch(() => undefined);
}
