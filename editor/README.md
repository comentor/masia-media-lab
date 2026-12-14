# Media editor (experimental)

A prompt edits a film. You say "Split the button scene before the sentence 'I just needed to hit it'", a model calls the same studio
tools that edited the real film, each tool is one pure spec op, and the preview, which is playing the real footage with its
voice, redraws. In one session (3 prompts, one Claude Code session, the 4:28 film) the model made 6 tool calls in 23.6 s
for $0.124, and the film went from 4:28.484 to 4:29.484 under a 4:30 limit (the author's run, record not kept: the
[screen recording](docs/demo.mp4) is its only trace).

```
pnpm i && pnpm dev
```

The page opens on the film and plays it. The first call downloads a 35 KB word-timing file; the video itself streams from its
host as it plays. Three suggested prompts sit under the preview, and clicking one runs it.

![The first screen at 1440x900: the scene list, scene s04 drawn by its sphere engine, the scene's timeline, the inspector with its layers and the engine's param groups, and the three suggested prompts](../docs/media/studio/1440-dark-first-screen.jpg)

## What you see in the first minute

1. The film stands at 00:00.00, paused, its first frame drawn: twelve scenes of the published film drawn from its own layers, on
   one screen with the scene
   list on the left, the preview, its transport and the timeline of the selected scene in the middle, and the inspector of that
   scene on the right. Play (or Space) plays it with the English voice, the effects and the music bed from the first frame: the
   browser lets a page start sound only from a click or a key press, so Play starts every clip that sounds at the playhead inside
   that press, and while the film stands each of them waits loaded at the playhead. Space plays and pauses, ← → step one frame (Shift: one second), M mutes (remembered),
   `?` lists the keys. The bar on top switches between a dark and a light theme.
2. Under the timeline, three prompts that work on this film. Click one: Claude Code answers in 3 to 10 s, the run shows each tool
   call it makes, the Activity tab fills with them, and the scene list, timeline and preview change. They work in any order. Measured through the page,
   on the 12-scene film, clicked one after another in one conversation (the later ones reuse its cached context, so they cost less):

   | Prompt | Turns | Time | Cost |
   |---|---|---|---|
   | Split the button scene before the sentence "I just needed to hit it". | 5 | 9.2 s | $0.071 |
   | Move the Masia City scene to right before the Missing pieces scene. | 4 | 4.3 s | $0.022 |
   | Park the Human chaos scene and tell me how long the film is now. | 4 | 3.5 s | $0.015 |

3. Press Play after an edit and it plays the edited film: a split continues the footage where the first half stopped, a moved
   scene brings its own footage and voice with it, a parked scene is skipped. Splits fall in the silence between words
   (the sidecar has 741 word cues), so no word is chopped.

While the preview is rebuilt for a new version of the film (its engines and media; only when that takes longer than 250 ms, so a
quick edit does not flash it), the stage's label reads "s03 · loading…" and a note under it says "Loading the preview: the engines
and media of this version.", adding "The picture is the last one drawn." only when there is one. A caption shown in another
language than the one picked, because its line has no text in that one, is marked on the stage: "Caption in English · no German
text". The Narration tab's header names only the languages the scene's lines have text in (`12 lines · English, Ukrainian`), and
adds "no German text" when the picked language is not among them.

Other films: `pnpm dev --demo lore-short` (4 scenes, 29 s, procedural) and `pnpm dev --demo hello-film` (3 scenes, 20.5 s, no
media at all, three suggested prompts of its own). The page is at http://localhost:4310 (`PORT` changes it; when the port is taken
and `PORT` is not set, the next free one is used) and opens by itself when started from a terminal (`MML_NO_OPEN=1` stops that).
A second editor on the same machine works beside the first: it takes the next free port, and the page's hot-reload socket rides on
the editor's own port, not on a fixed one that only the first editor gets. Until the page is ready, a request is answered 503
"The page is still starting. Reload in a second.".

## The inspector

`pnpm --filter @masia-media-lab/editor dev`, then http://localhost:4310.

<table><tr>
<td><img src="../docs/media/studio/1440-light-engine-params.jpg" width="560" alt="At 1440x900, light theme: scene s04 with its sphere layer open in the inspector, the layer's time, opacity, blend and depth, then the engine's params under their groups; Petals open set to 0.6 by hand, which also wrote Open at as -1, both marked changed with their reset button"></td>
<td><img src="../docs/media/studio/1024-dark-artifacts.jpg" width="400" alt="At 1024x768, dark theme: scene s07 with the scene list folded to thumbnails, Open island viewer and its published link under the scene's fields, and the Artifacts tab: the published canvas and flight clip, each used by the layer that draws it; the clip is open under its card as a player, with a button to its layer"></td>
</tr></table>

