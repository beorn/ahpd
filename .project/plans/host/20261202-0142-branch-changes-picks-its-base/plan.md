---
title: Branch Changes picks its base
domain: host
status: planned
priority: medium
created: 2026-12-02
revalidated: 2026-12-02
requires:
  - plans/host/20261129-1021-a-remote-base-is-fetched-before-the-cut/plan.md
  - plans/host/20261124-0942-a-changeset-file-says-it-is-being-edited/plan.md
refs:
  - git://56177b1ec - the last commit that holds .project/briefs/branch-changes-picks-its-base.md
  - "[code://packages/sdk/src/host/changesets.ts#L102-L127](../../../../packages/sdk/src/host/changesets.ts#L102-L127) - `baseOf` and `cutOf`: the base given today is the cut commit"
  - "[code://packages/sdk/src/sessions/changes.ts#L1011-L1020](../../../../packages/sdk/src/sessions/changes.ts#L1011-L1020) - `mergeBaseOf`, which prefers `origin/<base>` over a local base"
  - "[code://packages/sdk/src/sessions/changes.ts#L1523-L1552](../../../../packages/sdk/src/sessions/changes.ts#L1523-L1552) - `scopes`: Branch Changes only where a base is given"
  - "[code://packages/sdk/src/sessions/changes.ts#L1857-L1880](../../../../packages/sdk/src/sessions/changes.ts#L1857-L1880) - `operations`: Commit on Uncommitted only"
  - "[code://packages/sdk/src/sessions/changes.ts#L1336-L1352](../../../../packages/sdk/src/sessions/changes.ts#L1336-L1352) - a `data:application/json` follow-up, the shape `list-base-branches` answers in"
  - "[code://packages/sdk/src/host/facts.ts#L130-L135](../../../../packages/sdk/src/host/facts.ts#L130-L135) - `baseBranchName`, the worktree's base where it has one"
  - "[code://packages/sdk/src/repo/git.ts#L144-L176](../../../../packages/sdk/src/repo/git.ts#L144-L176) - the Git facts of a folder: default branch, upstream, ahead and behind"
  - "[code://packages/sdk/src/types/sessions.ts#L68-L86](../../../../packages/sdk/src/types/sessions.ts#L68-L86) - `StoredWorktree`, with `base`, `branch` and `commit`"
  - "[code://packages/sdk/src/host/lifecycle.ts#L1657-L1716](../../../../packages/sdk/src/host/lifecycle.ts#L1657-L1716) - `cutTree`, where the base is recorded"
  - "[code://packages/server/src/rootconfig.ts#L38-L46](../../../../packages/server/src/rootconfig.ts#L38-L46) - the daemon keys and the live ones, where `branchChangesBase` goes"
  - "[code://packages/sdk/src/host/actions.ts#L636-L637](../../../../packages/sdk/src/host/actions.ts#L636-L637) - how a live daemon key such as `archiveDirtyWorktree` is read"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/meta/vscode/agentBaseBranchOperationMeta.ts#L11-L62 - the two operation ids, `vscode.baseBranchRef`, and the answer
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentHostBaseBranchOperationProvider.ts#L39-L114 - where the two are offered, and what set records
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/state/sessionState.ts#L1346-L1354 - `baseBranchName` and `baseBranchRef`
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentHostCommitOperationProvider.ts#L35-L100 - Commit on Branch in the base branch case
  - git://4c114c231a94 - VS Code's exact diff, and one parser from a full ref and the remotes to a local or remote base
  - "git://661626d0e72f - VS Code 1.148.0, whose `changesView.ts#L814-L817` labels the row from `baseBranchFullName` only"
---

## Goal

A person picks the base Branch Changes compares against, from a window or ahpw.
Branch Changes compares against that base exactly as recorded, and a folder session gets it too.
Branch Changes offers Commit when the session works on its base branch with nothing outgoing.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.
The facts were checked at `56177b1ec`.

### Searches performed

- `rg "list-base-branches|set-base-branch|baseBranchRef|baseBranchFullName" packages` - nothing.
- `rg "branchChangesBase" packages` - nothing.

### Runtime path

```
cutTree or session start -> recorded base ref -> changesets.ts base -> changes.ts mergeBaseOf -> Branch rows
set-base-branch -> recorded base ref -> Git state baseBranchRef -> window label and diff
```

### Gaps

- The base is the cut commit, and `mergeBaseOf` turns `main` into `origin/main` where that exists.
- A folder session has no Branch Changes.
- No operation lists or sets a base.
- The Git state has no `baseBranchRef` and no `baseBranchFullName`.

## Answers

