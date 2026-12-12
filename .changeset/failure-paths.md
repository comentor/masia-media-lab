---
'@masia-media-lab/spec': patch
'@masia-media-lab/studio-tools': patch
---

Failure-path fixes. `sceneAdd` and `studio_scene_add` refuse an explicit scene id the schema would not accept (letters,
digits and `. _ : -`, up to 64 characters) instead of writing a spec that fails its own validation.

`JsonFileStore` waits out a lock file the system answers with EPERM, EBUSY or EACCES (Windows does, for a file another process is
creating or deleting) instead of throwing, and retries deleting its own lock. A lock that stays busy, or a stale one that cannot be deleted, ends as
`StoreBusyError` (with the system error as its `cause`) after the four seconds of waiting, with growing pauses, instead of the raw error or a busy loop. `callTool` no longer swallows a failed change-log
write: the answer says that the log line is missing and `CallOutcome.logError` gives the reason.

`stableJson` keeps an own member named `__proto__` instead of dropping it, so two documents that differ only there no longer share a plan hash.
