---
title: Worktrees do not get stuck - implemented
date: 2026-12-02
refs:
  - git://e9496b45f02b39c3d554d5626c1430e05a0ec868
  - "[code://packages/sdk/src/repo/worktrees.ts](../../../../packages/sdk/src/repo/worktrees.ts)"
  - "[code://packages/sdk/src/host/lifecycle.ts](../../../../packages/sdk/src/host/lifecycle.ts)"
---

A session's worktree no longer gets stuck or loses work in four cases.
A kept commit skips signing and hooks.
A forced removal keeps the work.
A missing git-lfs no longer fails the start.
A known failure of `git worktree add` says why.
Each follows VS Code's host at `9f04a0193e28`.

## What was built

- [`code://packages/sdk/src/repo/worktrees.ts`](../../../../packages/sdk/src/repo/worktrees.ts) - the kept commit runs with `--no-gpg-sign --no-verify`, and retries as `ahpd <ahpd@localhost>` when the person has no identity.
- [`code://packages/sdk/src/repo/worktrees.ts`](../../../../packages/sdk/src/repo/worktrees.ts) - a forced removal first commits the non-ignored work under `refs/vscode-preserved-worktrees/<uuid>`, and the log names the ref and how to recover it.
- [`code://packages/sdk/src/repo/worktrees.ts`](../../../../packages/sdk/src/repo/worktrees.ts) - a registered worktree whose `.git` file is missing is refused, not deleted.
- [`code://packages/sdk/src/repo/worktrees.ts`](../../../../packages/sdk/src/repo/worktrees.ts) - when git-lfs is missing, the add runs again with the LFS filters cleared and `-B`, and the index is refreshed.
- [`code://packages/sdk/src/repo/worktrees.ts`](../../../../packages/sdk/src/repo/worktrees.ts) - `git worktree add` runs in the C locale, and a known failure is answered in VS Code's words.
- [`code://packages/sdk/src/host/lifecycle.ts`](../../../../packages/sdk/src/host/lifecycle.ts) - the session starts with pointer files, its chat shows the `worktreeGitLfsUnavailable` notice, and the agent is told on its next turn.
- [`code://packages/sdk/src/host/tooling.ts`](../../../../packages/sdk/src/host/tooling.ts) - the pointer-file line goes through `turnInstructions`.
- [`code://docs/sdk/SESSIONS.md`](../../../../docs/sdk/SESSIONS.md) - the behaviour is documented.

## Verified

- `worktrees.test.ts`, `worktree-removals.test.ts`, `worktree-git-lfs.test.ts` and `worktree-add-failures.test.ts` cover the four cases.
- The sdk, server and computer suites pass locally.
- Two computer cases, `computer-far-docker` and `computer-git-fetch`, failed once under load and passed alone.

## Departures from the plan

- The first build could not read VS Code's sources.
- The review compared it with them and brought the git-lfs check, the index refresh, the texts and the missing `.git` refusal in line.
