---
title: A missing pull request is said
status: todo
depends: []
layer: "sdk"
refs:
  - "[code://packages/sdk/src/host/agentmerge.ts#L607-L636](../../../../packages/sdk/src/host/agentmerge.ts#L607-L636) - a tick with no pull request returns"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentMergeController.ts#L2054-L2075 - `agentMergeMissingPullRequestNotice`
---

## Objective

When no pull request turns up for the watched branch after five minutes, Agent Merge posts one notice that says so.

## Files

- `UPDATE: packages/sdk/src/host/agentmerge.ts:607-636` - note when the branch first had no pull request, and post once.
- `UPDATE: packages/sdk/test/` - the Agent Merge suite.

## Steps

1. Keep on the watch when a tick first found no pull request.
2. Post VS Code's notice once five minutes have passed with none.
3. Clear the state when a pull request turns up.

## Validation

- A branch with no pull request for five minutes gets one notice.
- A pull request found after four minutes gives no notice.

## Resume