Scene s04 with its `sphere` layer open: its params are typed fields (the `model` and `skin` selects offer only the scene's
artifacts of the right kind). In the lore film an engine layer is parked: kept with its params, not drawn; Park and Turn on in
the layer's header switch it (`studio_layer_set` with `parked`), the stack tags it and the timeline hatches it. The timeline
shows a scene's first five playing layers and the selected one; "Show all" unfolds the rest. The Artifacts tab lists the
scene's artifacts as cards: kind, size, short hash with a copy button, the layer that uses each (a picture layer counts for
the file it draws), and a file that did not load says so under its card. A click on a card opens the artifact under it: a
picture, a clip or a sound with its player, a data file as its JSON, a source file as its path. The same click selects the first
layer that uses it, and a button per layer opens that layer. A scene, layer or engine file of the `island`, `city`, `sphere`
or `pickup` engine has "Open <engine> viewer": the editor serves that package's 3D viewer at `/viewers/<package>/` and builds
it from the package's own build script the first time it is asked for. The island and the city also link their published
viewer. Their local link opens on the scene's layer (`/viewers/island/?scene=s07&layer=island`): there the viewer's Fly mode
records a hand-flown camera and "Save to scene" writes it into that layer as its camera path, through `studio_flight_keys_set`
(a preview, then the apply with its `planHash`; the server refuses a POST from another origin). An island layer also has "Explore the
world", the island package's [World explorer](../island/README.md#the-world-explorer) at `/viewers/island/world.html?scene=&layer=` (a
package lists such pages under `mediaLab.viewer.explores`, by Blender scene; a layer whose Blender viewer shows that scene has the
link in its Blender panel too). The page reads the 52.8 MB world model from `/lab-assets/<package>/<sha12>-<name>`: the editor answers
any asset a workspace package lists in its `assets.json` from the lab's asset cache, fetching it into the cache first when it is not
there (202 with how far it is, then the file; 502 once when the fetch fails; 404 for a key no package lists). Its "Save to scene" gives
the layer its own Blender viewer through `studio_viewer_set`, km in the film world's frame, not the engine's camera path. A scene with an engine layer
also has "Render scene": `studio_scene_render` renders the scene's engine layers alone at a third of the film's size, the button
counts the frames as the export reports them, and the video comes back as a new parked video layer of the scene, with its
artifact (`renders/<scene>-engine-<hash>.mp4` next to the film file). How to fly: [Fly it yourself](../README.md#fly-it-yourself). An artifact in use has no Detach: its card says
"Used by … · cannot be detached while in use" (the tool refuses it too); only "Not used in this scene" offers Detach. Who counts
as a user is the spec's `artifactUsers` (spec/README.md), plus the files an engine declares it reads. At 1024 px the scene list folds to thumbnails.
A field shows the param's `title`, `unit` and `group` when its schema carries them (the key stays the field's accessible name):
the fields sit under their groups, a group with a changed param opens by itself and counts its changes, and ↺ next to a changed
param puts back the value of the film the draft was opened from, named in its tooltip (a demo: its example file, not its working
copy; a film of yours: the file as it was when the server started, so edits made since do not move it). Where that film does not
set the key, ↺ puts back the engine's default and its tooltip says so: "engine default <value> (the film does not set it)". Change a field and press Enter: the page calls the tool a model would (`studio_engine_params_set`
here), first as a preview, then for real with the preview's planHash, and the Activity tab shows both calls. A param whose schema
carries `alsoSet` writes that too: the sphere's `open`, `eject` and `hatch` also write their start (`openAtS`, `ejectAtS`,
`hatchAtS`) as -1, so the knob holds where the field put it instead of ramping to 1; ↺ resets the param alone. An engine that
registers a params schema (`registerEngineParams`) gets these fields; an engine with no schema gets plain name/value fields
marked unchecked.

## Neural passes and keyframes

![At 1440x900, dark theme: the Neural tab of s04 with a stale control pack, the run with depth beside the run without control, the runs table with its gate readings, and the keyframes lane under the timeline]](../docs/media/studio/1440-dark-neural-stale.jpg)

