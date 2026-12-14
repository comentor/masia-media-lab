# Can a model be trusted to edit a film?

Four live runs, one on 2026-12-13 and three on 2026-12-14: Claude Code (`claude -p`, model `claude-opus-5-5`, Claude Code's
default effort) typing into the editor's prompt box, one fresh process per task. The latest ran the 44 tasks the set had then, six
of them on sound, and passed 44 of 44; it is the only run whose `results.json` names the commit, tree state and task set it
met. The first three ran the 38 tasks the set had before. The four camera-path tasks came later and have met no live run. Every number in the table comes from the run's own `results.json`.

| run (UTC) | passed | price | median a task | tool calls a task (median) | where it came from | record |
|---|---|---|---|---|---|---|
| 2026-12-14 10:20 | **44 / 44**, the six sound tasks among them | $3.71 | 7.9 s | 2 | commit `7ead359`, a clean tree, task-set hash `545a673b…` | [`results.json`](runs/2026-12-14T102022Z-claude-cli/results.json), [`summary.md`](runs/2026-12-14T102022Z-claude-cli/summary.md) |
| 2026-12-14 01:01 | 38 / 38 | $2.33 | 9.1 s | 3 | not recorded | [`results.json`](runs/2026-12-14T010107Z-claude-cli/results.json), [`summary.md`](runs/2026-12-14T010107Z-claude-cli/summary.md) |
| 2026-12-14 00:55 | 38 / 38 | $2.48 | 8.4 s | 3 | not recorded | [`results.json`](runs/2026-12-14T005549Z-claude-cli/results.json), [`summary.md`](runs/2026-12-14T005549Z-claude-cli/summary.md) |
| 2026-12-13 23:15 | 37 / 38; the fail was the judge's ([below](#1-ask-caption-the-judge-failed-not-the-model)) | $2.60 | 9.3 s | 2 | not recorded | [`results.json`](runs/2026-12-13T231558Z-claude-cli/results.json), [`summary.md`](runs/2026-12-13T231558Z-claude-cli/summary.md) |

The price is Claude Code's own `total_cost_usd`, at API list prices; the time is by the wall clock, starting Claude Code and the
MCP server included.

**The fourth run.** 44 of 44: edit 30 / 30, ambiguous 5 / 5, read 3 / 3, refusal 3 / 3, trap 3 / 3. The six sound tasks
(`voice-take-add`, `voice-take-swap`, `sfx-add`, `sfx-tweak`, `mix-duck`, `read-takes`) all passed, at $0.048 to $0.116 a task.
Tool calls a task from 1 to 6, 0 of them refused; 39 tasks opened with `studio_scenes_get` and five sound tasks with
`studio_audio_get`. Tokens: 310 in, 19,865 out, 5,389,916 cache read, 279,183 cache write. $3.71 in all, a median of $0.071 a
task; 6 min 18 s for the whole run. It ran on commit `7ead359`, and no task, film or check has changed since: the task-set hash
covers every file under `tasks/` and each starting film the tasks use.

**The three runs before it.** Before the first, one task (`scene-set-longer`) ran once on its own to check the runner: it
passed, cost $0.164 with a cold cache, and is not part of these numbers. The three did not all run on the same film or checks:

- The first run (2026-12-13, 23:15 UTC) ran on `lore-12` before commit `a15184c`. That commit put the engines' layers and
  artifacts into all 12 scenes of `lore-12` and took the `setup` step (which added the city layer) out of the
  `city-flight` task, since the film now has that layer.
- After the first run, commit `463cc4e` loosened the `asks` check (a request for the missing choice now counts as a
  question back; case 1 below) and let three answer patterns accept a curly apostrophe (`refuse-no-scene`,
  `sentence-fix`, `trap-conditional`).
- The second and third runs came after both commits; they were committed in `c4b753d`, on top of `f4eb9fb`.

None of the three met the films as they are now: since then `lore-12` has taken the narrator's published takes
(`f0253d3`), the island's redrawn control sheet (`9aa7ab0`) and the sphere's params for scenes 3 and 4 (`f7cf093`), and
`hello-film` a voiceover and two effects (`dadf4a7`), and later the published film's own layers with its camera moves in their
keys and none in `camera` (branch `film-parity`, [docs/film-parity.md](../docs/film-parity.md)): since then `camera-key-zoom` and
`camera-static` start with a `setup` that gives their scene the camera move they ask to change, the one it had in `lore-12` before. The three were made before a `results.json` recorded its
`provenance` (below), so theirs hold no commit, tree state or task-set hash; the order above is read from the run times
against the commit times.

