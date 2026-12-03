---
title: Branch Changes offers Commit on its base
status: todo
depends: [task-02-branch-changes-diffs-its-base.md]
layer: "sdk sessions"
refs:
  - "[code://packages/sdk/src/sessions/changes.ts#L1857-L1880](../../../../packages/sdk/src/sessions/changes.ts#L1857-L1880) - `operations`, Commit on Uncommitted only"
  - "[code://packages/sdk/src/types/sessions.ts#L68-L86](../../../../packages/sdk/src/types/sessions.ts#L68-L86) - a worktree with no `branch` continued its base"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentHostCommitOperationProvider.ts#L35-L100 - `isOnBaseBranchWithoutOutgoingCommits`
---

## Objective

Branch Changes offers Commit when the owner has one repository and works on its base branch with nothing outgoing.
In that case the Branch rows are the uncommitted changes, so Commit commits what the rows show.

## Files

- `UPDATE: packages/sdk/src/sessions/changes.ts:1857-1880` - Commit on the Branch scope under VS Code's check, with the same confirmation as on Uncommitted.
- `UPDATE: packages/sdk/test/changes-branch.test.ts` - a session on its local base, on a remote base that is its upstream, and on a branch with an outgoing commit.

## Steps

1. Offer Commit on Branch when the checked-out branch is the local base and has no commit the base lacks.
2. Offer it when the base is remote, is the branch's upstream, and nothing is outgoing.
3. Leave it out for a scope of several repositories.
4. Run the same commit as on Uncommitted.
5. Write the three cases.

## Validation

- `changes-branch.test.ts`: a worktree session that continued `main` offers Commit on Branch, and the commit takes the shown files.
- `changes-branch.test.ts`: a branch with one outgoing commit does not offer it.
- Run the sdk suite through the test queue. It passes.

## Resume
