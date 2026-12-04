---
title: A pull request shows its checks, threads and merge state
status: done
depends: [task-02-the-host-serves-artifact-subscriptions.md, task-06-a-pull-request-polls-each-fragment.md]
layer: "sdk"
refs:
  - "[code://packages/sdk/src/types/github.ts#L52-L61](../../../../packages/sdk/src/types/github.ts#L52-L61) - the GitHub port's `resource`, the protected resource a sign-in names"
  - "[code://packages/sdk/src/tools/artifacts.ts#L97-L104](../../../../packages/sdk/src/tools/artifacts.ts#L97-L104) - `isGitHubLink`"
  - "[code://packages/sdk/src/repo/github.ts#L333-L345](../../../../packages/sdk/src/repo/github.ts#L333-L345) - `pageOf`, a pull request page read as owner, repository and number"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/artifactIntegrations/githubPullRequestArtifactIntegration.ts#L225-L330 - match, authentication and the refusals
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/artifactIntegrations/githubPullRequestArtifactIntegration.ts#L453-L593 - the view and its availability
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/artifactIntegrations/githubPullRequestArtifactIntegration.ts#L628-L714 - the details lists
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/artifactIntegrations/githubPullRequestArtifactIntegration.ts#L1490-L1512 - the merge queue section
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/githubPullRequestArtifact.ts#L16-L109 - the integration's ID, the link pattern, and which threads and checks it lists
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/artifactIntegrations/common/artifactIntegrationService.ts#L575-L586 - a contribution, with sign-in while authentication is required
---

## Objective

The host registers `github.pullRequest`, which matches a recorded pull request and shows its live state as VS Code's integration does.
The pill shows checks, conflicts, unresolved threads and the merge queue, and the details view lists each check and thread.
The contribution offers no action and no automation; a refused credential offers sign-in, and single sign-on links its page.

## Files

- `CREATE: packages/sdk/src/host/githubpullrequestartifact.ts` - the integration: match, the binding's view, its details and `authenticate`.
- `UPDATE: packages/sdk/src/host/artifactintegrations.ts` - register it when the GitHub port reads by fragment, and serve `authenticate` through the binding.
- `CREATE: packages/sdk/test/githubpullrequestartifact.test.ts` - the integration's cases.

## Steps

1. Register the integration `github.pullRequest` with the runtime ID `github.pullRequest.v1`.
2. Match only an entry with `isArtifact: true` whose link is `/<owner>/<repo>/pull/<n>`, optionally with `/files`, `/checks` or `/commits`.
3. Match only a link on the GitHub port's host, as `githubPullRequestArtifact.ts#L68-L86` parses it; `pageOf` takes no suffix.
4. Hold the resource of task 06 for as long as the artifact model holds the binding.
5. Hold it `interactive` while a details subscription of this binding is open.
6. Build `main` as VS Code does: `#<n>`, an icon by state, and "<state>: <title>", with `groupId` `github.pullRequest`.
7. Build the `mergeQueue` section while queued or after a removal: state, position and GitHub's estimate in minutes.
8. Build the `checks` section, labelled `<passed and skipped>/<total>`, only for an open pull request whose checks match the head.
9. Build `conflicts` while `mergeable` is `CONFLICTING`, and `comments` with the count of threads that count.
10. Count a thread while GitHub reports it open and the feedback rule of task 05 accepts one of its comments.
11. Build the lists `checks` and `comments`, and `mergeQueue` while checks failed in the merge group.
12. Leave `actions`, `options`, `stateActions`, `generalActions` and `automationAvailability` empty.
13. Send `configuration` as VS Code's `emptyArtifactConfiguration([])`.
14. Derive `availability` as `#L579-L593` does: `authenticationRequired`, `error`, `available`, `stale` or `loading`.
15. Set `authorizationUrl` and VS Code's single sign-on reason for a `GitHubSsoRefusal`, and raise no `auth/required`.
16. Use VS Code's resume reason when no token and no `gh` can read the pull request.
17. Offer `authentication: { enabled: true }` while the availability is `authenticationRequired`, as the service does.
18. Answer `authenticate` with the port's `resource`, as `{ resource, authorizationServers, scopes }`.
19. Serve the details `main`, `checks`, `comments` and `mergeQueue`, 200 items a page, `partial` while more remain.
20. Move `loadMore` 200 items on, and offer no item action.
21. Keep a background refresh from turning a full details page partial.

## Validation

- `githubpullrequestartifact.test.ts` holds these cases, each after the VS Code case it names:
  - "only a recorded pull request artifact on the port's host matches", after [githubPullRequestArtifactIntegration.test.ts#L313-L321](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/test/node/githubPullRequestArtifactIntegration.test.ts#L313-L321).
  - "details show the title without the body", after [#L323-L342](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/test/node/githubPullRequestArtifactIntegration.test.ts#L323-L342).
  - "an empty checks summary hides while the lists stay", after [#L387-L413](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/test/node/githubPullRequestArtifactIntegration.test.ts#L387-L413).
  - "conflicts show apart from checks", after [#L416-L466](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/test/node/githubPullRequestArtifactIntegration.test.ts#L416-L466).
  - "single sign-on links its page and asks no client to sign in", after [#L470-L540](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/test/node/githubPullRequestArtifactIntegration.test.ts#L470-L540).
  - "a missing credential offers sign-in, and authenticate names the resource", after [#L543-L565](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/test/node/githubPullRequestArtifactIntegration.test.ts#L543-L565).
  - "a session with no token and no gh asks to resume or reconnect", after [#L589-L601](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/test/node/githubPullRequestArtifactIntegration.test.ts#L589-L601).
  - "a server or rate limit failure asks for no sign-in", after [#L700-L705](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/test/node/githubPullRequestArtifactIntegration.test.ts#L700-L705).
  - "sign-in clears once the pull request loads again", after [#L722-L733](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/test/node/githubPullRequestArtifactIntegration.test.ts#L722-L733).
  - "checks show for open and draft, and comments only while a counted thread remains", after [#L735-L753](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/test/node/githubPullRequestArtifactIntegration.test.ts#L735-L753).
  - "a queued pull request shows its queue entry", after [#L1043-L1088](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/test/node/githubPullRequestArtifactIntegration.test.ts#L1043-L1088), without the action.
  - "a removal from the queue shows its reason and the failed checks", after [#L933-L962](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/test/node/githubPullRequestArtifactIntegration.test.ts#L933-L962), without the action.
  - "sections wait for loaded data and keep it while the head stays", after [#L1091-L1130](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/test/node/githubPullRequestArtifactIntegration.test.ts#L1091-L1130).
  - "data of an older head hides", after [#L1177-L1225](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/test/node/githubPullRequestArtifactIntegration.test.ts#L1177-L1225).
  - "the heading counts passed checks out of the total", after [#L1259-L1287](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/test/node/githubPullRequestArtifactIntegration.test.ts#L1259-L1287).
  - "check states sort before the list pages", after [#L1354-L1373](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/test/node/githubPullRequestArtifactIntegration.test.ts#L1354-L1373).
  - "a background refresh keeps a full details page full", after [#L1441-L1466](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/test/node/githubPullRequestArtifactIntegration.test.ts#L1441-L1466).
  - "the contribution offers no action and no automation option".
- One case in `artifact-integrations.test.ts` acquires a recorded pull request, finishes a check on the fake, and sees revision 1.
- Each case waits for an update by the clock, up to `WAIT_MS`, never by a count of ticks.
- `npm test -w packages/sdk` and `npm run typecheck` pass.

## Resume
Task 07 done: github.pullRequest shows checks, threads and merge state, with sign-in and paging.
