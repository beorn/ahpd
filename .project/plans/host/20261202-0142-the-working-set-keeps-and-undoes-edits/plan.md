---
title: The Working Set keeps and undoes an agent's edits
domain: host
status: active
priority: medium
created: 2026-12-02
revalidated: 2026-12-02
requires:
  - plans/host/20261124-0942-a-changeset-file-says-it-is-being-edited/plan.md
  - plans/host/20261202-0142-branch-changes-picks-its-base/plan.md
refs:
  - git://56177b1ec - the last commit that holds .project/briefs/the-working-set-keeps-and-undoes-an-agents-edits.md
  - "[code://packages/sdk/src/sessions/changes.ts#L416-L541](../../../../packages/sdk/src/sessions/changes.ts#L416-L541) - ahpd's operations and their ids"
  - "[code://packages/sdk/src/sessions/changes.ts#L568-L580](../../../../packages/sdk/src/sessions/changes.ts#L568-L580) - what each turn changed, held in memory"
  - "[code://packages/sdk/src/sessions/changes.ts#L893-L905](../../../../packages/sdk/src/sessions/changes.ts#L893-L905) - `capturedFor`, the sides an operation on a captured scope reads"
  - "[code://packages/sdk/src/sessions/changes.ts#L2011-L2046](../../../../packages/sdk/src/sessions/changes.ts#L2011-L2046) - `discard` and `revert`, and the `discarded` answer the agent is told"
  - "[code://packages/sdk/src/sessions/changes.ts#L1555-L1585](../../../../packages/sdk/src/sessions/changes.ts#L1555-L1585) - the session's scopes"
  - "[code://packages/sdk/src/sessions/checkpoints.ts#L52-L55](../../../../packages/sdk/src/sessions/checkpoints.ts#L52-L55) - the refs under `refs/agents/<session>/`, removed with the session"
  - "[code://packages/sdk/src/host/changesets.ts#L124-L140](../../../../packages/sdk/src/host/changesets.ts#L124-L140) - a scope's catalogue entry on the session channel"
  - "[code://packages/sdk/src/host/resourcemethods.ts#L355-L410](../../../../packages/sdk/src/host/resourcemethods.ts#L355-L410) - the invoke checks, the lanes and the nonce check"
  - "[code://packages/sdk/src/types/changes.ts#L99-L113](../../../../packages/sdk/src/types/changes.ts#L99-L113) - a target's `range`, typed and never read"
  - "[code://packages/sdk/src/host/tooling.ts#L3152-L3170](../../../../packages/sdk/src/host/tooling.ts#L3152-L3170) - `discardedNotes`, how the agent hears of an undo"
  - "[code://UPSTREAM.md#L81-L83](../../../../UPSTREAM.md#L81-L83) - Pass 8's open Changesets box"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/changesetUri.ts#L119-L146 - the `working-set` kind, kept out of a chat's catalogue
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentHostAcceptChangesOperationProvider.ts#L28-L39 - Accept Changes on a file or a range
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/workbench/contrib/sessions/providers/agentHost/AGENT_HOST_SESSIONS_PROVIDER.md#L146-L150 - what Discard Changes does on the Working Set
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/workbench/contrib/chat/browser/agentSessions/agentHost/agentHostEditReview.ts#L831-L880 - the editor review sends a range for one hunk
  - "file:///github/ahpapp/src/useSession.ts - ahpapp invokes `revert` only when the operation list holds it, at line 588, ahpapp `edd4e3a`"
---

## Goal

A session has a Working Set: the agent's edits that the person has not kept yet.
Accept Changes keeps a file or a range, and Discard Changes undoes only the agent's edits since the last keep.
The person's own changes stay, and a keep survives a restart.
A VS Code editor window's Keep and Undo run on these two operations.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.
The facts were checked at `56177b1ec`.

### Searches performed

- `rg "working-set|accept-changes|discard-changes" packages` - nothing.
- `rg "'range'" packages/sdk/src/sessions` - no operation declares the `range` scope.
- `rg "revert" /github/ahpapp/src` - ahpapp invokes `revert` by id, at `useSession.ts:588`.

### Runtime path

```
tool edit seen -> captured sides per turn -> Working Set rows (edits since the last keep)
accept-changes -> keep record stored -> row leaves
discard-changes -> agent's edits since the keep undone -> discarded note to the agent -> row leaves
```

