---
'@masia-media-lab/studio-tools': patch
---

`JsonFileStore`: the lock file now names its owner, and a lock is no longer judged by its age alone. A writer deletes only a lock that
still carries its own token, so a slow writer whose lock had been taken over can no longer delete the new owner's lock and let a third
writer in. A lock is taken over when its owner's process is gone (at once, however recent the file), when it is older than five minutes,
or, when the owner cannot be judged (another machine, or a lock written by an earlier version), after the same ten seconds as before; the
lock of a writer that is still running is waited on. Two writers that find the same dead lock no longer both take it.
