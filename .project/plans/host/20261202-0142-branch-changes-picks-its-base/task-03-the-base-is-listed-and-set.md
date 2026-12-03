---
title: The base is listed and set
status: done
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

Done on 2026-12-02.

- `baseCandidates(repository)` in `repo/worktrees.ts` answers `{ refs, defaultRef? }`: `for-each-ref --sort=-committerdate` over `refs/heads` and `refs/remotes`, each remote's `HEAD` left out. The default is the default branch as a full ref. The `defaultBranch` and `baseRefOf` logic is now module-level `defaultBranchOf` and `refOfBase`, shared by the port methods and `baseCandidates`.
- `list-base-branches` answers the candidates as the `data:application/json,` follow-up. `set-base-branch` reads `_meta['vscode.baseBranchRef']`, refuses a ref the picker could not have listed with `INVALID_PARAMS`, and returns `{ baseBranchRef }`.
- `ChangesetOperationResult.baseBranchRef` carries the choice to the host. `changesets.baseSet(channel, ref)` writes `kept.setBaseRef` with the session or the chat that owns the changeset. `resourcemethods.ts` records it before the invoke's own re-read of the Git state and the rows.
- Both run during a turn: `operationsOf` leaves them `idle` while a session is busy. The invoke gate lets the two ids through where every other operation is refused.
- The store's memory `rowOf` now writes `baseRef` and `chatBaseRefs`, which the file store's `rowOf` and `load` already handled. The restart test caught that the round trip was half done.
- Tests pass: `changes-base-branch.test.ts` (list, set, a refused ref, the rows moving to the chosen base, restart). `operations`, `sessions`, `changes-branch`, `git`, `worktrees`, `changes-review`, `changes-refresh` and `chat-changesets` still pass.
- Typecheck and `pnpm boundary` pass. `docs/sdk/SESSIONS.md` names the two operations.
- Review fix, 2026-12-02: the labels, descriptions and refusals are VS Code's at `9f04a0193e28` (`agentHostBaseBranchOperationProvider.ts`): "List Base Branches", "Change Base Branch", "Select a base branch." and "Branch Changes cannot compare against '<ref>'."