The Neural tab shows what the scene's `neural` field records and nothing else: per pass its adapter, control pack and runs.
When a pass has a run made with control and one made without it, the two sit side by side (the same model and seed when such
a pair exists) with the frames under the shape bar out of all frames read. The table lists every run with its shape reading (the
worst frame against its bar), its flicker (the strongest swing, in levels) and the share of lit sky (reported, never judged). The
radio picks a run: the page calls `studio_neural_pick`, and a run that failed the shape gate is refused with the tool's own
sentence and a "Show it anyway" that repeats the call with `acceptFailed: true`.

A pass whose `packRendered.paramsHash` differs from the scene's current `sceneParamsHash` is stale: the scene row, the tab and a
banner say so, the banner lists the params changed since that draft version (read from the change log) and offers the current
hash to copy for the next `studio_neural_attach`. The page renders no pack and runs no model; that is the neural package's
command, and the tab of a scene with no pass shows it.

The keyframes lane under the timeline draws the scene's `keyframes` track: approved keyframes with a lock, candidates as a stack
with their count, and each segment between two keyframes as current (with its seam), stale (its inputs changed since its run),
waiting for a keyframe, ready to run, unpicked or failed. A scene with no track shows "None", and its tooltip gives the command
that plans one.

![At 1024x768, light theme: picking run r3, which failed the shape gate, is refused under the runs table with the tool's sentence and a Show it anyway link]](../docs/media/studio/1024-light-neural-refused.jpg)

The s04 pass and track in these frames were fed to the page for the screenshots, through the same tools, on a copy of `lore-12`:
the four runs carry the gate readings of the city bench records [comfy-wan-s1](../neural/bench/city/comfy-wan-s1/bench.json) and
[comfy-wan-s2](../neural/bench/city/comfy-wan-s2/bench.json), with and without control, so none passes the shape gate and none
is picked; the pack, the run videos and the segments' numbers are stand-ins, and the keyframes' candidates are frames of the cut.
The films shipped here carry no neural pass and no keyframes, and their Neural tab says so.

## Who answers the prompt box

The line at the right of the prompt dock shows which of these is active.

| You have | The box uses | Cost |
|---|---|---|
| an Anthropic key: saved under ⋯ → Keys (next section), or `ANTHROPIC_API_KEY` in the environment or in `editor/.env` (git-ignored) | the Messages API with that key, model `claude-opus-5-5` (`MML_EDITOR_MODEL` changes it) | your API usage |
| the `claude` command on PATH, signed in | Claude Code, run headless with only this editor's MCP tools allowed; no key needed | your Claude Code plan |
| neither | the box is off and says what to run (below); everything else on the page works | none |

To turn it on without a key: `npm install -g @anthropic-ai/claude-code`, run `claude` once to sign in, restart `pnpm dev`.
A key saved or deleted under ⋯ → Keys switches the box at once, without a restart. A key wins when both exist; `MML_PROMPT_MODE=cli`, `api` or `off` forces one, `MML_CLAUDE_BIN=<path>` points at a `claude` that
is not on PATH. The Claude Code session keeps one conversation going between prompts (in the demo, "the two button scenes" refers to the
split made one prompt earlier) and the page shows each prompt's turns and cost when it finishes. "Reset the demo film" (the ⋯ menu in the bar) starts that
conversation over together with the film, so the model never answers from turns about a film that is gone. With a key, each
prompt starts a fresh conversation: the model reads the current film through its tools but does not see earlier prompts.

![At 1440x900, light theme: a run that stopped shows under the prompt as "The run stopped" with the reason, Retry and Edit prompt; a refused field edit shows its reason under the field in the inspector](../docs/media/studio/1440-light-prompt-error.jpg)

A run that stops says so where it was asked, under the prompt, with the reason and Retry; a field edit the tool refuses keeps
the typed value, marks the field and says why under it, with Revert. The run in the frame was stopped by a stand-in for `claude`
(`MML_CLAUDE_BIN` pointing at a script that exits with code 1), so no model was asked.

## Keys

⋯ → **Keys…** in the bar (or **Add a key** in the prompt dock while the box is off) lists every provider a key is asked for:

| Provider | Variable | Needed by |
|---|---|---|
| Anthropic | `ANTHROPIC_API_KEY` | the prompt box through the API (without it, a Claude Code sign-in), the evals' `api` runner |
| Replicate | `REPLICATE_API_TOKEN` | the neural adapter `replicate` |
| Runway | `RUNWAY_API_KEY` | the neural adapter `runway` |
| Topaz | `TOPAZ_API_KEY` | the neural adapter `topaz` |

Each row says **from the environment**, **saved** or **not set**, with Save and Delete. A saved key is kept in
`~/.config/masia-media-lab/keys.json` (`$XDG_CONFIG_HOME` when set; `%APPDATA%\masia-media-lab\keys.json` on Windows;
`MML_KEYS_FILE` moves it), the folder 0700 and the file 0600 (on Windows, owned by the user with an access list of the user alone, set at every save; a
drive that keeps no access rights, FAT or exFAT, is refused), never inside the project folder: a path there is refused. A variable
set in the environment wins over the file. The page is never sent a saved key back, only its last four characters (`••••0001`);
the field empties on Save. The film, the tools, the MCP server, the export and the local adapters need no key.

![At 1440x900, dark theme: the Keys dialog over the editor, Replicate saved with a made-up key shown as ••••0001, a too-short Runway key refused with a message that names the variable, Anthropic and Topaz not set](../docs/media/studio/1440-dark-keys.jpg)

The endpoints (`GET /api/keys`, `POST /api/keys` with `{env, value}`, `POST /api/keys/delete` with `{env}`) answer only on
127.0.0.1: a request with a foreign `Host` or `Origin`, or a browser's `Sec-Fetch-Site: cross-site`, gets 403, a body that is not
JSON gets 415, and a change of the Anthropic key while a prompt runs gets 409. A refused value is answered and logged by its
variable's name only; the log says `Keys: REPLICATE_API_TOKEN saved in ~/.config/masia-media-lab/keys.json.` and nothing more.
`test/keys.test.ts` holds the server to all of this, with made-up keys, and checks that no answer, event, log line or file in the
project holds the key; `test/keys-quality.page.test.ts` saves and deletes a key on the page in a real browser and watches the
prompt box switch on and off; `neural/test/keys.test.ts` runs a bench with a saved key against a recorded provider and then finds
the key nowhere in the project.

## Real footage

The lore example plays the published film's own layers (`docs/film-parity.md`), and the published cut rides along to compare
with. The cut is one video with a sidecar that says where each of its 12 pages (scenes) starts and when each word is spoken.
Each scene gets a segment of that video: a `video` layer named `cut` from the scene's start in the cut, at rate 1. A scene that
draws itself, as every lore scene does, gets it parked on top of its stack: Turn on covers the scene with the published picture.
A scene with nothing of its own to draw plays the cut in the still's place. The spec's own ops then do the editing:

- split: the second half continues at the source millisecond the first half reached, at a word boundary;
- reorder: the scene moves with its picture and voice; park: the scene is skipped; retime: the layer's rate changes;
- a scene made shorter stops sooner; a scene made longer plays on into the footage that follows it in the cut.

The cut is published at three rungs, one file each, with no HLS or DASH manifest and nothing above 1080p:

| Rung | Picture | Whole file | Size |
|---|---|---|---|
| 540p | 960x540, 30 fps | 1.9 Mb/s | 62 MB |
| 720p | 1280x720, 60 fps | 4.0 Mb/s | 133 MB |
| 1080p | 1920x1080, 60 fps | 7.0 Mb/s | 235 MB |

The rungs are the cut's only. The scenes' own clips (`story/scene/<sha256>.mp4`) are published once each, at the size they were
made: 12 of the 13 at 1920x1080 (24 to 36 fps), the galaxy inset at 944x590. So the **Quality** setting at the right of the
transport has something to pick only where the cut plays:

- **Every cut parked** (the lore film as it opens): the control reads **As published** and is greyed out, and its tooltip says why.
  The preview draws the scenes' clips and stills as they are, on a canvas as tall as the screen asks for (the rung that **Auto**
  would take, below), and the stage names no footage rung.
