# Media editor (experimental)

A film is a JSON spec. This editor changes it the way the lore film was changed: a prompt goes to a model, the model calls
studio tools, each tool is one pure spec op, the result is written to the spec file, and the preview redraws.
In one real Claude Code session on the short film (6 turns, 9.7 s, $0.06) the model read two scenes, dry-ran a scene split,
applied it with the plan's hash and attached the character. The film stayed 29 400 ms and `validate` found 0 problems.
148 offline tests cover the 18 tools. The page is a working sketch, not a product.

![The page after that session: scene s04 cut into s04 and s05, Masia on s02, both calls in the change log](docs/editor.png)

## The loop

```mermaid
flowchart LR
  P["prompt box or MCP client"] --> M["model"]
  M -- "tool call" --> T["studio tool: validate args, check draft.version, plan"]
  T -- "pure op" --> S["@mml/spec"]
  S -- "atomic write, version + 1" --> F[("film.json + change log")]
  F -- "file watch, SSE" --> V["page: player, timeline, inspector, log"]
  T -- "answer or refusal" --> M
```

Two writers can share one file: the page, the prompt box and any number of MCP clients. Writes take a lock file, re-check
`draft.version` under it, and write through a temp file and a rename, so a stale edit is refused instead of overwriting.

## Run

```
pnpm install
pnpm --filter @mml/editor dev        # page at http://localhost:4310 (PORT to change it)
pnpm --filter @mml/editor build && pnpm --filter @mml/editor start   # the built page
```

The working film is `editor/.work/film.json` (git-ignored), seeded from `@mml/spec/examples/lore-short.json`: 4 scenes, 29.4 s,
procedural layers, no media files needed. `--spec <file>` or `MML_FILM_SPEC` picks another file; the page, the server and the MCP
server must point at the same one. The change log is `film.json.changelog.jsonl` beside it. "reset demo" restores the seed.

`--demo lore-12` (or `MML_EDITOR_DEMO=lore-12`) starts from the full film instead: 12 scenes, 4:28, one still each, working copy at
`editor/.work/lore-12/film.json`. Its twelve stills are copied to `editor/.work/lore-12/media/` and the copy points at them, because
the page serves media only from the film file's own folder. Give the MCP server the same flag (`"--demo", "lore-12"`) so it opens the same file.

The prompt box needs `ANTHROPIC_API_KEY` (in `editor/.env`, git-ignored, or exported); the model is `claude-opus-5-5`, override
with `MML_EDITOR_MODEL`. Without a key the box says how to set one and everything else works. The server binds to 127.0.0.1 only.

## MCP

`.mcp.json` at the repo root (Claude Code, or any MCP client that speaks stdio):

```json
{ "mcpServers": { "mml-editor": { "command": "node", "args": ["editor/bin/mcp.mjs"] } } }
```

Add `"--spec", "<path>"` to the args to edit another file. Start the page too and every call shows up live, tagged with the client's name.

## The tools

Same names as the production studio tools; input names follow the spec package's op arguments (`sceneId` is `scene`, `layerId` is `layer`).

| Group | Tools |
|---|---|
| read | `studio_scenes_get`, `studio_frame_scene_read` |
| scenes | `studio_scene_add`, `studio_scene_set`, `studio_scene_park`, `studio_scenes_order` |
| dry run, then apply with `planHash` | `studio_scene_split`, `studio_scenes_renumber`, `studio_scenes_relay` |
| pictures | `studio_frame_place`, `studio_frame_shelve`, `studio_frame_restore` |
| preview, then `apply: true` + `planHash` | `studio_frame_retime`, `studio_frame_scene_set` (camera), `studio_bed_set` |
| character | `studio_masia_attach`, `studio_masia_span`, `studio_masia_porthole` |

Every write takes an optional `expectedDraftVersion` and is refused if the film moved on. A `planHash` covers the tool, its
arguments, the plan and the whole film, so a preview is valid for exactly the film it was made on. A refused op is an answer
(`success: false`, a `code`, a sentence), never an exception. An op that changes nothing writes nothing and keeps the version.

