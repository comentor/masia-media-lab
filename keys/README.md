# keys: the provider keys, in one place

Which providers take a key, where a key is read from, and the one file that keeps the keys saved from the editor's Keys panel.
The editor, the neural pass and bench, `gen --live` and the evals' `api` runner all read their key through this package.
Nothing else in the repository needs a key.

| Provider | Variable | Needed by |
|---|---|---|
| Anthropic | `ANTHROPIC_API_KEY` | the editor's prompt box through the API (a signed-in `claude` needs none), the evals' `api` runner |
| Replicate | `REPLICATE_API_TOKEN` | the neural adapter `replicate`, `gen --live` |
| Runway | `RUNWAY_API_KEY` | the neural adapter `runway` |
| Topaz | `TOPAZ_API_KEY` | the neural adapter `topaz` |

## Where a key comes from

1. The environment: a variable that is set wins.
2. The keys file, which the editor's ⋯ → Keys dialog writes (`pnpm dev`, then ⋯ → Keys…; [`editor/README.md`](../editor/README.md#keys)):
   - macOS and Linux: `$XDG_CONFIG_HOME/masia-media-lab/keys.json`, else `~/.config/masia-media-lab/keys.json`;
   - Windows: `%APPDATA%\masia-media-lab\keys.json`;
   - `MML_KEYS_FILE` moves it, to an absolute path only.
3. Neither: what needs the key stops before it sends anything and names the variable and the two places it can go; a neural
   pass says `replicate: no key: set REPLICATE_API_TOKEN in the environment, or save it in the editor's Keys panel (pnpm dev,
   then ⋯ → Keys), which keeps it in <the file>`.

The file is never inside the project folder: a path there, by `MML_KEYS_FILE` or otherwise, is refused, so a key cannot land in a
package, in `.work/` or in git (`.gitignore` also lists `keys.json`). On macOS and Linux the folder is 0700 and the file 0600; it
is written to a temporary file and renamed, and a file found readable by others is set back to 0600 when it is read. On Windows
the file lies in the user's own profile and the profile's rights apply (not checked on a Windows machine).

## What a key never becomes

- **Shown.** A page is told the last four characters (`••••0001`) and whether the key is saved, from the environment or not
  set. A value that is refused (not 16 to 512 printable characters with no spaces, or a variable that is not a provider's) is
  answered by the variable's name only; a damaged keys file is reported without its contents.
- **Written.** Not into a film, a job or run file, a bench record, a log line, an error message, a URL or a command line.
- **Passed on.** The process that calls the provider reads the key and hands it to the request's auth header. A saved key is
  never put into the environment, so a child process does not get it (the neural test records every ffmpeg it starts).

## Tests

All with made-up keys of the shape `recorded-<provider>-key-<4 digits>`, which the secret scan allows (`.gitleaks.toml`). The
tests that search for a leak draw the digits at each run, so the only copies are the ones the test makes. No provider is called and nothing is billed.

| Test | What it holds |
|---|---|
| [`test/keys.test.ts`](test/keys.test.ts) | the providers; the file's place on each platform; refused inside the project; 0600 and 0700; atomic save, delete, the file gone with its last key; refusals that never repeat the value; the environment first; the masks; the missing-key message |
| [`editor/test/keys.test.ts`](../editor/test/keys.test.ts) | the endpoints: masks only, 403 for a foreign `Host` or `Origin` or a cross-site fetch, 415 for a body that is not JSON, the server on 127.0.0.1 only, the prompt box switched to a saved key and back without a restart, 409 while a prompt runs; after save and delete the key is in no answer, event, log line, film file or change log |
| [`editor/test/keys-quality.page.test.ts`](../editor/test/keys-quality.page.test.ts) | the dialog in a real browser: save, the mask, the field emptied, the page holding no key, delete |
| [`neural/test/keys.test.ts`](../neural/test/keys.test.ts) | every adapter's key is a provider's; the no-key message; save, a bench on `replicate` against a recorded service (every API call carries the key, the clip download does not), delete: the key is in no log line, no command line or environment of a child process, and no file of the working tree |
| [`gen/test/keys.test.ts`](../gen/test/keys.test.ts) | `gen --live` takes the saved key when the environment has none, sends it in the auth header only, and says where to put one |
| [`evals/test/runners.test.ts`](../evals/test/runners.test.ts) | the `api` runner's client gets the saved key, and the environment's when it is set |

The neural, editor, gen and evals tests point `MML_KEYS_FILE` at a temporary file (their `vitest.config.ts`), so they never read
the keys of the person running them.