- **A cut turned on** (Turn on in a scene's layers, which writes it into the film): the control picks that scene's rung, and the
  stage says `footage 720p` while such a scene plays. **Auto** (the default) takes the smallest rung at least as tall as the
  picture on the screen in device pixels (in a 1440x900 window the stage is about 250 to 350 px tall, by what the prompt dock
  holds: 540p at DPR 1, 540p or 720p at DPR 2), among the rungs the network carries when the browser says what it carries
  (Chromium's `navigator.connection`: the rung's bit rate plus the 540p sound under the downlink; data saving or a 3G network stays
  on 540p). Picking 1080p, 720p or 540p there holds it; the pick is the page's own (`localStorage`), never written into the film.
  The canvas is drawn as tall as the rung. A rung that cannot be opened falls back to 540p, and the stage says so; 540p that cannot
  be opened falls back to the stills.

The film's cut layers name the 540p file, parked or not. While a cut plays, the page moves every cut layer to the rung it draws,
so the player opens one file of the cut, not two; while every cut is parked, the player still opens the named file (it opens a
parked layer's video too) and draws none of it. The player reads only the byte ranges the playhead needs (the host answers range requests with CORS
open). Every rung carries the same sound, so the footage's own sound (one track of the film's sound, next section) always plays
from the 540p file.

