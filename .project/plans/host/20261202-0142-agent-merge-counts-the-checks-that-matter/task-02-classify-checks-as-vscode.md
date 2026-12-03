---
title: Checks are classified as VS Code classifies them
status: todo
depends:
  - task-01-github-reads-the-checks-that-count.md
layer: "sdk"
refs:
  - "[code://packages/sdk/src/host/agentmerge.ts#L200-L222](../../../../packages/sdk/src/host/agentmerge.ts#L200-L222) - `classifyChecks`"
  - "[code://packages/sdk/src/host/agentmerge.ts#L347-L362](../../../../packages/sdk/src/host/agentmerge.ts#L347-L362) - the gate"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/github/common/pullRequestRequiredChecks.ts#L183-L231 - the classifier to port
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/agentMerge.ts#L1249-L1270 - unread suites keep the checks pending
---

## Objective

`classifyChecks` counts the checks VS Code counts, so the gate merges no pull request with a failed or missing check that matters.

## Files

- `UPDATE: packages/sdk/src/host/agentmerge.ts:200-222` - port `classifyRequiredPullRequestChecks` and `classifyAgentMergeRequiredChecks`.
- `UPDATE: packages/sdk/test/` - the Agent Merge suite; find it with `rg -ln "classifyChecks|mergePullRequest" packages/sdk/test`.

## Steps

1. With no required context, count every check and every expected suite with no check yet.
2. With required contexts, count each one; a context with no report is pending.
3. While a required check has not finished, count the jobs its `needs:` lists.
4. Once it has finished, let its own result decide.
5. When every check counts and GitHub refused the suites, answer pending, and keep the known failures.
6. Keep the gate as it is; it now reads the counted checks.

## Validation

- No protection and one failed check: the gate does not merge, and a repair turn starts.
- A required `gate` still running and a failed `build` it needs: `build` counts as failed.
- A finished `gate` that passed with a failed job: the gate passes.
- A required context with no report: pending.
- Refused suites with every check counting: pending, with the known failures kept.

## Resume