| What | Source | Task |
| --- | --- | --- |
| The Branch changeset offers `list-base-branches` and `set-base-branch` in VS Code's ids and shapes, also during a turn | Softov, 2026-12-01, in the brief | 03 |
| Neither is offered on a scope of several folders | https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentHostBaseBranchOperationProvider.ts#L39-L114 | 03 |
| A set base is recorded with the session, or with the chat that owns the changeset, and survives a restart | Softov, 2026-12-01, in the brief | 03 |
| The base is recorded as a full ref, worktree and folder sessions both | git://4c114c231a94 | 01 |
| One parser turns a recorded base and the remotes into a local or remote base; the remote-base plan's split is that parser | (defaulted: one parser, shared with `fetchBranch`) | 01 |
| Branch Changes, its review baseline and Create PR diff against the recorded base exactly | Softov, 2026-12-01, in the brief | 02 |
| A setting picks the base when none is set: `ref` (the recorded ref) or `cut` (the cut commit), default `ref` | Softov, 2026-12-01, in the brief | 02 |
| The setting is the live daemon key `branchChangesBase` | (defaulted: as `archiveDirtyWorktree`, [code://packages/server/src/rootconfig.ts#L38-L46](../../../../packages/server/src/rootconfig.ts#L38-L46)) | 02 |
| The Git state carries `baseBranchRef` and also `baseBranchFullName` | Softov, 2026-12-01: "Send both" | 02 |
| `baseBranchRef` is the full ref, and `baseBranchFullName` is the same base as a short name with its remote, such as `origin/main` | git://661626d0e72f - `sessionState.ts#L1334-L1335` at the 1.148.0 tag | 02 |
| `baseBranchName` stays the branch name with no remote | https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/state/sessionState.ts#L1346-L1354 | 02 |
| Commit is offered on Branch Changes on the base branch with no outgoing commits | Softov, 2026-11-30, in the brief | 04 |
| A folder session gets Branch Changes, against its recorded base or the default branch's remote branch | Softov, 2026-12-01: "Yes, as VS Code" | 05 |
| Create PR on a branch with no upstream needs nothing: ahpd has no Sync to hand it to | [code://packages/sdk/src/sessions/changes.ts#L1857-L1880](../../../../packages/sdk/src/sessions/changes.ts#L1857-L1880) | - |

## Proposed architecture

- **Data flow** - the recorded base ref lives in the session store, beside the worktree record; the changesets read it through `changesets.ts`.
- **State flow** - `set-base-branch` writes the store and asks the Git state and the Branch rows to be read again.
- **Layer responsibilities** - sdk repo: parser and branch list · sdk sessions: diff and operations · sdk host: record and Git state · server: the key.
- **Source-of-truth files** - [`code://packages/sdk/src/host/changesets.ts`](../../../../packages/sdk/src/host/changesets.ts)

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - the-base-is-recorded-as-a-full-ref](task-01-the-base-is-recorded-as-a-full-ref.md) | todo | - |
| [02 - branch-changes-diffs-its-base](task-02-branch-changes-diffs-its-base.md) | todo | 01 |
| [03 - the-base-is-listed-and-set](task-03-the-base-is-listed-and-set.md) | todo | 02 |
| [04 - branch-changes-offers-commit-on-base](task-04-branch-changes-offers-commit-on-base.md) | todo | 02 |
| [05 - a-folder-session-gets-branch-changes](task-05-a-folder-session-gets-branch-changes.md) | todo | 02 |

## Risks and tradeoffs

- Under `ref`, a session's Branch rows move when the remote branch is fetched again. - `cut` keeps today's behaviour for a deployment that wants it.
- A folder session in a busy repository gets one more changeset to read. - It is read on the same events as Uncommitted.

## Resume state

- **Done so far:** nothing.
- **Next action:** [task-01-the-base-is-recorded-as-a-full-ref.md](task-01-the-base-is-recorded-as-a-full-ref.md), after the remote-base plan is built.
- **Open questions:** none.
- **Watch out for:** `config.branch` stays the short name a client sends, because `cutTree` and `fetchBranch` read it; the full ref is a second record.

## Final verification checklist

- [ ] A session that recorded `main` diffs against the local `main`, and one that recorded `origin/main` against `origin/main`.
- [ ] `list-base-branches` answers every local and remote branch as a full ref, newest first, with the default.
- [ ] `set-base-branch` during a turn changes the Branch rows and survives a restart.
- [ ] A 1.148 window labels the row "Branch → origin/main".
- [ ] A worktree session that continued its base offers Commit on Branch Changes.
- [ ] A folder session shows Branch Changes.
- [ ] The sdk suite passes, and `check-windows` passes.