| Setting | Effect |
|---|---|
| Quality under the picture | the rung of the cut where a scene has it turned on: Auto, 1080p, 720p or 540p; As published while every cut is parked |
| `MML_FOOTAGE_RUNG=720p` or `1080p` | the rung the film's cut layers name (the export and anything else reading the film file use it) |
| `MML_FOOTAGE=off` | stills, no network |
| offline, or the host not answering within 8 s | the page falls back to the stills and says so; there is no sound |

The sidecar is cached in `editor/.work/footage/` after the first start, so later starts need no network until the video streams.
The editor's code names the footage in one place (`cutUrl` in `src/footage.ts`, with the rungs' sizes in `RUNG_INFO`); the film's
layers carry the URL.

## Sound in the preview

The preview plays the film's whole sound as `audioTimeline(spec, lang)` lays it out: the voice takes, the effects, the footage's
own sound and the bed with its fades and duck. `app/audio-mix.ts` gives every clip an audio element that follows the page's
clock: the clock is the master, an element is moved only when it drifts more than 0.25 s, a clip about to sound is loaded 2 s
early, and the bed's envelope sets its element's volume. The clock runs on wall time from the press of Play (or a seek while
playing), the moment the sound starts, and the sound is held against the clock's time at that instant, not against the frame
last drawn: a slow page draws its first frame a good part of a second after the press. The sound button in the bar (and `M`) turns all of it on and off. It is
preview-side only: the player stays a pure function of `t`, and the export mixes the same timeline itself (`export/README.md`).
A browser that keeps sound off until the first click gets a notice under the picture.

The timeline draws that same timeline for the selected scene, under the Narration lane, one row per track in its order: Voice
(the take's waveform, read from its peaks file by `app/peaks.ts`, or from the decoded file when it has none; a take whose text
changed since it was made is hatched), SFX, Footage (the video layers' own sound) and Bed (its gain drawn as an envelope, the
duck dips included). The Sound row folds the four into one row of marks, and the page remembers which. Each track has a level in
dB (-60 to +6), M and S: this is the monitor, how the page listens. Solo silences every track without it, the browser keeps the
monitor, and it never reaches the film, so the export does not hear it. An empty track says in words what is missing, and its tooltip
names the tool that fills it (`studio_voice_take_add`, `studio_sfx_add`, `studio_layer_add`, `studio_bed_set`): "No voice take in
this scene yet — ask for one in the prompt", "No effects yet — add one from the prompt", "No video layer in this scene — its sound
would play here", "No music bed yet — set one from the prompt". A Voice track in a scene voiced in other languages names them: "No
German take in this scene — only English and Ukrainian are voiced". The language select in the timeline's head picks
the voice the preview plays, the language of the narration text and of the stage's captions, and the words a comic-flip layer
without its own `lang` flips on.

![At 1440x900, dark theme: scene s04 of lore-12 at 6.00 s with the Sound group open under the Narration lane: the waveform of the English take for the whole scene, the published effect fx1 on the SFX track, the muted footage, and the music bed with its waveform]](../docs/media/studio/1440-dark-sound-tracks.jpg)

Scene s04 of `lore-12` at 6 s: one English take for the whole scene, the published effect, the footage muted and the
published music bed (`story-bed.v21.mp3`, -0.92 dB, its waveform from `examples/lore-film/media/peaks/bed.json`). The film's
clips have no sound stream, and the cut's sound is the English narration, so the footage stays muted. The playhead runs
through every track.

![At 1440x900, dark theme: scene s03 of hello-film at 1.30 s, two line takes on the Voice track, the chime on the SFX track, and a Footage track that says the scene has no video layer]](../docs/media/studio/1440-dark-hello-sfx.jpg)

`hello-film` has a take for each sentence and two effects: here are the two lines of s03 and its chime. The film has no video
layer, so the Footage track says so (its tooltip names `studio_layer_add`).

## Editing the voice

