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

`studio_city_flight_set` is new in this repository (the production tools have no city layer) and is the tool for the 3D city layer (a `city` generator): seed, `fromS` (the flight second the layer starts at, from 0 up to `flightS`), `flightS` and the four timings of the fly-out. The published tools describe and check the layer; drawing it takes the unpublished `player/` and `city/` packages of the source repository. It previews first and applies with the preview's `planHash`, like `studio_frame_retime`. The preview and the applied answer both carry a `flight` object: the numbers after the change, where the layer's window ends in the flight (`toS`) and how long it holds the last view (`holdsLastViewS`). A layer that is not a city layer is refused `NOT_CITY`; a flight whose timings take more than half of it, and a `fromS` past the end of the flight, are `LAYER_ILLEGAL`; a negative `fromS` is `BAD_ARGS` that names `fromS`. One layer is one flight: after a scene split each half is its own layer, and a flight change made to one half moves the seam (the other half keeps flying the old flight). No tool adds a city layer: like every layer kind, that is `layerAdd`, which is an op and not a tool.

`src/neural.ts` holds four more tools, for a scene's neural pass ([`neural/`](../neural/README.md#a-pass-over-any-engines-pack)). They are not in `REGISTRY` yet, and the package does not export them: `NEURAL_TOOLS` is the list to add.
- `studio_neural_attach` starts a pass on a scene over a control pack. The pack is given as the id of one of the scene's `artifacts`, or as a whole artifact, which is then added.
- `studio_neural_run_add` adds one run's record. The record's shape status must agree with its frames under the bar.
- `studio_neural_pick` makes a run the pass's `pick` and a video layer of the scene, `neural-<pass>` over the whole scene unless told otherwise. Picking again points that layer at the new run. A run that failed the shape gate is refused unless `acceptFailed: true`.
- `studio_neural_get` reads the passes.

The three writes preview first and apply with the preview's `planHash`. The scene keeps `artifacts` and `neural` beside the fields the film's schema knows; the stores and the other tools leave them as they are. Their schemas are a copy of the neural package's contract, and `test/tools.neural.test.ts` fails to compile if the two differ.

Every write is conditional: `write(next, expectedVersion)` stores the film only if it is still at that version and throws
`StaleDraftError` otherwise, so two writers cannot overwrite each other. A database adapter implements `FilmStore` and runs
the same tools; `tools/test/film-store.test.ts` is the contract it has to keep.

The tools are the ones described in [`editor/`](../editor/), and the packages are versioned with
[changesets](../docs/releasing.md).
