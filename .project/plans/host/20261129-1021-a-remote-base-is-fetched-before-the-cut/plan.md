---
title: A remote base is fetched before the cut
domain: host
status: active
priority: medium
created: 2026-11-29
revalidated: 2026-11-29
refs:
  - git://5ccfae62e - the last commit that holds the brief `a-remote-base-is-fetched-before-the-cut.md`
  - "[code://packages/sdk/src/host/lifecycle.ts#L1657-L1716](../../../../packages/sdk/src/host/lifecycle.ts#L1657-L1716) - `cutTree`, which cuts from `config.branch` and fetches nothing"
  - "[code://packages/sdk/src/types/worktrees.ts#L89-L146](../../../../packages/sdk/src/types/worktrees.ts#L89-L146) - the `Worktrees` port, which has no fetch"
  - "[code://packages/sdk/src/repo/worktrees.ts#L180-L200](../../../../packages/sdk/src/repo/worktrees.ts#L180-L200) - `defaultBranch`, which already reads a repository's remotes"
  - https://github.com/microsoft/vscode/blob/6d819674258f/src/vs/platform/agentHost/node/shared/worktreeIsolation.ts#L1270-L1278 - VS Code fetches a remote branch before it cuts the worktree from it
---

## Goal

A session with worktree isolation on a remote branch, such as `origin/main`, starts from what the remote holds now.
The host fetches that branch before it cuts the worktree, as VS Code's host does.
A local branch is cut as it stands.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.
The facts were checked at `5ccfae62e`.

### Gaps

- `cutTree` passes `config.branch` to `git worktree add` with no fetch, so a remote branch is as old as the repository's last fetch.
- The `Worktrees` port has no way to fetch.

## Answers

| What | Source | Task |
| --- | --- | --- |
| Fetch a remote branch before the cut; cut a local branch and `HEAD` as they stand | Softov, 2026-11-29: "plan it", from the brief that follows VS Code | 01 |
| A failed fetch is one warning line, and the cut goes on from the ref as it is | https://github.com/microsoft/vscode/blob/6d819674258f/src/vs/platform/agentHost/node/shared/worktreeIsolation.ts#L1270-L1278 | 01 |
| A branch is remote when `refs/remotes/<name>` exists and `refs/heads/<name>` does not | (defaulted: a local branch named like `origin/x` is the local one, as git reads it) | 01 |
| The port gains an optional `fetchBranch`, so a port without it cuts as today | (defaulted: the port's other optional methods work the same way) | 01 |

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - a-remote-base-is-fetched-first](task-01-a-remote-base-is-fetched-first.md) | done | - |

## Risks and tradeoffs

- A fetch makes the cut slower, and needs the remote. - A failed or slow fetch is bounded, said once, and the cut goes on.

## Resume state

- **Done so far:** task-01, on 2026-12-02. A remote base is fetched before the cut, a local branch and `HEAD` are cut as they stand, and a failed fetch is one warning line.
- **Next action:** the reviewer runs the sdk suite and `check-windows`, and completes *Final verification checklist*.
- **Open questions:** none.
- **Watch out for:** the base is also what the session's changes are compared with; the fetch changes only where the tree starts.

## Final verification checklist

- [ ] A session on `origin/main` starts from the remote's newest commit, not the last fetched one.
- [ ] A session on `main` starts from the local `main` as it stands.
- [ ] A fetch that fails logs one line, and the session still starts.
- [ ] The sdk suite passes, and `check-windows` passes.