Click a Voice clip and the Narration tab opens on what was under the pointer: the sentence, its text in each language, and the
takes, the one clicked marked. A take row says who made it (adapter and voice), when (the take's `made.at`, else the change log's
entry for the call that added it), its length, whether it is the one that plays and whether it is stale. Listen plays it from its
file, Pick calls `studio_voice_take_pick`, Remove asks once and calls `studio_voice_take_remove`. A take of the whole scene sits in
its own block above the sentences, and a sentence under it says it is silent while that take plays. The text fields, the start and
end fields and dragging a sentence's edge on the Narration lane (10 ms steps) all call `studio_sentence_set`. Every change is the
call a model would make, a preview and then the write; a refusal shows the tool's sentence under the field, and for a drag, which
has no field, in a notice. The eye beside a layer in the Layers tab hides it from the preview only; the film keeps it, and its bar
on the timeline fades.

<table><tr>
<td><img src="../docs/media/studio/1440-light-voice-takes.jpg" width="560" alt="At 1440x900, light theme: scene s10 with the Narration tab open: the narrator's takes for the whole scene in English, Ukrainian and German, each with its date, length, Listen, Pick and Remove, and sentence s10.1 open with no line takes yet"></td>
<td><img src="../docs/media/studio/1024-dark-stale-take.jpg" width="400" alt="At 1024x768, dark theme: the English take of s04 hatched and marked stale after its text changed, and an end typed before the start refused under the time fields with the tool's sentence"></td>
</tr></table>

Left: s10 has the narrator's take for the whole scene in English, Ukrainian and German, and its first sentence is open with no
line takes yet. Right: the English text of s04.4 changed, so the scene's English take is hatched and marked stale, and an end
typed before the start is refused under the field. That edit was made for the frame; the takes in the shipped film are current.

## The loop

```mermaid
flowchart LR
  P["prompt box or MCP client"] --> M["model"]
  M -- "tool call" --> T["studio tool: validate args, check draft.version, plan"]
  T -- "pure op" --> S["@masia-media-lab/spec"]
  S -- "atomic write, version + 1" --> F[("FilmStore: film + change log")]
  F -- "watch, SSE" --> V["page: player, timeline, inspector, log"]
  T -- "answer or refusal" --> M
```

Two writers can share one film: the page, the prompt box and any number of MCP clients. A write is conditional on the version
the edit was made on, so a stale edit is refused instead of overwriting.

## The storage seam

The tools, the MCP server, the web server and the prompt box talk to a `FilmStore` (`tools/src/film-store.ts`, published as `@masia-media-lab/studio-tools`), never to a file:
`read()` returns the spec and its version, `write(next, expectedVersion)` stores it only if the film is still at that version
(decided under a lock, `StaleDraftError` otherwise), `watch(cb)` reports a change by any writer, and the change log is appended and
read through the same object. This repository ships `JsonFileStore` (a JSON file, a lock file, a temp file and a rename, a
`.jsonl` change log beside it) and `MemoryStore` (the smallest implementation to read). `tools/test/film-store.test.ts` runs one contract
against both. A database adapter plugs in at this seam. Masia's own studio keeps its films in Postgres tables and is planned to run
this core through such an adapter; it does not today.

The working film is `editor/.work/<demo>/film.json` (git-ignored; `--spec <file>` or `MML_FILM_SPEC` picks another: a film file that exists, a relative path read from the folder the command was run in; a missing one is refused). "Reset the demo film"
restores the seed, but only on that working copy: on a film file you chose with `--spec` or `MML_FILM_SPEC` the menu item is not shown
and `POST /api/reset` answers 409, so the editor never replaces a film that is yours.

The file is the only state, so you can also edit it by hand. If it stops parsing (a half-finished edit), the page keeps showing the last good
film, a bar over the page says what is wrong with the file, and the terminal prints the same line; both go away when the file parses
again. A save still under way is not reported: the file is read a second time before it is called broken.

## MCP

Any MCP client that speaks stdio can drive the same tools, with the page open to show every call live, tagged with the client's name.
For Claude Code, add to `.mcp.json` at your project root:

```json
{ "mcpServers": { "mml-editor": { "command": "node", "args": ["editor/bin/mcp.mjs"] } } }
```

The server opens the same working film as `pnpm dev` (same `--demo` and `--spec` flags, same default). The page's own Claude Code
mode starts it for you.

## The tools

The names are the production studio tools' names, except `studio_city_flight_set`, the camera path and render tools and the scene edits (layers, engine params, camera keys, sentences, artifacts): they are new in this repository and have no production counterpart. Input names follow the spec package's op arguments (`sceneId` is `scene`, `layerId` is `layer`).

