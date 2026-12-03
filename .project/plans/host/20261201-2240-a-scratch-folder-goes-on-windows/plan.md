---
title: A scratch folder goes on Windows
domain: host
status: planned
priority: medium
created: 2026-12-01
revalidated: 2026-12-01
problems:
  - problems/a-scratch-folder-case-reads-the-folder-still-there-on-windows.md
refs:
  - "[code://packages/sdk/src/host/lifecycle.ts#L907-L918](../../../../packages/sdk/src/host/lifecycle.ts#L907-L918) - a session's scratch folder, removed with one `rm` and a log line when it fails"
  - "[code://packages/sdk/src/host/chatworkspace.ts#L102-L105](../../../../packages/sdk/src/host/chatworkspace.ts#L102-L105) - `removeChatScratchFolder`, one `rm` with no retry"
  - "[code://packages/sdk/test/host-files.test.ts#L138-L149](../../../../packages/sdk/test/host-files.test.ts#L138-L149) - the case that failed on Windows"
  - https://nodejs.org/api/fs.html#fspromisesrmpath-options - `maxRetries` and `retryDelay`, which retry `EBUSY`, `EMFILE`, `ENFILE`, `ENOTEMPTY` and `EPERM`
---

## Goal

A session's or a chat's scratch folder is removed on Windows when a file in it is held for a moment.
Before, the host tried once, logged the failure, and left the folder.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.
The facts were checked at `7d7140c21`.

### Symptom

| Run | Job | What it said |
| --- | --- | --- |
| 45180478336, main | `windows (1/4)` | "works one that names none in a scratch folder of its own" read the folder still there after `disposeSession` |
| 46203164618, PR #505 | `windows (1/4)` | the same case, `expected true to be false` |

### Cause

- `lifecycle.ts` removes the folder with one `rm` and logs a failure. The session goes either way.
- Windows refuses to remove a file or a folder while another process holds it, for example a file indexer that reads a new folder.
- Node's `rm` tries again on `EBUSY` and `EPERM` only when `maxRetries` is set, and neither call sets it.
- This cause is likely, not proven: the case's log does not show the host's warning.

## Answers

| What | Source | Task |
| --- | --- | --- |
| Remove a scratch folder with Node's retries | Softov, 2026-12-01: "rm with retries" | 01 |
| The chat scratch folder gets the same removal | (defaulted: the same kind of folder, removed the same way) | 01 |
| 10 retries, 100 ms apart and growing, as Node counts them | (defaulted: about 5 s in all, under the 20 s case limit) | 01 |
| The problem file stays open until 14 days pass with no failure | Softov, 2026-12-01: "rm with retries", whose option kept the file until no sighting | - |

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - a-scratch-folder-is-removed-again](task-01-a-scratch-folder-is-removed-again.md) | implemented | - |

## Risks and tradeoffs

- A folder that never goes now takes about 5 s before the log line. `disposeSession` answers that much later in that case only.

## Resume state

- **Done so far:** task 01 is built. Both scratch removals go through `removeScratchFolder` with `maxRetries`, and a Windows-only case holds a file open for 300 ms.
- **Next action:** none; the plan's one task is implemented. `implemented.md` records what was verified.
- **Open questions:** none.
- **Watch out for:** the Windows case needs a file held open in the folder. Only Windows refuses to remove it, so the case is skipped off Windows and runs on `check-windows`.

## Final verification checklist

- [ ] Both scratch removals go through one function with `maxRetries`.
- [ ] On Windows, a folder with a file held open for 300 ms is gone after the removal.
- [ ] `check` and `check-windows` pass on the PR.