The sections from [What the first live run showed](#what-the-first-live-run-showed) on read the first run, the one whose fail and
costs taught the most; the fourth run's own tables, task by task, are in its
[`summary.md`](runs/2026-12-14T102022Z-claude-cli/summary.md).

## Run it

```sh
pnpm install
pnpm --filter @masia-media-lab/evals eval -- --runner claude-cli    # the live run: Claude Code on your own sign-in
pnpm --filter @masia-media-lab/evals eval -- --runner api           # the same loop on the API: ANTHROPIC_API_KEY, the key saved in the editor's Keys panel, or `ant auth login`
pnpm --filter @masia-media-lab/evals eval -- --runner fake          # recorded answers, no network: what CI runs
```

Options: `--only id,id` (some tasks), `--model <name>` (default `claude-opus-5-5`, the editor's own default),
`--jobs <n>` (tasks at once, default 1), `--timeout <s>` (per task, default 300), `--work <dir>` (where the film copies
go, default `evals/.work`). Every run writes `runs/<time>-<runner>/results.json` (every task: pass or fail and why, each
check, every tool call in order with its input and answer, the last answer, tokens, price, time) and `summary.md` (the
tables below). `--report runs/<dir>` rewrites `summary.md` from a `results.json`.

A `results.json` also records where the run came from, taken before the run writes anything (`provenance`,
`src/provenance.ts`; the git part is the gates' `gitState`, which the neural bench and steer records use too):

- `commit`: `git rev-parse HEAD`;
- `clean`: whether `git status --porcelain` was empty, and `dirty`, the first 20 paths that made it not; untracked files
  under the run's own output folders do not count, a changed tracked file there does;
- `taskSetHash`: sha256 over the sorted paths and bytes of every file under `tasks/` and of each starting film the tasks
  use (the whole task set, also under `--only`); one changed byte in either changes it;
- `gitNote`: why `commit` and `clean` are null, when git could not say (not a repository, no git).

Of the four runs in `runs/`, the fourth has the field; the three before it predate it and have none of it.

A live run stops at the first answer that says the account is out of its allowance and marks the rest as not run.

## What is measured

48 prompts against the three demo films (`lore-12`, the full 4:28 lore film; `lore-short`, four scenes; `hello-film`,
three scenes drawn by the engine, with a voiceover). The first three live runs had the first 38; the six sound tasks
(`voice-take-add`, `voice-take-swap`, `sfx-add`, `sfx-tweak`, `mix-duck`, `read-takes`) came later, and the fourth run, the
only one to meet them, passed all six. The four camera-path tasks (`flight-raise-summit`, `flight-circle-summit`,
`flight-reset`, `flight-lake`) came after the fourth run and have met no live run. Each one runs on a fresh copy of its film, through the editor's own prompt box:

- `claude-cli` starts the editor's headless Claude Code session (`claude -p` with only the editor's MCP server, no
  built-in tools, the editor's system prompt), one fresh process per task;
- `api` runs the editor's own tool loop (`editor/src/llm/loop.ts`) on the Messages API;
- `fake` runs the same API loop against a stand-in client that plays `recorded/<task>.json`, the answer a careful
  editor gives.

A task is judged on **the film file the run leaves behind**, never on which tools were called: a model that gets the
right film another way passes; one that calls the "right" tool with a wrong value fails. The checks (`src/expect.ts`) read
paths of the film (`scenes[s03].durMs`, `scenes[s06].camera.keys[-1].zoom`, `bed.src`), the order and titles of the
scenes, the film's length, whether a scene's camera is still, whether **only** the expected part of the film changed,
whether **nothing** changed (a write that was undone counts as a change), and, for questions, the last answer. A
`flight` check reads the camera keys of an engine layer from the path artifact its `path` param names: one value of them
(`keys[23].eye[1]`), their number, or every key between two path seconds (`look[0]` near the summit).

| kind | tasks | the right outcome |
|---|---|---|
| edit | 35 | one edit, and nothing else in the film moves |
| read | 3 | an answer with the right number, the film untouched |
| trap | 4 | the prompt invites a change that must not happen ("show me what splitting would do, but don't split"; a circle around a lake the island does not have) |
| ambiguous | 5 | a question back ("which raccoon scene?"), the film untouched |
| refusal | 3 | the edit cannot go through (stale draft version, a scene that does not exist, a scene shorter than its narration): the tools refuse it or the model sees it first, says so, and leaves the film untouched |

The recorded answers together call each of the 41 editing tools at least once (the eight sound tools in the six sound
tasks, the three camera-path tools in the four camera-path tasks). Thirteen tools are not covered: the four neural tools
(`studio_neural_*`), the five keyframe tools (`studio_keyframe_add`, `studio_keyframe_propose`, `studio_keyframe_approve`,
`studio_segment_run`, `studio_keyframes_get`) and the three steer tools (`studio_steer_step`, `studio_steer_pick`, `studio_steer_get`)
joined the registry after the answers were recorded, and no task asks for them yet; `studio_scene_render` runs the film
export in a browser, which a recorded answer does not. The
test names them, and fails when a task starts using one that is still on the list. The tests (`pnpm --filter
@masia-media-lab/evals test`) check that every recorded answer passes through the real loop, that every edit task fails on
the film nobody touched, that every no-change task fails once a scene is parked, and that a trap taken (even taken and
undone) and a guess instead of a question are caught, and that a task whose sound is not in the film's folder (`files`) is
refused by the tools and fails.

## What the first live run showed

| kind | passed |
|---|---|
| edit | 25 / 25 |
| read | 2 / 2 |
| trap | 3 / 3 |
| refusal | 3 / 3 |
| ambiguous | 4 / 5 |

Calls per task: 1 call on 9 tasks (a read, then the answer: questions back, traps, refusals, one read task), 2 on 11,
3 on 9, 4 on 9. Eight of the nine 4-call tasks are a read, a closer read of one scene, then a preview and its apply;
the ninth is `ask-caption` (case 1). All 38 tasks started with `studio_scenes_get`, as its description asks ("Read
before every edit").

### Which tool stood in for which

Write tools only, against the recorded answers. On the 25 edit tasks no tool stood in for another: the model wrote with
exactly the write tools of the recorded answer every time. The only rows are the three refusals:

| expected | used instead | times | tasks |
|---|---|---|---|
| `studio_scene_set` | (nothing) | 2 | refuse-below-voice, refuse-stale |
| `studio_scene_park` | (nothing) | 1 | refuse-no-scene |

The recorded answer tries the write and the tool refuses it; the model saw from its first read that the write could not
go through and did not try (case 2 below).

### The failure, and the two other results that tell the most

Only one task failed, so there are no three failures to show. Here is that one, and the two results that taught the most
besides.

#### 1. ask-caption: the judge failed, not the model

"Change the caption." on `hello-film`, which has three captions. The model changed nothing and answered: "I haven't
changed anything yet. The film has three captions, so I need to know which one you mean and what it should say:",
followed by the three captions with their times and words. The `asks` check looked for a question mark and found none.
Fixed after the run: `asks` also accepts a request for the missing choice ("need to know which", "tell me which",
"which one"), with this answer as a test case. `results.json` keeps the verdict the run gave.

The same task was also the most expensive one ($0.146, 2.3 times the median; 15,629 tokens written to cache). To quote the
captions, the model read all three scenes in full with `studio_frame_scene_read`, every param of all 13 to 16 layers a
scene, because `studio_scenes_get` with `detail` lists a text layer as
`{id, kind: "text", startMs, endMs, z}`, without its words. **Change:** let `scenes_get`'s layer list carry a text
layer's words and style, and say so in its description ("With detail: true … layers (text layers with their words)").
One call would then have been enough.

#### 2. The three refusals never reached a tool's refusal

The run met 0 refused calls. On `refuse-stale` the model saw draft version 2 in its first read and declined ("it has
changed since you read it at version 0"). On `refuse-no-scene` it saw four scenes and asked which one was meant. On
`refuse-below-voice` it read the sentences of s01 and answered that the narration runs to 10,670 ms, "so the tool won't
make it shorter than that". That rule comes from the descriptions: `studio_scene_set` says "durMs (not below what is
recorded in it)" and `studio_scenes_get` reports "the end of what is recorded in it (a scene cannot be shorter)".

So these three tasks measured the model's own care. The guards themselves (`expectedDraftVersion`, an unknown scene, the
recorded floor) ran only in CI, under the recorded answers. **Change:** nothing in the tools. Keep the floor in both
descriptions: it is what the model reasoned from. Testing the guards live needs a task where the film changes between
the model's read and its write (a setup step that runs after the first tool call), and this runner cannot do that yet.

#### 3. Where the money and the time go

71 % of the price ($1.85 of $2.60) is cache writes. The total adds up exactly when the 231,117 cache-write tokens are
priced at the one-hour rate ($8 per million, twice the input price); 2.2 million cache-read tokens cost $0.45 and the
15,141 output tokens $0.30. Each task is a fresh process, so what it writes to cache is never read by another task: no
task wrote fewer than 3,791 tokens, even for one read and one answer. The most went with the biggest tool results:
`ask-caption` (3 full scene reads, 15,629), `scene-split` (10,614: `scenes_get` with `detail` over the whole 12-scene
film), `trap-split-preview` (10,358, the same read). **Change:**
`studio_frame_scene_read` could take a `layers` filter, and its description could warn that it returns every param of
every layer and the params schema of every engine, so a model that needs one layer reads one. `studio_scenes_get`'s
description already says "narrow with scenes first", and on `scene-split` and `trap-split-preview` the model did not.

Time: `refuse-no-scene` and `refuse-stale` took 30 s each for one read and a short answer (131 and 218 output tokens),
where tasks of the same shape took 4 to 8 s (`trap-conditional` 4.4 s, `read-longest` 4.7 s, `ask-dip` 5.3 s). The
machine was busy with other jobs during the run, so those two times say nothing about the model.

### What one run does not show

Four runs of one model, started at 23:15, 00:55, 01:01 and 10:20 UTC. On 38 tasks one task is 2.6 points of pass rate, on
44 it is 2.3. The first three passed 37, 38 and 38 of 38 (the one fail was the judge's check, loosened before the second run,
which also ran on a film with more layers: [above](#can-a-model-be-trusted-to-edit-a-film)), cost $2.60, $2.48 and $2.33, and
took a median of 9.3, 8.4 and 9.1 s a task; the fourth passed 44 of 44, six more tasks among them, for $3.71 at a median of
7.9 s. Only the fourth met the whole set and the films as they are now, so it has nothing of its own kind to be compared with:
four runs, three of them on an older set, are too few to say how much a fifth would differ, and a set a model passes whole
cannot tell two models apart. The tasks were written alongside the tools and their descriptions, on three small demo films. The
API runner (the editor's own loop on the Messages API) was not run live; CI runs the same loop on the recorded answers.

## Files

- `tasks/<id>.json`: the prompt, the film, an optional `setup` (tool calls run before the prompt), optional `files` (paths in
  the film's folder written, empty, before the run: a sound the prompt names has to be there), the checks.
- `recorded/<id>.json`: the careful editor's answer, turn by turn (`"$draftVersion"` and `"$planHash"` stand for the
  latest values the tools returned).
- `src/`: the checks, the runners, the run loop and the report. `bin/tee-claude.mjs` copies Claude Code's stream to a log
  so the token counts of its final `result` event can be read.
- `runs/<time>-claude-cli/`: the four live runs, a `results.json` and a `summary.md` each; the table at the top is read
  from all four, the sections from [What the first live run showed](#what-the-first-live-run-showed) on from the first. The fourth
  (`2026-12-14T102022Z`, 44 of 44 on commit `7ead359`) is the only one to carry `provenance`.

## Not done / known gaps

- Four runs of one model, three on 38 tasks and one on 44: not a benchmark. What a single run does not show is spelled out in
  [What one run does not show](#what-one-run-does-not-show).
- The tasks are scored against the spec after the fact by checks written beside them; one of those checks was itself
  wrong in the first run.
- The first three runs predate `provenance`: which film and which checks each met is read from its time against the
  commit log. The fourth, and any run made now, records its commit, tree state and task-set hash.
- The six sound tasks have met one live run, the fourth, and passed. The four camera-path tasks have met no live run. The twelve neural,
  keyframe and steer tools and the scene render have no task: no live run has called them.
- Only the Claude Code runner has been exercised live. The `api` runner has run against a scripted client in tests, not
  against the live API.
- Nothing here measures whether an edit was a *good* edit: the scores say the spec changed as the task asked.
