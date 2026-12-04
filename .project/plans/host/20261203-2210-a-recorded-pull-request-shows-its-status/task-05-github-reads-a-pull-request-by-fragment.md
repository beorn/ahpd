---
title: GitHub reads a pull request by fragment
status: done
depends: []
layer: "sdk"
refs:
  - "[code://packages/sdk/src/types/github.ts#L52-L109](../../../../packages/sdk/src/types/github.ts#L52-L109) - `PullRequests`, the GitHub port"
  - "[code://packages/sdk/src/types/github.ts#L121-L248](../../../../packages/sdk/src/types/github.ts#L121-L248) - the core, checks, mergeability and thread types"
  - "[code://packages/sdk/src/repo/github.ts#L82-L90](../../../../packages/sdk/src/repo/github.ts#L82-L90) - `FEEDBACK_QUERY`: no author role, no comment URL, no `isOutdated`, no paging"
  - "[code://packages/sdk/src/repo/github.ts#L616-L672](../../../../packages/sdk/src/repo/github.ts#L616-L672) - `coreIn` and `mayMerge`"
  - "[code://packages/sdk/src/repo/github.ts#L673-L753](../../../../packages/sdk/src/repo/github.ts#L673-L753) - `feedbackOf`, over a token or `gh api graphql`"
  - "[code://packages/sdk/src/repo/github.ts#L754-L840](../../../../packages/sdk/src/repo/github.ts#L754-L840) - `checksIn`, which already reads VS Code's checks"
  - "[code://packages/sdk/src/repo/github.ts#L961-L992](../../../../packages/sdk/src/repo/github.ts#L961-L992) - `detailOf`, one read of everything"
  - "[code://packages/sdk/src/host/agentmerge.ts#L319-L378](../../../../packages/sdk/src/host/agentmerge.ts#L319-L378) - `isFeedbackAuthor` and `classifyChecks`, to be shared"
  - "[code://packages/sdk/src/host/agentmerge.ts#L387-L402](../../../../packages/sdk/src/host/agentmerge.ts#L387-L402) - Agent Merge's reads of the feedback rule"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/github/common/pullRequestQueryService.ts#L58-L158 - the thread and mergeability queries
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/github/common/pullRequestQueryService.ts#L762-L850 - mergeability normalized, and the merge group's failed checks
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/github/common/githubPullRequestService.ts#L80-L236 - the fragment value types
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/github/common/pullRequestFeedback.ts#L8-L19 - the feedback author rule
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/github/common/pullRequestRequiredChecks.ts#L132-L261 - the required checks, classified
---

## Objective

The GitHub port reads a pull request one fragment at a time: core, review threads, checks and mergeability.
Each comment carries its author's role, and mergeability carries the merge queue, the review decision and auto-merge.
A removal from the merge queue names the checks that failed there.
The feedback rule and the check classifier are shared, and Agent Merge reads them from the same place.

## Files

- `UPDATE: packages/sdk/src/types/github.ts:52-109` - add optional `core`, `reviewThreads`, `checks`, `mergeability` and `mergeGroupFailures` to `PullRequests`.
- `UPDATE: packages/sdk/src/types/github.ts:211-223` - `PullRequestMergeability` gains `reviewDecision`, `autoMerge`, `mergeQueueRequired`, `mergeQueueEntry`, `mergeQueueRemoval` and `complete`.
- `UPDATE: packages/sdk/src/types/github.ts:234-248` - a comment gains `authorAssociation`, `authorId` and `url`; a thread gains `isOutdated`, `diffSide` and `originalLine`.
- `UPDATE: packages/sdk/src/repo/github.ts:82-90` - the threads query reads VS Code's fields, 100 threads and 100 comments a page.
- `UPDATE: packages/sdk/src/repo/github.ts:673-753` - page threads and their comments to the end, and refuse a page whose head moved.
- `UPDATE: packages/sdk/src/repo/github.ts:961-992` - one function per fragment; `detail` composes them, so Agent Merge reads as before.
- `CREATE: packages/sdk/src/repo/pullrequestfeedback.ts` - `isPullRequestFeedbackAuthor`, VS Code's rule.
- `CREATE: packages/sdk/src/repo/requiredchecks.ts` - `classifyChecks`, moved, with `missing`, and the list of checks with the required ones that never reported.
- `UPDATE: packages/sdk/src/host/agentmerge.ts:319-378` - import both rules, and delete the local copies.
- `UPDATE: packages/sdk/test/github.test.ts` - the query cases.
- `CREATE: packages/sdk/test/requiredchecks.test.ts` - the classifier cases, moved and extended.
- `CREATE: packages/sdk/test/pullrequestfeedback.test.ts` - the feedback rule's cases.
- `UPDATE: packages/sdk/test/agentmerge-watch.test.ts` - authors carry their role.

