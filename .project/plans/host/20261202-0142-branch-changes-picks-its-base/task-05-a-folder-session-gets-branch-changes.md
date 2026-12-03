---
title: A folder session gets Branch Changes
status: todo
depends: [task-02-branch-changes-diffs-its-base.md]
layer: "sdk host, sdk sessions"
refs:
  - "[code://packages/sdk/src/host/changesets.ts#L102-L127](../../../../packages/sdk/src/host/changesets.ts#L102-L127) - `baseOf`, none for a folder session today"
  - "[code://packages/sdk/src/sessions/changes.ts#L1523-L1552](../../../../packages/sdk/src/sessions/changes.ts#L1523-L1552) - `scopes`, which offers Branch only with a base"
  - "[code://packages/sdk/src/host/sessionconfig.ts#L75-L95](../../../../packages/sdk/src/host/sessionconfig.ts#L75-L95) - the `branch` seed a session starts with"
---

## Objective

A session working directly in a folder of a repository shows Branch Changes.
It compares with the base the session recorded, else with the default branch's remote branch, else the default branch.

## Files

- `UPDATE: packages/sdk/src/host/lifecycle.ts:1657-1716` - a folder session records its base ref at its start, as a worktree session does in `cutTree`.
- `UPDATE: packages/sdk/src/host/changesets.ts:102-127` - `baseOf` answers the folder session's ref.
- `UPDATE: packages/sdk/src/sessions/changes.ts:1523-1552` - the comment on folder sessions goes, since they now get a base.
- `UPDATE: packages/sdk/test/changes-branch.test.ts` - a folder session on a feature branch, and one on `main`.
- `UPDATE: docs/sdk/SESSIONS.md` - the counts paragraph says which changeset a folder session shows.

## Steps

1. Record the base ref of a folder session when it starts, from `config.branch` or the default branch.
2. Answer that ref from `baseOf` for a folder session.
3. Keep the row's diff stat on Session Changes for a folder session, as the docs say today.
4. Write the two cases and the docs sentence.

## Validation

- `changes-branch.test.ts`: a folder session on `feature` lists the files changed since `origin/main`.
- `changes-branch.test.ts`: a folder session on `main` with nothing outgoing lists the uncommitted files, and offers Commit after task 04.
- Run the sdk suite through the test queue. It passes.

## Resume
