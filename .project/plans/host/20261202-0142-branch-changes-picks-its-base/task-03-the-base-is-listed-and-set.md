---
title: The base is listed and set
status: todo
depends: [task-02-branch-changes-diffs-its-base.md]
layer: "sdk sessions, sdk host"
refs:
  - "[code://packages/sdk/src/sessions/changes.ts#L1857-L1880](../../../../packages/sdk/src/sessions/changes.ts#L1857-L1880) - `operations`"
  - "[code://packages/sdk/src/sessions/changes.ts#L1336-L1352](../../../../packages/sdk/src/sessions/changes.ts#L1336-L1352) - a `data:application/json` follow-up"
  - "[code://packages/sdk/src/host/resourcemethods.ts#L355-L372](../../../../packages/sdk/src/host/resourcemethods.ts#L355-L372) - the invoke checks and the operation lanes"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/meta/vscode/agentBaseBranchOperationMeta.ts#L11-L62 - the ids, the meta key and the answer
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentHostBaseBranchOperationProvider.ts#L39-L114 - where they are offered
---

## Objective

The Branch changeset offers `list-base-branches` and `set-base-branch`, in the `base-branch` group, on the changeset scope.
They run during a turn, and are not offered on a scope of several folders.

## Files

- `UPDATE: packages/sdk/src/sessions/changes.ts:1857-1880` - the two operations on the Branch scope, with VS Code's labels and group.
- `UPDATE: packages/sdk/src/repo/worktrees.ts:179-201` - `baseCandidates(repository)`: every local and remote branch as a full ref, newest commit first, and the default ref.
- `UPDATE: packages/sdk/src/host/resourcemethods.ts:355-372` - the two run during a turn, as they change only what the rows compare with.
- `UPDATE: packages/sdk/src/host/changesets.ts:102-127` - `set-base-branch` records the ref with the session or with the chat that owns the changeset, then the Git state and the rows are read again.
- `CREATE: packages/sdk/test/changes-base-branch.test.ts` - list, set, a ref not in the list, a restart, and a scope of several folders.
- `UPDATE: docs/sdk/SESSIONS.md` - the Branch Changes paragraph names the two operations.

## Steps

1. List the candidates with `git for-each-ref --sort=-committerdate refs/heads refs/remotes`, leaving out each remote's `HEAD`.
2. Answer `{refs, defaultRef?}` as a `data:application/json,` follow-up, as `prepare-pull-request` does.
3. Read the ref from `_meta['vscode.baseBranchRef']`, and refuse one that is not a candidate with `INVALID_PARAMS`.
4. Record the ref with the owner of the changeset through the store from task 01.
5. Read the Git state and the Branch rows again after the record.
6. Leave both out on a scope of several folders, and on a default chat outside the session folder.
7. Let both run while a turn runs.
8. Write the cases and the docs sentence.

## Validation

- `changes-base-branch.test.ts`: the list holds `refs/heads/main` and `refs/remotes/origin/main`, newest first, with the default.
- `changes-base-branch.test.ts`: a set ref changes the rows and is there after a restart.
- `changes-base-branch.test.ts`: the host refuses a ref not in the list, and the store keeps the old base.
- Run the sdk suite through the test queue. It passes.

## Resume