| Group | Tools |
|---|---|
| read | `studio_scenes_get`, `studio_frame_scene_read` (camera, layers, sentences, artifacts and engine params schemas of one scene), `studio_artifacts_get` |
| scenes | `studio_scene_add`, `studio_scene_set`, `studio_scene_park`, `studio_scenes_order` |
| dry run, then apply with `planHash` | `studio_scene_split`, `studio_scenes_renumber`, `studio_scenes_relay` |
| pictures | `studio_frame_place`, `studio_frame_shelve`, `studio_frame_restore` |
| preview, then `apply: true` + `planHash` | `studio_frame_retime`, `studio_frame_scene_set` (camera), `studio_bed_set`, `studio_city_flight_set` (the flight of a 3D city layer) |
| character | `studio_masia_attach`, `studio_masia_span`, `studio_masia_porthole` |
| scene edits, preview then `apply: true` + `planHash` | `studio_layer_set`, `studio_layer_add`, `studio_layer_remove`, `studio_engine_params_set` (checked by the engine's params schema), `studio_camera_keys_set`, `studio_sentence_set`, `studio_artifact_attach`, `studio_artifact_detach` |
| camera path of an island or city layer | `studio_flight_get` (the path as keys, or the engine's own flight as keys, with named marks and the lowest clearance), `studio_flight_keys_set` (preview then `apply: true` + `planHash`; times must rise and the eye must keep the engine's floor: 60 m over the island's ground, 10 m from any surface of the city), `studio_flight_reset` (back to the engine's own flight) |
| render | `studio_scene_render` (one scene's engine layers or film layers to an mp4; returns the path and the seconds it took, and adds a parked video layer) |

Every write takes an optional `expectedDraftVersion` and is refused if the film moved on. A `planHash` covers the tool, its
arguments, the plan and the whole film, so a preview is valid for exactly the film it was made on. A refused op is an answer
(`success: false`, a `code`, a sentence), never an exception. An op that changes nothing writes nothing and keeps the version.
`studio_scene_set` carries a scene's clip along when the scene's length changes (shorter: the clip stops sooner; longer: it plays on).

## A real session without the page

Claude Code 2.1, `claude -p` with only these tools allowed, on the short film (`--demo lore-short`):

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

6 turns, 9.7 s, $0.06; `validate` found 0 problems. The editor's system prompt (`src/llm/system-prompt.ts`) was appended to
Claude Code's own.

## Tests

`pnpm --filter @masia-media-lab/studio-tools --filter @masia-media-lab/editor test` runs 446 tests in 48 files (222 in the tools
package, 224 in the editor: one skips until the published sidecar is cached, and two more on a temporary folder whose drive has
no links or short names, such as exFAT) with no key, no network and no GPU: every tool (happy path, dry run
then apply, stale `expectedDraftVersion`, stale `planHash`), the same tools on the 12-scene film (268.484 s), the `FilmStore`
contract against both stores plus the file store's lock and two-writer race, the footage mapping (scene to segment, split on a
word boundary, audio source at a time, against a synthetic sidecar and against the real one when it is cached), the audio
follower, the sound lanes and the monitor (mute, solo, levels, what the browser kept), the prompt-box mode selection, the Claude Code runner against a fake `claude` that speaks stream-json, the MCP server over
an in-memory transport, the model loop against a scripted client, the HTTP server (SSE, media route, loopback guard, port fallback),
the Keys endpoints (`test/keys.test.ts`, above), the choice of the footage's rung (`test/quality.test.ts`), the `--demo` seeding,
the retiming plan of the demo video, the engine viewers under `/viewers/` (served, redirected, refused outside their folder, the
published link when a build fails), the lab assets under `/lab-assets/` (`test/lab-assets.test.ts`: from the cache, fetched with
progress, a failed fetch, unknown keys), a snapshot of the tool list the model is given (`test/__snapshots__/model-tools.json`), and
the page in a real browser: a layer's opacity typed on the page reaches `film.json` as a preview and a write, a layer is parked
and turned on, an artifact opens on a click and selects its layer, the film opens paused at 00:00.00 and Play (a click, or Space mid-film after a seek) starts every clip that sounds at the playhead inside the press, at its source time, Masia's row and her artifact on the lore film (her layer opens; the cut's clip opens and selects her, not the parked cut), the Quality setting (nothing to pick while the cut is parked, the cut's rung once it is turned on, and the fallbacks) on rungs
served from a local clip, the Keys dialog, and the island and city viewers fly two seconds by synthetic keys, record, stop and save a
camera path into `film.json` (`test/fly.page.test.ts`; these skip when no Chromium or Edge starts, and the flight one, like the
viewers' own browser tests, takes Playwright's Chromium alone, so it skips on the Windows CI job). `test/render.test.ts` renders 0.2 s
of a city scene through `studio_scene_render` and the export (it skips without Chromium or ffmpeg, and fails then if
`MML_REQUIRE_RENDER` is set). `scripts/smoke-page.ts` drives the built page in a real browser
(manual check); `scripts/record-demo.ts` and `scripts/encode-demo.ts` make the video (see Demo).

## Not done / known gaps

- The UI is experimental. The page edits titles, durations, pauses, order, parking, the character's span, shelving, every layer
  (window, depth, opacity, blend, fit, parking, engine params, text, video rate), camera keys, sentences and artifacts; the bed is edited by tools only. There is no undo button: the Activity tab records, it does not revert.
- Only `lore-12` has footage; `lore-short` and `hello-film` are procedural. `hello-film` carries an English voiceover and two
  effects; `lore-12` carries the narrator's published takes, one a scene in English and Ukrainian and in German for three scenes
  (spec/README.md), and its footage is muted in every scene that has them, since the cut's own sound is its English narration. The
  footage and the takes live at public URLs this repository does not control: if they move, `MML_FOOTAGE=off` gives the stills and
  the page plays no voice.
- Sound is preview-side and starts with Play, a click or a key press, as browsers require. The demo video below has no audio.
- Making a scene longer plays on into the footage after it, which the next scene then plays again. In the recorded demo the model
  noticed this and added the second as a pause instead of lengthening the clip; both are valid edits of different things.
- The Claude Code path ran live (the nine suggested prompts, three on each of the three films, and the demo below). The API-key path ran against a
  scripted client in tests, not against the live API: no key was available where this was built.
- Tool inputs were written from the spec package's ops and the tool names, not copied from the production tools. Additions: the tool `studio_city_flight_set` (new here),
  `detail: true` on `studio_scenes_get` (sentence ids and text, layer ids; without it a model cannot name a sentence) and the
  preview-then-`apply` gate on retime, camera and bed.
- It is one film on one machine and no accounts. Media referenced by a relative path must sit next to the film file (served
  read-only from there); `--demo lore-12` copies its stills there, and the video is an absolute URL. The server binds to 127.0.0.1 only.
- Tool calls from the model run one at a time.
- The Keys dialog and its file rights were checked on macOS and on a Windows 11 machine. On Windows the rights are the file's
  access list, set at every save and not checked again when the file is read ([`keys/README.md`](../keys/README.md)). The quality
  switch was checked against the published rungs in Chromium on macOS and Windows; the export renders the rung the film names.
- "Render scene" is tested through its tool and the export (`test/render.test.ts`, a 0.2 s city render), not by clicking the
  button in a page test. A render keeps the export's cue sidecar (`.cues.json`) beside the mp4 in `renders/`.

## Demo

[![Screen recording: three prompts typed into the page's prompt box, the change log fills with MCP tool calls while the scene list, timeline and the footage in the preview update](docs/demo.webp)](docs/demo.mp4)

The page itself, started with `pnpm start` on the 12-scene film, with three prompts typed into its prompt box and sent to one
Claude Code session: "Split the button scene before the sentence "I just needed to hit it"", "Move the Masia City scene to right
after the two button scenes", "Give scene 3 one more second and keep the film under 4:30". Real cost (author's run, record
not kept; read off the run's log, which is not in the repository): 6 tool calls (2 reads, 1
preview, 3 writes), 5 + 4 + 3 turns, 23.6 s of waiting in total (8.1 s, 6.0 s, 9.6 s), $0.124 on `claude-sonnet-5-5`. The split
cut at 11 290 ms inside a 400 ms silence, the Masia City scene moved with its footage, and the film went from 4:28.484 to 4:29.484.

The video is edited, not live: 55.7 s of recording (the log of that run; its timeline is not kept) is shown in a 61.28 s file. Waiting for the model is sped up 3x (the "waiting, sped up
3x" badge), each tool call is held 2.4 to 5 s so it can be read, typing, the first four seconds and the final playback run at real
speed. The full file is `docs/demo.mp4` (5,144,017 bytes, 1440x900, no audio); the loop above, `docs/demo.webp`, is a 10.0 s cut of it
(468,942 bytes). After
`pnpm --filter @masia-media-lab/editor build`, `pnpm --filter @masia-media-lab/editor demo` records and encodes it again (needs the `claude` CLI, Edge or
another Chromium browser via `MML_BROWSER`, ffmpeg and the network for the footage; spends about fifteen cents).
