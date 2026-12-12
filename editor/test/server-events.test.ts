import { readFile, writeFile } from 'node:fs/promises';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FilmSpec } from '@masia-media-lab/spec';
import type { FilmStore } from '@masia-media-lab/studio-tools';
import { createEditorServer, type EditorServer } from '../src/server';
import type { PromptRunner } from '../src/llm/runner';
import { bench, film, type Bench } from './helpers';

/**
 * What a page is told, and in what order: the state it starts from, the changes after it, and why a prompt run ended.
 * Ordering is made visible by holding one read of the film file back while the file moves on.
 */
let b: Bench;
let srv: EditorServer | undefined;
const open: Array<() => Promise<void>> = [];
beforeEach(async () => {
  b = await bench();
});
afterEach(async () => {
  for (const close of open.splice(0)) await close();
  await srv?.close();
  srv = undefined;
  await b.cleanup();
});

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
type Seen = Array<{ event: string; data: any }>;

/** Read an event stream in the background; `until` waits for what has been seen to satisfy a condition. */
function listen(response: Promise<Response>): { seen: Seen; until(done: (seen: Seen) => boolean): Promise<void> } {
  const seen: Seen = [];
  void (async () => {
    const res = await response;
    const reader = res.body!.getReader();
    open.push(async () => void (await reader.cancel().catch(() => undefined)));
    const decoder = new TextDecoder();
    let buffer = '';
    for (;;) {
      const { value, done } = await reader.read().catch(() => ({ value: undefined, done: true }));
      if (done || !value) return;
      buffer += decoder.decode(value, { stream: true });
      let cut: number;
      while ((cut = buffer.indexOf('\n\n')) >= 0) {
        const block = buffer.slice(0, cut);
        buffer = buffer.slice(cut + 2);
        const event = /^event: (.*)$/m.exec(block)?.[1];
        const data = /^data: (.*)$/m.exec(block)?.[1];
        if (event && data) seen.push({ event, data: JSON.parse(data) });
      }
    }
  })();
  return {
    seen,
    async until(done) {
      const deadline = Date.now() + 8000;
      while (!done(seen)) {
        if (Date.now() > deadline) throw new Error(`gave up waiting; saw ${JSON.stringify(seen.map((e) => e.event))}`);
        await sleep(10);
      }
    },
  };
}
const events = (port: number): Promise<Response> => fetch(`http://127.0.0.1:${port}/api/events`);
const versions = (seen: Seen): number[] => seen.filter((e) => e.event === 'spec').map((e) => (e.data as FilmSpec).draft.version);

/** A view of the store whose next read takes the film as it is, then waits for `release()` before it answers. */
function holdingStore(): { store: FilmStore; hold(): { taken: Promise<void>; release(): void } } {
  const store = Object.create(b.store) as FilmStore;
  let armed: { taken: () => void; until: Promise<void> } | null = null;
  store.read = async () => {
    const answer = await b.store.read();
    const mine = armed;
    armed = null;
    if (mine) {
      mine.taken();
      await mine.until;
    }
    return answer;
  };
  return {
    store,
    hold() {
      let taken!: () => void;
      let release!: () => void;
      const takenPromise = new Promise<void>((resolve) => (taken = resolve));
      const until = new Promise<void>((resolve) => (release = resolve));
      armed = { taken, until };
      return { taken: takenPromise, release };
    },
  };
}
const edit = async (title: string, from: number): Promise<void> => {
  const spec = (await b.store.read()).spec;
  await b.store.write({ ...spec, title, draft: { version: from + 1 } }, from);
};

