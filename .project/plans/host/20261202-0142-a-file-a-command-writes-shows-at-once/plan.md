---
title: A file a command writes shows at once
domain: host
status: active
priority: medium
created: 2026-12-02
revalidated: 2026-12-02
refs:
  - git://56177b1ec - the last commit that holds .project/briefs/branch-changes-picks-its-base.md, whose last part this plan builds
  - "[code://packages/sdk/src/sessions/changes.ts#L2082-L2112](../../../../packages/sdk/src/sessions/changes.ts#L2082-L2112) - the watch on the Git directory, not the working tree"
  - "[code://packages/sdk/src/host/facts.ts#L690-L715](../../../../packages/sdk/src/host/facts.ts#L690-L715) - where a folder's watch starts and stops, and what it reads again"
  - "[code://packages/sdk/src/host/snapshots.ts#L500-L505](../../../../packages/sdk/src/host/snapshots.ts#L500-L505) - why ahpd keeps no recursive watcher on a folder"
  - "[code://packages/sdk/src/sessions/checkpoints.ts#L52-L55](../../../../packages/sdk/src/sessions/checkpoints.ts#L52-L55) - ahpd's checkpoints, under `refs/agents/`"
  - "[code://packages/server/src/rootconfig.ts#L38-L46](../../../../packages/server/src/rootconfig.ts#L38-L46) - the daemon keys and the live ones"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentHostFileMonitorService.ts#L22 - `.git/refs/agents` among the paths VS Code's watch leaves out
  - git://8746187c004f - VS Code keeps its working-tree watchers during a turn, and retries a failed one at a turn's start and end
---

## Goal

A file that a shell command writes during a turn shows in the changesets before the turn ends.
By default the host reads the folder again every 2 s while a turn runs.
A deployment can choose a watch on the working tree instead, as VS Code has.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.
The facts were checked at `56177b1ec`.

### Searches performed

- `rg "recursive: true" packages/sdk/src` - no watcher on a working tree.

### Runtime path

```
turn starts -> poll every 2 s (or a recursive watch) -> refreshWatched(dir) -> changesets and Git state -> window
turn ends -> poll stops (or the watch closes) -> the turn-end read as today
```

### Gaps

- During a turn the host reads a folder again only after an event it saw itself, or at the turn's end.
- A command an agent runs in its own shell writes files that show only at the turn's end.

## Answers

| What | Source | Task |
| --- | --- | --- |
| A daemon setting chooses how a turn's writes are seen: `poll` by default, `watch` optional | Softov, 2026-12-01: "Setting, default poll" | 01, 02 |
| `poll` runs `git status` every 2 s while a turn runs | Softov, 2026-12-01: "Setting, default poll" | 01 |
| The key is the live daemon key `turnWrites: 'poll' \| 'watch'` | (defaulted: a host-wide behaviour, kept as `archiveDirtyWorktree` is) | 01 |
| A read that is still running when the next tick comes skips that tick | (defaulted: two reads of one folder at once add nothing) | 01 |
| `watch` leaves out `.git/refs/agents`, where ahpd writes its checkpoints | https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentHostFileMonitorService.ts#L22 | 02 |
| A watch that failed is tried again when a turn starts or ends | git://8746187c004f | 02 |
| A checkpoint write under `refs/agents/` causes no read, in both modes | Softov, 2026-12-01, in the brief | 01, 02 |

## Proposed architecture

- **Event flow** - the session's turn start and end, already on `sessionEvents`, start and stop the poll or the watch of each folder of the session.
- **State flow** - nothing new is stored; each tick calls the read the Git-directory watch already calls.
- **Layer responsibilities** - sdk host: the timer and the watch lifetime in `facts.ts` · sdk sessions: the working-tree watch in `changes.ts` · server: the key.
- **Source-of-truth files** - [`code://packages/sdk/src/host/facts.ts`](../../../../packages/sdk/src/host/facts.ts)

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - a-turn-polls-its-folders](task-01-a-turn-polls-its-folders.md) | done | - |
| [02 - a-turn-can-watch-its-folders](task-02-a-turn-can-watch-its-folders.md) | done | 01 |

## Risks and tradeoffs

- `poll` costs one `git status` every 2 s during a turn. - It skips a tick while a read runs, and stops at the turn's end.
- `watch` can reach the inotify limit in a large tree. - It is off by default, and a failed watch falls back to the turn-end read.

## Resume state

- **Done so far:** tasks 01 and 02 are done.
- **Next action:** none; the plan waits for its review. The plan stays `active` until it is built.
- **Open questions:** none.
- **Watch out for:** `snapshots.ts` explains why there is no recursive watcher; `watch` is the opt-in exception, and the comment there says so after task 02.

## Final verification checklist

- [ ] A file a shell command writes mid-turn shows in Uncommitted within about 2 s.
- [ ] No poll runs while no turn runs.
- [ ] Under `watch`, the file shows at once, and a checkpoint write does not cause a read.
- [ ] The sdk and server suites pass, and `check-windows` passes.
