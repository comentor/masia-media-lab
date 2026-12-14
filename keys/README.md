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
package, in `.work/` or in git (`.gitignore` also lists `keys.json`). It is written to a temporary file and renamed over the old
one, so a reader never sees half of it.

- macOS and Linux: the folder is 0700 and the file 0600, and a file found readable by others is set back to 0600 when it is read.
- Windows: before a key is written into the temporary file, `icacls` makes the user its owner (a file an elevated administrator
  makes belongs to the Administrators group otherwise) and cuts its access list to one entry, full control, for the user's
  security id. Every other entry is removed by security id, inherited or the file's own: turning inheritance off is not enough, as
  a new file in a folder that hands down nothing gets SYSTEM and the Administrators group written on it, and on the CI runner
  icacls kept the entries it stopped inheriting as the file's own. The list is then read back in SDDL and compared by
  security id, which reads the same in every language of Windows: anything but that one entry, and nothing is written. So no
  other account, service or group is let in by the list; an administrator can still take the file over (take ownership, then
  grant himself read), as root can read a 0600 file elsewhere. That happens at every save, so a file someone opened to others is
  closed again at the next one, but not when it is read. The folder
  keeps the rights of where it is: in `%APPDATA%` that is the user's profile. A drive that keeps no access rights at all (FAT,
  exFAT: a USB stick, or a `TEMP` moved there) is refused with a message that says so, and nothing is written. A rename over a
  file another program holds open (a virus scanner, a reader) is tried again for about three seconds.

The Windows side was checked on a Windows 11 machine, the other on macOS; CI runs the tests below on Ubuntu and on Windows, where
the user is the computer's own administrator account (SDDL writes it LA) and `icacls /inheritance:r` leaves SYSTEM and the
Administrators group on a file as its own entries.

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
| [`test/keys.test.ts`](test/keys.test.ts) | the providers; the file's place on each platform; refused inside the project; 0600 and 0700, and on Windows the user as owner and an access list of the user's security id alone, cut back at the next save after someone opened it, and in a folder that hands down no entries; atomic save, also over a file another program holds open; on a Windows machine whose `TEMP` is on a drive with no access rights, the refusal there; delete, the file gone with its last key; refusals that never repeat the value; the environment first; the masks; the missing-key message |
| [`editor/test/keys.test.ts`](../editor/test/keys.test.ts) | the endpoints: masks only, 403 for a foreign `Host` or `Origin` or a cross-site fetch, 415 for a body that is not JSON, the server on 127.0.0.1 only, the prompt box switched to a saved key and back without a restart, 409 while a prompt runs; after save and delete the key is in no answer, event, log line, film file or change log |
| [`editor/test/keys-quality.page.test.ts`](../editor/test/keys-quality.page.test.ts) | the dialog in a real browser: save, the mask, the field emptied, the page holding no key, delete |
| [`neural/test/keys.test.ts`](../neural/test/keys.test.ts) | every adapter's key is a provider's; the no-key message; save, a bench on `replicate` against a recorded service (every API call carries the key, the clip download does not), delete: the key is in no log line, no command line or environment of a child process, and no file of the working tree |
| [`gen/test/keys.test.ts`](../gen/test/keys.test.ts) | `gen --live` takes the saved key when the environment has none, sends it in the auth header only, and says where to put one |
| [`evals/test/runners.test.ts`](../evals/test/runners.test.ts) | the `api` runner's client gets the saved key, and the environment's when it is set |

The neural, editor, gen and evals tests point `MML_KEYS_FILE` at a temporary file (their `vitest.config.ts`), so they never read
the keys of the person running them. The folder is [`test/where.ts`](test/where.ts): the temporary folder, and on Windows the
user's own one under `%LOCALAPPDATA%`, which is on the system drive and so keeps access rights.