## Steps

1. Add `authorAssociation`, `url` and `author { login ... on Bot { databaseId } ... on User { databaseId } }` to each comment, review and conversation comment.
2. Add `isOutdated`, `diffSide` and `originalLine` to each thread, as `pullRequestQueryService.ts#L58-L87` reads them.
3. Page threads 100 at a time, and a thread's comments 100 at a time through a second query.
4. Refuse the threads when the head changes between pages, as VS Code does.
5. Copy `isPullRequestFeedbackAuthor` into `pullrequestfeedback.ts`: an `OWNER`, `MEMBER` or `COLLABORATOR`, the Copilot account `175728472`, or a Copilot login.
6. Make Agent Merge's reads of threads, reviews and conversation comments call it.
7. Read mergeability with VS Code's GraphQL query `AgentHostPullRequestMergeability`, with `mergeQueue(branch:)` for the base branch.
8. Read `reviewDecision`, `autoMergeRequest { enabledAt }`, `viewerCanEnableAutoMerge` and `viewerCanUpdateBranch`.
9. Read `mergeQueueEntry { state position estimatedTimeToMerge }` and the last removal from the merge queue.
10. Derive `viewerCanMerge` from `viewerPermission`, as `pullRequestQueryService.ts#L762-L823` does.
11. Fall back to REST `pulls/{number}` where GraphQL lacks a field, mark the fragment incomplete, and grant no merge permission.
12. Read the checks that failed in the merge group after a removal for failed checks, once per merge group commit.
13. Read them again while they run, and after five minutes.
14. Move `classifyChecks` into `requiredchecks.ts` unchanged, and add the `missing` names to what it answers.
15. Add the checks list VS Code shows: every reported check, each unreported suite as `suite:<id>`, and each missing required check.
16. Make a missing required check a status context `required:<name>` with status `EXPECTED` and `required: true`.
17. Keep `detail` as the composition of the fragments, so every caller of `detail` reads what it read before.
18. Throw `GitHubSsoRefusal` from each fragment, as `detail` throws it today.

## Validation

- `github.test.ts` holds these cases, each after the VS Code case it names:
  - "the threads page to the end, with their comments", after [pullRequestQueryService.test.ts#L131-L232](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/github/test/node/pullRequestQueryService.test.ts#L131-L232).
  - "the threads fail when the head moves between pages", after [#L235-L278](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/github/test/node/pullRequestQueryService.test.ts#L235-L278).
  - "merge permission follows the viewer's permission", after [#L736-L780](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/github/test/node/pullRequestQueryService.test.ts#L736-L780).
  - "mergeability carries review decision and auto-merge", after [#L783-L827](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/github/test/node/pullRequestQueryService.test.ts#L783-L827).
  - "a queued pull request carries its queue entry", after [#L830-L880](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/github/test/node/pullRequestQueryService.test.ts#L830-L880).
  - "a removal names its reason and the merge group's failed checks, read once", after [#L883-L936](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/github/test/node/pullRequestQueryService.test.ts#L883-L936).
  - "the read of the merge group's checks repeats while they run", after [#L939-L977](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/github/test/node/pullRequestQueryService.test.ts#L939-L977).
  - "the REST fallback stays incomplete and grants no merge", after [#L1062-L1093](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/github/test/node/pullRequestQueryService.test.ts#L1062-L1093).
  - "a single sign-on refusal of any fragment names its page".
- `pullrequestfeedback.test.ts` copies [pullRequestFeedback.test.ts#L15-L23](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/github/test/common/pullRequestFeedback.test.ts#L15-L23) case for case.
- `requiredchecks.test.ts` holds the moved cases, and these:
  - "a required check's dependencies count until it finishes", after [pullRequestRequiredChecks.test.ts#L159-L178](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/github/test/common/pullRequestRequiredChecks.test.ts#L159-L178).
  - "every check counts when the base requires none", after [#L180-L195](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/github/test/common/pullRequestRequiredChecks.test.ts#L180-L195).
  - "the list shows a required check that never reported as `required:<name>`, `EXPECTED` and pending".
- `agentmerge-watch.test.ts` holds "a Copilot review thread starts a repair" and "a comment from a contributor without a role does not".
- The fake GitHub answers at once, so no case here waits.
- A case that must wait waits by the clock, up to `WAIT_MS`, never by a count of ticks.
- `npm test -w packages/sdk` and `npm run typecheck` pass.

## Resume
GitHub reads a pull request by fragment: core, paged review threads, checks, GraphQL mergeability with queue and removals; the feedback rule and check classifier are shared
