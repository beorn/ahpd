---
title: Branch Changes diffs its base
status: todo
depends: [task-01-the-base-is-recorded-as-a-full-ref.md]
layer: "sdk sessions, sdk host, server"
refs:
  - "[code://packages/sdk/src/sessions/changes.ts#L1011-L1020](../../../../packages/sdk/src/sessions/changes.ts#L1011-L1020) - `mergeBaseOf`"
  - "[code://packages/sdk/src/host/changesets.ts#L102-L127](../../../../packages/sdk/src/host/changesets.ts#L102-L127) - `baseOf` and `cutOf`"
  - "[code://packages/sdk/src/host/facts.ts#L130-L135](../../../../packages/sdk/src/host/facts.ts#L130-L135) - the Git state's base"
  - "[code://packages/sdk/src/repo/git.ts#L144-L176](../../../../packages/sdk/src/repo/git.ts#L144-L176) - ahead and behind"
  - "[code://packages/server/src/rootconfig.ts#L38-L46](../../../../packages/server/src/rootconfig.ts#L38-L46) - the daemon keys"
  - "[code://packages/server/src/config.ts#L364](../../../../packages/server/src/config.ts#L364) - the config type, beside `archiveDirtyWorktree`"
  - "[code://packages/sdk/src/host/actions.ts#L636-L637](../../../../packages/sdk/src/host/actions.ts#L636-L637) - a live key read into the host context"
---

## Objective

Branch Changes, its review baseline and Create PR diff against the recorded base, exactly as recorded.
The live daemon key `branchChangesBase` picks `ref` or `cut` when no base was set, and defaults to `ref`.
The Git state carries `baseBranchRef` and `baseBranchFullName`.

## Files

- `UPDATE: packages/sdk/src/sessions/changes.ts:1011-1020` - `mergeBaseOf` takes the full ref as given, with no `origin/` swap, and falls back to `HEAD`.
- `UPDATE: packages/sdk/src/host/changesets.ts:102-127` - the base handed to the changes is the set base, else the recorded ref under `ref`, else the cut commit under `cut`.
- `UPDATE: packages/sdk/src/host/facts.ts:130-135` - `baseBranchRef` and `baseBranchFullName` beside `baseBranchName`, which loses its remote.
- `UPDATE: packages/sdk/src/repo/git.ts:144-176` - commits ahead are counted against the base ref when one is given.
- `UPDATE: packages/sdk/src/types/host.ts:973` - `branchChangesBase?: 'ref' | 'cut'` on the host options.
- `UPDATE: packages/sdk/src/host/actions.ts:636-637` - the live key is read into the context.
- `UPDATE: packages/server/src/config.ts:364` - the key's type.
- `UPDATE: packages/server/src/rootconfig.ts:38-46` - the key in `DAEMON_KEYS` and `LIVE`.
- `UPDATE: packages/sdk/test/changes-branch.test.ts` - a local base, a remote base, a base that does not resolve, and `cut`.
- `UPDATE: docs/sdk/HOST.md` - the key, beside `archiveDirtyWorktree`.
- `UPDATE: docs/updates/v0_17.md` - one line in the 0.17 notes.

## Steps

1. Remove the `origin/` preference from `mergeBaseOf`, and keep its fall back to `HEAD`.
2. Give the changes the set base first, then the recorded ref or the cut commit by `branchChangesBase`.
3. Give the review baseline and Create PR's diff the same base.
4. Write `baseBranchRef` as the full ref Branch Changes compares against.
5. Write `baseBranchFullName` as the same base with its remote and no `refs/` prefix, such as `origin/main`.
6. Write `baseBranchName` as the branch name with no remote, for Create PR.
7. Count commits ahead against the base ref.
8. Add the key to the host options, the context, the server config and the two lists.
9. Write the cases and the docs.

## Validation

- `changes-branch.test.ts`: a recorded `main` that is behind `origin/main` diffs against the local `main`.
- `changes-branch.test.ts`: a recorded `origin/main` diffs against `origin/main`.
- `changes-branch.test.ts`: under `cut`, the rows are today's rows.
- The Git state of a session on `origin/main` carries `baseBranchRef: refs/remotes/origin/main`, `baseBranchFullName: origin/main` and `baseBranchName: main`.
- Run the sdk and server suites through the test queue. They pass.

## Resume