### Gaps

- No Working Set changeset, and no keep.
- `revert` writes back the whole `before` side, losing the person's later changes.
- No operation takes a range.
- A turn's edits are held in memory only.

## Answers

| What | Source | Task |
| --- | --- | --- |
| The session channel advertises `working-set`, "Working Set", not projected into a chat's catalogue | Softov, 2026-12-01, in the brief | 01 |
| The Working Set lists the agent's edits since the last keep; other changes go into the file's baseline | Softov, 2026-12-01, in the brief | 01 |
| A file whose edits spell its path two ways is listed once | git://e4dd32ba28c4 | 01 |
| ahpd uses VS Code's ids `accept-changes` and `discard-changes` | Softov, 2026-12-01, in the brief | 02, 03 |
| Both take a file target and a range target | Softov, 2026-12-01: "File and range" | 02, 03 |
| Both check the file's nonce and run one at a time per channel | Softov, 2026-12-01, in the brief | 02, 03 |
| A keep is stored and survives a restart | Softov, 2026-12-01: "Yes, stored" | 02 |
| A keep is stored in git under `refs/agents/<session>/kept`, beside the checkpoints, and removed with them | (defaulted: the checkpoints' store and lifetime, [code://packages/sdk/src/sessions/checkpoints.ts#L52-L55](../../../../packages/sdk/src/sessions/checkpoints.ts#L52-L55)) | 02 |
| In a folder with no git, a keep is stored in the session store, beside the session's own record, and removed with the session | Softov, 2026-12-01: "In the session store" | 02 |
| Discard Changes removes a file the session created | Softov, 2026-12-01, in the brief | 03 |
| `discard-changes` on Uncommitted restores from Git, as `discard` does | Softov, 2026-12-01, in the brief: the id table | 04 |
| `discard` and `revert` stay advertised beside the new ids until ahpapp moves | Softov, 2026-12-01: "Keep them advertised" | 04 |
| `discard-changes` on Session Changes and This Turn is plan [an-undo-keeps-the-persons-own-edits](../20261202-0142-an-undo-keeps-the-persons-own-edits/plan.md) | Softov, 2026-12-01: "Agent's edits only" | - |

## Proposed architecture

- **Data flow** - the captured sides of each turn feed the Working Set. A keep is the file's content, stored under the session's refs.
- **State flow** - accept and discard change the Working Set rows and then Session Changes, through the changeset actions the host already sends.
- **Layer responsibilities** - sdk sessions: rows, keeps, accept and discard · sdk host: catalogue, invoke and nonce checks.
- **Source-of-truth files** - [`code://packages/sdk/src/sessions/changes.ts`](../../../../packages/sdk/src/sessions/changes.ts)

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - the-session-advertises-its-working-set](task-01-the-session-advertises-its-working-set.md) | done | - |
| [02 - accept-changes-keeps-a-file](task-02-accept-changes-keeps-a-file.md) | done | 01 |
| [03 - discard-changes-undoes-agent-edits](task-03-discard-changes-undoes-agent-edits.md) | done | 02 |
| [04 - the-old-ids-stay-advertised](task-04-the-old-ids-stay-advertised.md) | done | 03 |

## Risks and tradeoffs

- After a restart the turn edits held in memory are gone. - The Working Set rebuilds from the checkpoints and the stored keeps.
- While the aliases stay, a VS Code window shows two buttons on Uncommitted rows. - They go when ahpapp moves to `discard-changes`.

## Resume state

- **Done so far:** tasks 01 to 04. The session advertises its Working Set, Accept Changes keeps a file or a range, Discard Changes undoes the agent's hunks and leaves the person's lines, and Uncommitted offers `discard-changes` beside `discard`.
- **Next action:** none. The tasks are built; the final checklist waits on a whole-suite run and `check-windows`.
- **Open questions:** none.
- **Watch out for:** VS Code reads the `working-set` entry from the session channel only, and never from a chat's catalogue.

## Final verification checklist

- [ ] A session with agent edits advertises a Working Set that lists only those edits.
- [ ] Accept Changes on a hunk keeps that hunk, and the file stays listed with its other hunks.
- [ ] Discard Changes keeps a line the person added after the agent's edit.
- [ ] A kept file stays kept after a restart.
- [ ] ahpapp's revert button still shows.
- [ ] The sdk suite passes, and `check-windows` passes.
