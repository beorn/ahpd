---
title: A remote base is fetched before the cut - implemented
date: 2026-12-02
refs:
  - git://5981a009ce01fdd0665087a3b6b314e4bc4a0dea
  - "[code://packages/sdk/src/repo/worktrees.ts](../../../../packages/sdk/src/repo/worktrees.ts)"
  - "[code://packages/sdk/src/host/lifecycle.ts](../../../../packages/sdk/src/host/lifecycle.ts)"
  - "[code://packages/sdk/src/types/worktrees.ts](../../../../packages/sdk/src/types/worktrees.ts)"
---

A worktree session on a remote branch, such as `origin/main`, now fetches that branch from its remote before the tree is cut.
The tree starts from what the remote holds now, not from the last fetch.

## What was built

- [`code://packages/sdk/src/types/worktrees.ts`](../../../../packages/sdk/src/types/worktrees.ts) - the `Worktrees` port gains an optional `fetchBranch`, so a port without it cuts as before.
- [`code://packages/sdk/src/repo/worktrees.ts`](../../../../packages/sdk/src/repo/worktrees.ts) - `fetchBranch` answers `local` for `HEAD`, a local branch or a name with no remote ref.
- Otherwise it splits the base at the longest remote name and runs `git fetch --quiet <remote> <branch>`, bounded at 60 s.
- [`code://packages/sdk/src/host/lifecycle.ts`](../../../../packages/sdk/src/host/lifecycle.ts) - `cutTree` calls it before `git worktree add`.
- A failed fetch is one warning line, and the cut goes on from the ref as it is.
- A remote ref whose remote left the configuration is cut as it stands.
- [`code://docs/sdk/SESSIONS.md`](../../../../docs/sdk/SESSIONS.md) - the behaviour is documented.

## Verified

- `worktree-remote-base.test.ts` has 3 cases with a bare remote.
- The sdk and computer suites pass locally.

## Departures from the plan

- none.
