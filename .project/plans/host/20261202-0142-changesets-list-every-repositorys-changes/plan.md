---
title: Changesets list every repository's changes
domain: host
status: active
priority: medium
created: 2026-12-02
revalidated: 2026-12-02
requires:
  - plans/host/20261202-0142-each-folder-has-its-own-git-state/plan.md
refs:
  - git://56177b1ec - the last commit that holds .project/briefs/a-chats-folders-change-and-each-folder-has-its-own-git.md
  - "[code://packages/sdk/src/host/changesets.ts#L88-L92](../../../../packages/sdk/src/host/changesets.ts#L88-L92) - `dirOf`, the first folder only"
  - "[code://packages/sdk/src/host/changesets.ts#L124-L140](../../../../packages/sdk/src/host/changesets.ts#L124-L140) - the catalogue, built for one folder"
  - "[code://packages/sdk/src/sessions/changes.ts#L910-L925](../../../../packages/sdk/src/sessions/changes.ts#L910-L925) - `look`, one `git status` of one folder"
  - git://5df8174c8510 - VS Code lists every repository's changes, with `vscode.changesetFolderFailures`
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/meta/vscode/agentChangesetFolderFailuresMeta.ts#L6-L50 - `vscode.changesetFolderFailures`, by changeset URI
---

## Goal

The Uncommitted, Branch and turn changesets of a session of several folders list the changes of every repository in them.
A repository that fails is left out and named, and the changeset fails only when all of them fail.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.
The facts were checked at `56177b1ec`.

### Searches performed

- `rg "changesetFolderFailures" packages` - nothing.

### Runtime path

```
changeset read -> each repository of the session's folders (at most 16) -> git status and diff, 5 at a time -> merged rows -> failures under vscode.changesetFolderFailures
```

### Gaps

- The changesets read the first folder only.

## Answers

| What | Source | Task |
| --- | --- | --- |
| Uncommitted, Branch and turn changesets list every repository's changes, with VS Code's bounds | Softov, 2026-12-01, in the brief | 01 |
| At most 16 repositories, five Git diffs at a time | Softov, 2026-12-01, in the brief, from VS Code `5df8174c8510` | 01 |
| A repository that fails is named in `vscode.changesetFolderFailures`, keyed by changeset URI; the changeset fails only when all fail | Softov, 2026-12-01, in the brief | 01 |
| ahpd does not serve a folder's own changeset scope | Softov, 2026-12-01, in the brief: "It does not ask ahpd for a folder's own scope" | - |
| Base branch operations are not offered on a scope of several folders | [plans/host/20261202-0142-branch-changes-picks-its-base/plan.md](../20261202-0142-branch-changes-picks-its-base/plan.md) | - |

## Proposed architecture

- **Data flow** - the changeset source reads each repository with the one-folder `look`, and the host merges the rows by URI.
- **Layer responsibilities** - sdk host: the repositories of a session and the merge · sdk sessions: one folder's read as today.
- **Source-of-truth files** - [`code://packages/sdk/src/host/changesets.ts`](../../../../packages/sdk/src/host/changesets.ts)

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - a-changeset-merges-its-repositories](task-01-a-changeset-merges-its-repositories.md) | done | - |

## Risks and tradeoffs

- A session of many repositories reads slower. - The bounds of 16 and five cap it.

## Resume state

- **Done so far:** task 01 is built: every repository is read and merged, and a failed one is named.
- **Next action:** none; the plan's one task is done and the plan waits for the reviewer.
- **Open questions:** none.
- **Watch out for:** operations on a merged row run in the row's own repository.

## Final verification checklist

- [ ] A session of two repositories lists the changes of both in Uncommitted.
- [ ] A repository that fails is named, and the other's rows still show.
- [ ] The sdk suite passes, and `check-windows` passes.
