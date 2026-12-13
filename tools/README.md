# @masia-media-lab/studio-tools

The studio tool catalogue: 19 typed tools that edit a [FilmSpec](../spec/) (split a scene, reorder, retime, park, place a
frame, attach a character, set the music bed, change the flight of a 3D city layer), and the `FilmStore` port they run on. The editor in this repository, its MCP
server and its prompt box all call these tools. So can your own agent, script or service.

```bash
npm install @masia-media-lab/studio-tools zod   # once the first release is out; until then, from a clone
```

Not on npm yet: the first release waits on the npm setup in [`docs/releasing.md`](../docs/releasing.md). `zod` 4 is a peer
dependency. Node 22 or newer.

```ts
import { emptyFilm } from '@masia-media-lab/spec';
import { MemoryStore, REGISTRY, callTool } from '@masia-media-lab/studio-tools';

const store = new MemoryStore(emptyFilm({ title: 'My film' }));
const { result, entry } = await callTool(REGISTRY, 'studio_scenes_get', {}, { store, actor: 'script' });
// result: { success: true, message: '...', ... }   entry: the change-log line for this call
```

## What is in it

| Import | What it gives you |
|---|---|
| `REGISTRY` | the 19 tools: name, description (at most 600 characters), zod `schema`, `write` flag, `run` |
| `callTool(registry, name, args, ctx)` | validates the arguments, runs the tool, turns every failure into a refusal (`success: false`, never a throw) and writes a change-log entry; when that entry cannot be stored the answer says so (and `outcome.logError` carries the reason) instead of the line vanishing |
| `defineTool`, `makeRegistry` | make your own tools with the same contract and the same refusals |
| `FilmStore` | the storage port: `read`, `write(next, expectedVersion)`, `watch`, `appendLog`, `readLog`, `reset`, `exists` |
| `MemoryStore` | the smallest implementation of the port, in memory |
| `@masia-media-lab/studio-tools/json-file-store` | `JsonFileStore`: a JSON file, a lock file that names its owner (`pid`, host, token): a lock is taken over when that process is gone, a lock whose owner cannot be judged (another machine, a half-written file) when it is 10 s old, a live writer's lock never, and a release deletes only a lock that still carries its own token (a busy answer such as Windows' EPERM / EBUSY / EACCES is waited out, and a lock still busy or undeletable after 4 s throws `StoreBusyError`), a change log beside it (Node only) |
| `@masia-media-lab/studio-tools/diff` | `diffJson`, `formatChange`: the structural diff the change log is made of |

Every write is conditional: `write(next, expectedVersion)` stores the film only if it is still at that version and throws
`StaleDraftError` otherwise, so two writers cannot overwrite each other. A database adapter implements `FilmStore` and runs
the same tools; `tools/test/film-store.test.ts` is the contract it has to keep.

The tools are the ones described in [`editor/`](../editor/), and the packages are versioned with
[changesets](../docs/releasing.md).
