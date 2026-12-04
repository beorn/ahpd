---
title: Branch Changes picks its base - implemented
date: 2026-12-02
refs:
  - git://5baab5bf7636cf23b9bf5b4c4e2bcfc1582beacd
  - "[code://packages/sdk/src/sessions/changes.ts](../../../../packages/sdk/src/sessions/changes.ts) - Branch Changes against the recorded base"
  - "[code://packages/sdk/src/host/changesets.ts](../../../../packages/sdk/src/host/changesets.ts) - the base operations and Commit"
---

A person can pick the base Branch Changes compares against, from a window or ahpw.
Branch Changes compares against that base exactly as recorded, and a folder session gets it too.

## What was built

- A session records its base as a full ref, such as `refs/remotes/origin/main`. Its Git state carries `baseBranchRef` and `baseBranchFullName`.
- [`code://packages/sdk/src/sessions/changes.ts`](../../../../packages/sdk/src/sessions/changes.ts) - Branch Changes, its review baseline and Create PR diff against the recorded ref. The live daemon key `branchChangesBase` is `ref` by default, and `cut` keeps the old diff against the cut commit.
- [`code://packages/sdk/src/host/changesets.ts`](../../../../packages/sdk/src/host/changesets.ts) - List Base Branches and Change Base Branch, with VS Code's labels and refusals. A ref the picker could not have listed is refused.
- The same changeset offers Commit when the session works on its base with nothing outgoing.
- A folder session in a git repository gets a Branch Changes changeset. Its row's counts stay its Session Changes.
- [`code://packages/server/src/rootconfig.ts`](../../../../packages/server/src/rootconfig.ts) - the `branchChangesBase` key.

## Verified

- [`code://packages/sdk/test/changes-base-branch.test.ts`](../../../../packages/sdk/test/changes-base-branch.test.ts) and [`code://packages/sdk/test/changes-branch.test.ts`](../../../../packages/sdk/test/changes-branch.test.ts) cover the base, the operations and Commit.
- `git.test.ts`, `worktrees.test.ts` and `server-root-config.test.ts` cover the ref parser, the record and the key.
- Typecheck, boundary, and the sdk, server and computer suites passed before the rebase. After it, typecheck and both Branch Changes test files pass.

## Departures from the plan

- The operation labels, descriptions and errors use VS Code's words. The review changed them.