## A real session

Claude Code 2.1, `claude -p` with only these tools allowed, on the short film:

```
> Scene s04 runs long. Cut it in two before its second sentence, call the second half "Landing",
> and put Masia on s02 in a porthole. Tell me the film length before and after.
studio_scenes_get       {"detail":true,"scenes":["s02","s04"]}
studio_scene_split      {"scene":"s04","beforeSentence":"s04.2","title":"Landing","expectedDraftVersion":0}
  -> dryRun: cut at 5083 ms in the silence 4933..5233 ms, 4 layers split, film stays 29.4 s, planHash dd50071a...
studio_scene_split      {... same arguments ..., "planHash":"dd50071a..."}
  -> draft 1: s04 5083 ms, new scene s05 2717 ms
studio_masia_attach     {"scene":"s02","porthole":true,"expectedDraftVersion":1}
  -> draft 2: Masia on s02 from 400 to 6967 ms
The film was 29,400 ms before and is still 29,400 ms after. ...
```

The result is the picture above. The editor's system prompt (`src/llm/system-prompt.ts`) was appended to Claude Code's own.

## Tests

`pnpm --filter @mml/editor test` runs 148 tests in 14 files in 1 to 19 s with no key, no network and no GPU: every tool (happy path,
dry run then apply, stale `expectedDraftVersion`, stale `planHash`), the same tools on the 12-scene film (268.484 s), the store's
lock and two-writer race, the MCP server over an in-memory transport, the model loop against a scripted client, the HTTP
server (SSE, media route, loopback guard), the `--demo` seeding, and the retiming plan of the demo video. `scripts/smoke-page.ts` drives the
built page in a real browser (manual check); `scripts/record-demo.ts` and `scripts/encode-demo.ts` make the video (see Demo).

## Honest limits

- The UI is experimental. The page edits titles, durations, pauses, order, parking, the character's span and shelving; layers,
  camera keys and the bed are edited by tools only. There is no undo button: the change log records, it does not revert.
- The in-page prompt box ran against a scripted model in tests, not against the live API (no key where this was built). The
  real-model run above went through Claude Code over MCP, not through the page.
- Tool inputs were written from the spec package's ops and the tool names, not copied from the production tools. Additions:
  `detail: true` on `studio_scenes_get` (sentence ids and text, layer ids; without it a model cannot name a sentence) and the
  preview-then-`apply` gate on retime, camera and bed.
- It edits a file, not a database: one film, one machine, no accounts. Media must sit next to the film file (served read-only from
  there); `--demo lore-12` copies the stills it needs. Only the film file's folder is served, so a film that points at media
  elsewhere previews with placeholders until the files are copied next to it.
- The preview is the real player at up to 960 px, without sound. Tool calls from the model run one at a time.

## Demo

[![Screen recording: three prompts to Claude Code, the change log fills with MCP tool calls while the scene list, timeline and preview update](docs/demo.webp)](docs/demo.mp4)

Three prompts to one Claude Code session over MCP on the 12-scene film (`--demo lore-12`): "Split the button scene before its second
sentence", "Move the Masia City scene to right after the button scenes and renumber the scenes", "Give scene 3 one more second and
keep the film under 4:30". Real cost: 8 tool calls (2 reads, 2 previews, 4 writes), 18.3 s of model time, $0.10 on
`claude-sonnet-5-5`; the film went from 4:28.484 to 4:29.484 and stayed under the limit.

The video is edited, not live: the 48 s recording is shown as 67 s. Waiting for the model is sped up 3x (the "waiting, sped up 3x"
badge), each tool call is held 2.4 to 5 s so it can be read, typing and the final playback run at real speed. The full file is
`docs/demo.mp4` (3 MB, 1440x900, no audio); the loop above is a 10 s cut of it. After `pnpm --filter @mml/editor build`, `pnpm --filter @mml/editor demo`
records and encodes it again (needs the `claude` CLI, Edge or another Chromium browser via `MML_BROWSER`, ffmpeg; spends about ten cents).