describe('the state a page starts from', () => {
  it('is not older than a change that reached it while it was connecting', async () => {
    const held = holdingStore();
    srv = await createEditorServer({ store: held.store, agent: null });
    await sleep(150); // the file system's late news of the setup, if any, is over
    const read = held.hold();
    const page = listen(events(srv.port)); // not awaited: the server may answer only once it has read the film
    await read.taken; // the server has read the film (version 0) for this page, and is sitting on that answer
    await edit('changed while connecting', 0);
    await sleep(300); // long enough for the change to be published to everybody who is listening by now
    read.release();
    await page.until((seen) => seen.some((e) => e.event === 'log'));
    await sleep(100); // anything else the server was going to send this page
    const sent = versions(page.seen);
    expect(sent).toEqual([...sent].sort((a, c) => a - c)); // never backwards
    expect(sent.at(-1)).toBe(1);
    expect(page.seen.filter((e) => e.event === 'spec').at(-1)?.data.title).toBe('changed while connecting');
  });

  it('a page that connects while the file is unreadable is told so instead of being left hanging', async () => {
    const store = Object.create(b.store) as FilmStore;
    store.read = async () => {
      throw new Error('mid-replace');
    };
    srv = await createEditorServer({ store, agent: null, log: () => undefined });
    const res = await events(srv.port);
    expect(res.status).toBe(503);
    expect((await res.json()).error).toMatch(/cannot be read/);
  });
});

describe('changes after that', () => {
  it('reach a page in the order they happened, even when the read of an earlier one finishes last', async () => {
    const held = holdingStore();
    srv = await createEditorServer({ store: held.store, agent: null });
    const page = listen(events(srv.port));
    await page.until((seen) => seen.some((e) => e.event === 'log'));
    await edit('first', 0);
    await page.until((seen) => versions(seen).at(-1) === 1);
    const read = held.hold();
    await edit('second', 1);
    await read.taken; // the server has read the film for the second change, and is sitting on that answer
    await edit('third', 2);
    await sleep(300); // the third change is published meanwhile, as far as the server lets it
    read.release();
    await page.until((seen) => versions(seen).at(-1) === 3);
    await sleep(150); // anything the held read still had to say
    const sent = versions(page.seen);
    expect(sent).toEqual([...sent].sort((a, c) => a - c)); // never backwards
    expect(sent.at(-1)).toBe(3);
    expect(page.seen.filter((e) => e.event === 'spec').at(-1)?.data.title).toBe('third');
  });
});

describe('a prompt run that ends badly', () => {
  const runnerThat = (run: PromptRunner['run']): PromptRunner => ({ mode: 'cli', label: 'test runner', run });
  const prompt = async (): Promise<Record<string, unknown>> =>
    (await (await fetch(`http://127.0.0.1:${srv!.port}/api/prompt`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ prompt: 'do it' }) })).json()) as Record<string, unknown>;
  const runEvents = (seen: Seen): Array<{ type: string; message?: string; stopReason?: string }> => seen.filter((e) => e.event === 'run').map((e) => e.data);

  it('says the run failed (not that a log line is missing) when the runner throws, and lets go of the prompt box', async () => {
    srv = await createEditorServer({
      store: b.store,
      agent: null,
      runner: runnerThat(async () => {
        throw new Error('the model process died');
      }),
    });
    const page = listen(events(srv.port));
    await page.until((seen) => seen.some((e) => e.event === 'log'));
    expect((await prompt())['ok']).toBe(true);
    await page.until((seen) => runEvents(seen).some((e) => e.type === 'done'));
    const run = runEvents(page.seen);
    expect(run.find((e) => e.type === 'error')?.message).toBe('The run failed: the model process died');
    expect(run.filter((e) => e.type === 'done')).toEqual([expect.objectContaining({ stopReason: 'error' })]);
    expect((await prompt())['ok']).toBe(true); // not "a run is already in progress"
  });

  it('does not add a second "done" when the runner had already said it and then threw', async () => {
    srv = await createEditorServer({
      store: b.store,
      agent: null,
      runner: runnerThat(async ({ runId, onEvent }) => {
        onEvent({ type: 'done', runId, stopReason: 'end_turn', turns: 1, usage: { input: 0, output: 0 } });
        throw new Error('crashed while closing');
      }),
    });
    const page = listen(events(srv.port));
    await page.until((seen) => seen.some((e) => e.event === 'log'));
    await prompt();
    await page.until((seen) => runEvents(seen).some((e) => e.type === 'error'));
    await sleep(100);
    expect(runEvents(page.seen).filter((e) => e.type === 'done')).toHaveLength(1);
    expect(runEvents(page.seen).find((e) => e.type === 'error')?.message).toBe('The run failed: crashed while closing');
  });

  it('says the answer could not be saved when only the change log refused it, after a run that went fine', async () => {
    const store = Object.create(b.store) as FilmStore;
    let appended = 0;
    store.appendLog = async (entry) => {
      if (++appended === 2) throw new Error('locked by another writer');
      return b.store.appendLog(entry);
    };
    srv = await createEditorServer({
      store,
      agent: null,
      runner: runnerThat(async ({ runId, onEvent }) => {
        onEvent({ type: 'text', runId, delta: 'Done.' });
        onEvent({ type: 'done', runId, stopReason: 'end_turn', turns: 1, usage: { input: 0, output: 0 } });
      }),
    });
    const page = listen(events(srv.port));
    await page.until((seen) => seen.some((e) => e.event === 'log'));
    await prompt();
    await page.until((seen) => runEvents(seen).some((e) => e.type === 'error'));
    const run = runEvents(page.seen);
    expect(run.find((e) => e.type === 'error')?.message).toBe('The answer could not be saved to the change log: locked by another writer');
    expect(run.filter((e) => e.type === 'done')).toHaveLength(1);
  });
});

