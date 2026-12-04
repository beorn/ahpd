---
title: A pull request polls each fragment on its own timer
status: done
depends: [task-05-github-reads-a-pull-request-by-fragment.md]
layer: "sdk"
refs:
  - "[code://packages/sdk/src/host/auth.ts#L161-L171](../../../../packages/sdk/src/host/auth.ts#L161-L171) - `getAuthToken`, a token any connection lent"
  - "[code://packages/sdk/src/host/owners.ts#L33-L34](../../../../packages/sdk/src/host/owners.ts#L33-L34) - `ownerFor`, a connection's person"
  - "[code://packages/sdk/src/host/facts.ts#L626-L629](../../../../packages/sdk/src/host/facts.ts#L626-L629) - `githubToken`, how the session facts pick a token today"
  - "[code://packages/sdk/src/repo/github.ts#L43-L56](../../../../packages/sdk/src/repo/github.ts#L43-L56) - `GitHubSsoRefusal`, a refusal with its page"
  - "[code://packages/sdk/src/types/host.ts#L1340-L1341](../../../../packages/sdk/src/types/host.ts#L1340-L1341) - the `timer` option every poll runs on"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/github/common/pullRequestResourceService.ts#L82-L99 - the intervals, the backoff and the jitter
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/github/common/pullRequestResourceService.ts#L706-L736 - polling stops for a closed or merged pull request
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/github/common/githubPullRequestService.ts#L64-L72 - `FragmentState`
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/artifactIntegrations/githubPullRequestArtifactIntegration.ts#L110-L191 - what the integration subscribes, and with which priority
---

## Objective

A pull request is one shared resource per key `[apiHost, owner, repo, number]`, held by artifact subscriptions and tool calls.
Each fragment has a state and a timer of its own, at VS Code's intervals.
The resource stops reading when nobody holds it, or when the pull request ends.

## Files

- `CREATE: packages/sdk/src/host/pullrequestresource.ts` - the resources by key, their holders, fragment states and timers.
- `UPDATE: packages/sdk/src/host/auth.ts:161-171` - the token the open question chooses, by the session the artifact was recorded in.
- `CREATE: packages/sdk/test/pullrequestresource.test.ts` - the polling cases.

## Steps

1. Key a resource by `[apiHost, owner, repo, number]`, with owner and repository in lower case.
2. Give each holder a priority: `interactive` while a details subscription is open, else `background`.
3. Hold one `FragmentState` per fragment: `value?`, `status`, `complete`, `observedAt?`, `headSha?` and `error?`.
4. Poll core and review threads every 60 s while interactive, and every 300 s in the background.
5. Poll checks every 15 s or 60 s while a counted check is pending or missing.
6. Poll checks every 300 s otherwise.
7. Poll mergeability every 30 s or 120 s, and core and mergeability every 15 s or 60 s while queued.
8. Read core at once when the pull request leaves the merge queue.
9. Add up to 5 s of jitter to every timer.
10. Run every timer on the host's `timer` and `clock` options.
11. Retry a failed read after 30 s, doubling up to 300 s.
12. Stop every timer of a closed or merged pull request, and keep its failed fragments incomplete.
13. Refuse a threads or checks result whose head differs from the current core's head.
14. Keep a resource 120 s after its last holder leaves, with 50 such resources at most.
15. Read with the token the plan's open question chooses; stop and ask while it has no answer.
16. Read in the folder of the recording chat, for a port that asks `gh`.
17. Mark a fragment's state `error` with the refusal for a `GitHubSsoRefusal` or a missing credential.
18. Retry only the refused fragments once a client lends a token again.

## Validation

- `pullrequestresource.test.ts` holds these cases, each after the VS Code case it names:
  - "two holders share one resource, and each fragment polls on its own", after [pullRequestResourceService.test.ts#L211-L295](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/github/test/node/pullRequestResourceService.test.ts#L211-L295).
  - "a resource outlives its last holder by 120 s", after [#L297-L313](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/github/test/node/pullRequestResourceService.test.ts#L297-L313).
  - "a new token retries only the fragments it refused", after [#L522-L548](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/github/test/node/pullRequestResourceService.test.ts#L522-L548).
  - "a failure backs off from 30 s to 300 s", after [#L631-L669](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/github/test/node/pullRequestResourceService.test.ts#L631-L669).
  - "the resource refuses a threads result after the head moved", after [#L735-L771](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/github/test/node/pullRequestResourceService.test.ts#L735-L771).
  - "a closed or merged pull request stops polling", after [#L773-L805](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/github/test/node/pullRequestResourceService.test.ts#L773-L805).
  - "a missing required check polls checks every 15 s", after [#L807-L824](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/github/test/node/pullRequestResourceService.test.ts#L807-L824).
  - "a queued pull request polls every 15 s and reads core when it leaves", after [#L826-L866](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/github/test/node/pullRequestResourceService.test.ts#L826-L866).
  - "the read uses the chosen token", with one case per person on a host with a users file.
- Each case moves the injected clock past an interval, then waits for the read by the clock, up to `WAIT_MS`.
- `npm test -w packages/sdk` and `npm run typecheck` pass.

## Resume
A pull request resource polls core, review threads, checks and mergeability on timers of their own, per person, with the token of the person holding it
