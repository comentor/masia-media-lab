import { describe, expect, it } from 'vitest';
import type { LogEntry } from '../src/film-store.ts';
import { MemoryStore } from '../src/memory-store.ts';
import { REGISTRY, callTool } from '../src/index.ts';
import { film } from './helpers';

/** A store whose change log cannot be written (disk full, the log file locked by something else); the film itself is fine. */
class LogBroken extends MemoryStore {
  override async appendLog(_entry: LogEntry): Promise<void> {
    throw new Error('ENOSPC: no space left on device');
  }
}

describe('callTool when the change log cannot be written', () => {
  const scene = film().scenes[0]!.id;

  it('keeps the change it made and says, in the answer, that the log line is missing', async () => {
    const store = new LogBroken(film());
    const outcome = await callTool(REGISTRY, 'studio_scene_set', { scene, title: 'Renamed' }, { store, actor: 'test' });
    expect(outcome.result.success).toBe(true);
    expect((await store.read()).spec.scenes[0]!.title).toBe('Renamed');
    expect(outcome.logError).toMatch(/ENOSPC/);
    expect(outcome.result.message).toMatch(/change log/i);
    expect(outcome.result.message).toMatch(/ENOSPC/);
  });

  it('says nothing extra when the log was written', async () => {
    const store = new MemoryStore(film());
    const outcome = await callTool(REGISTRY, 'studio_scene_set', { scene, title: 'Renamed' }, { store, actor: 'test' });
    expect(outcome.result.success).toBe(true);
    expect(outcome.logError).toBeUndefined();
    expect(outcome.result.message).not.toMatch(/change log/i);
    expect(await store.readLog()).toHaveLength(1);
  });
});