describe('a film file that cannot be read', () => {
  const fileErrors = (seen: Seen): Array<string | null> => seen.filter((e) => e.event === 'file-error').map((e) => e.data.message as string | null);

  it('keeps the last good film on the page, says what is wrong with the file, and says when it is readable again', async () => {
    const said: string[] = [];
    srv = await createEditorServer({ store: b.store, agent: null, log: (line) => void said.push(line) });
    const good = await readFile(b.store.path, 'utf8');
    const page = listen(events(srv.port));
    await page.until((seen) => seen.some((e) => e.event === 'log'));
    expect(fileErrors(page.seen)).toEqual([]);

    // someone saves the film by hand and leaves it half finished
    await writeFile(b.store.path, good.slice(0, good.length >> 1));
    await page.until((seen) => fileErrors(seen).length > 0);
    const [message] = fileErrors(page.seen);
    expect(message).toMatch(/JSON/i);
    expect(versions(page.seen)).toEqual([0]); // no new film was sent: the page still has the last good one
    expect(said).toHaveLength(1);
    expect(said[0]).toContain('film.json');
    expect(said[0]).toContain(message);

    // a page that opens while the file is broken is given the last good film and told about the file
    const late = listen(events(srv.port));
    await late.until((seen) => fileErrors(seen).length > 0 && seen.some((e) => e.event === 'log'));
    expect(late.seen.find((e) => e.event === 'spec')?.data).toMatchObject({ title: film().title });
    expect(fileErrors(late.seen)).toEqual([message]);

    // the file is fixed
    await writeFile(b.store.path, good);
    await page.until((seen) => fileErrors(seen).includes(null));
    await late.until((seen) => fileErrors(seen).includes(null));
    expect(fileErrors(page.seen)).toEqual([message, null]);
    expect(said).toHaveLength(2);
    expect(said[1]).toMatch(/can be read again/);
    expect(await b.version()).toBe(0);
  });

  it('does not call a file broken that turns readable on the second look, as a save under way does', async () => {
    const said: string[] = [];
    let failing = 0; // how many of the next reads fail
    let broken = false; // every read fails
    const store = Object.create(b.store) as FilmStore;
    store.read = async () => {
      if (broken || failing > 0) {
        failing = Math.max(0, failing - 1);
        throw new Error('half written');
      }
      return b.store.read();
    };
    srv = await createEditorServer({ store, agent: null, log: (line) => void said.push(line) });
    const page = listen(events(srv.port));
    await page.until((seen) => seen.some((e) => e.event === 'log'));
    await sleep(150); // the file system's late news of the setup, if any, is over

    failing = 1; // the first look at the next change fails, the second one reads the film
    await edit('saved by hand', 0);
    await page.until((seen) => versions(seen).at(-1) === 1);
    await sleep(100);
    expect(page.seen.find((e) => e.event === 'spec' && e.data.draft.version === 1)?.data.title).toBe('saved by hand');
    expect(fileErrors(page.seen)).toEqual([]);
    expect(said).toEqual([]);

    broken = true; // both looks fail: now the file is called broken
    await edit('saved again', 1);
    await page.until((seen) => fileErrors(seen).length > 0);
    expect(fileErrors(page.seen)).toEqual(['half written']);
    expect(said).toHaveLength(1);
    expect(versions(page.seen)).toEqual([0, 1]);
  });
});
