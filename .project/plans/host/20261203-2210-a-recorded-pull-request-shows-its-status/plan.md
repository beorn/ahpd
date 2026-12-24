---
title: A recorded pull request shows its live status
domain: host
status: built
priority: high
created: 2026-12-03
revalidated: 2026-12-03
requires:
  - plans/host/20261202-0142-agent-merge-counts-the-checks-that-matter/plan.md
  - plans/host/20261202-0142-agent-merge-says-what-blocks-it/plan.md
changes:
  - specs/git-and-changes.md
  - specs/host-tools.md
  - specs/configuration.md
refs:
  - git://f5631559a - the last commit that holds briefs/artifact-integrations.md; the brief stays, because the later plans come from it
  - "[research/vscode-artifact-integration-contracts.md](../../../research/vscode-artifact-integration-contracts.md) - the contracts, the read side and what ahpd lacks; this plan is built from it"
  - "[research/vscode-artifact-integrations.md](../../../research/vscode-artifact-integrations.md) - integrations do not move Agent Merge's state"
  - "[code://packages/sdk/src/host/vscodemethods.ts#L156-L199](../../../../packages/sdk/src/host/vscodemethods.ts#L156-L199) - `VscodeMethods`, the table the five methods join"
  - "[code://packages/sdk/src/host/vscodemethods.ts#L1227-L1250](../../../../packages/sdk/src/host/vscodemethods.ts#L1227-L1250) - `vscode/removeSessionArtifact`, the sibling that checks a session URI and restores the session"
  - "[code://packages/sdk/src/host/gate.ts#L97](../../../../packages/sdk/src/host/gate.ts#L97) - the grant of each `vscode/*` method"
  - "[code://packages/sdk/src/host/handshake.ts#L645-L700](../../../../packages/sdk/src/host/handshake.ts#L645-L700) - the `initialize` `_meta` flags"
  - "[code://packages/sdk/src/vscoderootconfig.ts#L244-L256](../../../../packages/sdk/src/vscoderootconfig.ts#L244-L256) - the root key `artifactIntegrations` and its stale comment"
  - "[code://packages/sdk/src/tools/artifacts.ts#L55-L68](../../../../packages/sdk/src/tools/artifacts.ts#L55-L68) - `Artifact`, a recorded entry with no recording chat"
  - "[code://packages/sdk/src/host/facts.ts#L1363-L1377](../../../../packages/sdk/src/host/facts.ts#L1363-L1377) - `recordPullRequest`, the second writer of a pull request entry"
  - "[code://packages/sdk/src/host/agentmerge.ts#L319-L378](../../../../packages/sdk/src/host/agentmerge.ts#L319-L378) - the feedback author rule and `classifyChecks`, to be shared"
  - "[code://packages/sdk/src/repo/github.ts#L82-L90](../../../../packages/sdk/src/repo/github.ts#L82-L90) - `FEEDBACK_QUERY`, with no author role"
  - "[code://packages/sdk/src/repo/github.ts#L961-L992](../../../../packages/sdk/src/repo/github.ts#L961-L992) - `detailOf`, one read of the whole pull request"
  - "[code://packages/sdk/src/types/github.ts#L211-L223](../../../../packages/sdk/src/types/github.ts#L211-L223) - `PullRequestMergeability`, with no merge queue, review decision or auto-merge"
  - "[code://packages/sdk/src/host/auth.ts#L161-L171](../../../../packages/sdk/src/host/auth.ts#L161-L171) - `getAuthToken`, a token any connection lent"
  - "[code://packages/sdk/src/tools/agentmerge.ts#L98](../../../../packages/sdk/src/tools/agentmerge.ts#L98) - a tool gated on the root key"
  - "[code://packages/server/src/rootconfigstore.ts#L38-L63](../../../../packages/server/src/rootconfigstore.ts#L38-L63) - the file store the ledger's copies"
  - "[code://tools/wait.ts#L10](../../../../tools/wait.ts#L10) - `WAIT_MS`, the wait by the clock every case uses"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/artifactIntegrations/common/artifactIntegrationProtocol.ts#L22-L229 - the request kinds, the updates and the server
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/artifactIntegrations/common/artifactIntegrationStore.ts#L15-L175 - the ledger
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/artifactIntegrations/githubPullRequestArtifactIntegration.ts#L225-L714 - the pull request integration's match, view and details
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/shared/artifactIntegrationServerTools.ts#L59-L73 - `get_artifact_status`
---

## Goal

A VS Code Insiders window turns artifact integrations on by default, and Agent Merge then pauses.
So a person on ahpd gets no pull request status today.
After this plan, a recorded pull request shows its checks, review threads and merge state, live.
The window shows them in the artifact's pill and its details view.
An agent reads the same status with `get_artifact_status`.
Nothing in this plan acts on a pull request or turns automation on; the later plans in *Risks and tradeoffs* do.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.
The facts were checked at ahpd `f5631559a` and VS Code `9f04a0193e28`.

### Searches performed

- `rg -n "artifactIntegrations" packages/sdk/src` - four readers, all of them Agent Merge's pause; no integration.
- `rg -n "origin" packages/sdk/src/tools/artifacts.ts` - nothing: an entry does not say which chat recorded it.
- `rg -n "authorAssociation|reviewDecision|mergeQueue|autoMerge" packages/sdk/src` - nothing.
- `git show 9f04a0193e28:src/vs/platform/agentHost/node/protocolServerHandler.ts` - the host builds one `ArtifactIntegrationServer` per connection and always composes the runtime.
- `git grep isPullRequestFeedbackAuthor 9f04a0193e28` - VS Code's Agent Merge and the integration share one feedback rule.

### Runtime path

```
window initialize -> _meta vscode.artifactIntegrations: 1 -> vscode/artifactIntegrations { kind: acquire }
  -> artifact model of the recorded entry -> github.pullRequest binding -> pull request resource polls its fragments
  -> contribution view and details -> vscode/artifactIntegrations/update { revision + 1 } -> pill and details view
agent -> get_artifact_status -> the same artifact model -> JSON status with its note
```

### Gaps

- None of the five methods is served, and `initialize` does not advertise the feature.
- No ledger exists.
- A recorded entry keeps no recording chat, and the integration reads GitHub as that chat.
- A review comment carries no author role, so the rule that a maintainer's or Copilot's thread counts cannot be applied.
- The pull request read has no merge queue, review decision or auto-merge, and no state per fragment.
- `classifyChecks` lives inside `agentmerge.ts` and does not name the required checks that never reported.

## Answers

| What | Source | Task |
| --- | --- | --- |
| The first plan is the host side of the five methods, the ledger, the read side of `github.pullRequest` and `get_artifact_status` | Softov, 2026-12-03: "Framework + PR status" | - |
| Actions, automation and consent, Autopilot on Create PR, and client integrations are later plans | Softov, 2026-12-03, in the request for this plan | - |
| The GitHub integration is new code built to VS Code's integration model | Softov, 2026-11-22: "New code as VS Code's" | 05, 06, 07 |
| Every case waits for an outcome by the clock, up to `WAIT_MS`, and poll intervals run on the host's `clock` and `timer` options | Softov, 2026-12-03, in the request for this plan; [code://tools/wait.ts#L10](../../../../tools/wait.ts#L10) | all |
| The ledger is `{ version: 1, authority, revision, bindings, runs }` in `artifact-integrations.json` beside `root-config.json`, in memory without a store | [artifactIntegrationStore.ts#L31-L37](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/artifactIntegrations/common/artifactIntegrationStore.ts#L31-L37), [agentServiceComposition.ts#L353-L354](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentServiceComposition.ts#L353-L354) | 01 |
| The authority is `host:` and the SHA-256 of the file's URI, or `ephemeral:<uuid>`, with `targetHost: 'self'` and `location: 'host'` | [agentHostArtifactRuntime.ts#L137](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/artifactIntegrations/agentHostArtifactRuntime.ts#L137) | 01 |
| A ledger that cannot be read is never written over: changes are refused in VS Code's words, and the daemon logs it | (defaulted: a later plan's consent must not be lost; `root-config.json`'s store leaves a bad file alone the same way) | 01 |
| Observing an artifact writes nothing, so this plan stores no binding | [proposal#L46](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/ARTIFACT_INTEGRATIONS_PROPOSAL.md#L46) | 01, 02 |
| Deleting a session's data removes its bindings and runs once its runs settle; unloading it does not | [artifactIntegrationService.ts#L272-L300](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/artifactIntegrations/common/artifactIntegrationService.ts#L272-L300) | 01 |
| `acquire`, `details`, `release`, `loadMore` and `history` are served by the method surface, and `authenticate` by the pull request integration | (defaulted: the kinds that only read; the rest change state, which is the later plans' work) | 02, 07 |
| `configure`, `invoke`, `cancel`, `reconcile` and `notice` throw an `Error`, answered `-32603`, as VS Code's server answers `notice` without notice support | [artifactIntegrationProtocol.ts#L194-L197](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/artifactIntegrations/common/artifactIntegrationProtocol.ts#L194-L197), [protocolServerHandler.ts#L227-L236](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/protocolServerHandler.ts#L227-L236) | 02 |
| `notice` keeps VS Code's own words; the other four say "This artifact coordinator does not support artifact <actions or automation>" | (defaulted: VS Code's sentence, with the kind's own noun) | 02 |
| `runItemAction` answers "Artifact details do not offer item actions", since this plan's details offer none | [artifactIntegrationProtocol.ts#L183-L190](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/artifactIntegrations/common/artifactIntegrationProtocol.ts#L183-L190) | 02 |
| A request that fails validation answers `-32602` "Invalid artifact integration request" | [protocolServerHandler.ts#L3095-L3097](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/protocolServerHandler.ts#L3095-L3097) | 02 |
| Each subscription counts its revisions from 0, sends the whole value, and sends only a value that differs structurally | [artifactIntegrationProtocol.ts#L122-L165](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/artifactIntegrations/common/artifactIntegrationProtocol.ts#L122-L165) | 02 |
| Closing a connection releases its subscriptions | [artifactIntegrationProtocol.ts#L103](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/artifactIntegrations/common/artifactIntegrationProtocol.ts#L103) | 02 |
| An entry records `origin: { chat, turnId? }` from the add tool and `{ chat }` from Create PR; a promoted entry keeps the origin it had | [artifactServerTools.ts#L257](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/shared/artifactServerTools.ts#L257), [agentHostPullRequestOperationProvider.ts#L282-L297](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentHostPullRequestOperationProvider.ts#L282-L297) | 02 |
| An entry without an origin stands for the session's default chat | [agentHostArtifactRuntime.ts#L142](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/artifactIntegrations/agentHostArtifactRuntime.ts#L142) | 02 |
| An `ArtifactRecord` is `{ id, label, resource: link ?? uri, isArtifact, origin }`; an entry with neither is not integrated | [agentHostArtifactRuntime.ts#L175-L176](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/artifactIntegrations/agentHostArtifactRuntime.ts#L175-L176) | 02 |
| `vscode/artifactIntegrations` asks `session:state`, and `vscode/clientArtifactIntegrations/register` and `/update` ask `session:artifacts` | (defaulted: this plan's request only reads a session; a client's offer changes what a session's artifacts show) | 02, 04 |
| `initialize` says `vscode.artifactIntegrations: 1` whatever the root key says | [protocolServerHandler.ts#L4752-L4756](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/protocolServerHandler.ts#L4752-L4756), [agentServiceComposition.ts#L389-L393](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentServiceComposition.ts#L389-L393) | 03 |
| `initialize` does not say `vscode.artifactIntegrationNotices` until a later plan serves `notice` | [proposal#L87](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/ARTIFACT_INTEGRATIONS_PROPOSAL.md#L87): a host without it has the window pause client automation | 03 |
| While the root key is off, `acquire` fails with "Artifact integrations are disabled." | [artifactIntegrationService.ts#L141-L147](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/artifactIntegrations/common/artifactIntegrationService.ts#L141-L147) | 03 |
| `register` keeps at most 100 valid descriptors, drops each invalid one alone, and an empty list withdraws the offer | [clientArtifactIntegrationEndpoint.ts#L56-L81](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/artifactIntegrations/clientArtifactIntegrationEndpoint.ts#L56-L81) | 04 |
| A request to the window has a 60-second deadline; after the connection ends, `release` answers `ok` and the rest fail | [clientArtifactIntegrationEndpoint.ts#L84-L104](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/artifactIntegrations/clientArtifactIntegrationEndpoint.ts#L84-L104) | 04 |
| A client's integrations are kept but not composed into an artifact or the tool; that is the client integrations plan | Softov, 2026-12-03, in the request for this plan | 04 |
| A review thread counts while it is unresolved and has a comment from an `OWNER`, `MEMBER` or `COLLABORATOR`, or from Copilot | [pullRequestFeedback.ts#L8-L19](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/github/common/pullRequestFeedback.ts#L8-L19) | 05, 07 |
| Agent Merge takes the same shared feedback rule | [agentMerge.ts#L11](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/agentMerge.ts#L11) | 05 |
| The mergeability read adds `reviewDecision`, auto-merge, the queue requirement, the queue entry and the last removal | [pullRequestQueryService.ts#L136-L158](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/github/common/pullRequestQueryService.ts#L136-L158) | 05 |
| The checks that failed in a merge group are read once per merge group, after a removal for failed checks | [pullRequestQueryService.ts#L825-L850](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/github/common/pullRequestQueryService.ts#L825-L850) | 05 |
| `classifyChecks` moves out of `agentmerge.ts` and answers `missing` too; a required check that never reported is `required:<name>`, `EXPECTED` | [pullRequestRequiredChecks.ts#L199-L261](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/github/common/pullRequestRequiredChecks.ts#L199-L261) | 05 |
| Each fragment has a state `{ value?, status, complete, observedAt?, headSha?, error? }` and a timer of its own, at VS Code's intervals | [githubPullRequestService.ts#L64-L72](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/github/common/githubPullRequestService.ts#L64-L72), [pullRequestResourceService.ts#L82-L99](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/github/common/pullRequestResourceService.ts#L82-L99) | 06 |
| A pull request is polled only while an artifact subscription or a tool call holds it, and never once it is closed or merged | [pullRequestResourceService.ts#L706-L736](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/github/common/pullRequestResourceService.ts#L706-L736) | 06 |
| The resource key is `[apiHost, owner, repo, number]`, owner and repository in lower case | [githubPullRequestArtifactIntegration.ts#L243-L247](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/artifactIntegrations/githubPullRequestArtifactIntegration.ts#L243-L247) | 06 |
| The integration is `github.pullRequest`, runtime `github.pullRequest.v1`, and matches only an artifact entry with a pull request link on the GitHub port's host | [githubPullRequestArtifactIntegration.ts#L225-L232](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/artifactIntegrations/githubPullRequestArtifactIntegration.ts#L225-L232) | 07 |
| The view's `main`, sections, lists and `availability` follow VS Code's; `actions`, `options`, `stateActions`, `generalActions` and `automationAvailability` are empty | [githubPullRequestArtifactIntegration.ts#L453-L593](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/artifactIntegrations/githubPullRequestArtifactIntegration.ts#L453-L593); (defaulted: this plan offers no action) | 07 |
| `configuration` is `emptyArtifactConfiguration([])` | [artifactAutomationConfiguration.ts#L25-L33](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/artifactIntegrations/common/artifactAutomationConfiguration.ts#L25-L33) | 07 |
| The details lists are `main`, `checks`, `comments` and `mergeQueue`, 200 items a page, with no item actions | [githubPullRequestArtifactIntegration.ts#L628-L714](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/artifactIntegrations/githubPullRequestArtifactIntegration.ts#L628-L714) | 07 |
| A single sign-on refusal is `authenticationRequired` with the `X-GitHub-SSO` page and VS Code's reason, and asks no client to sign in | [githubPullRequestArtifactIntegration.ts#L52-L56](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/artifactIntegrations/githubPullRequestArtifactIntegration.ts#L52-L56), [#L321-L327](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/artifactIntegrations/githubPullRequestArtifactIntegration.ts#L321-L327) | 07 |
| `authenticate` answers the GitHub port's `resource` as `{ resource, authorizationServers, scopes }` | [githubPullRequestArtifactIntegration.ts#L292-L301](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/artifactIntegrations/githubPullRequestArtifactIntegration.ts#L292-L301) | 07 |
| `get_artifact_status` has VS Code's name, description, schema, `readOnlyHint: true` and `deferLoading: true` | [artifactIntegrationServerTools.ts#L59-L73](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/shared/artifactIntegrationServerTools.ts#L59-L73) | 08 |
| The tool is offered only while the root key is on, asks no approval, and runs in any turn | [artifactIntegrationServerTools.ts#L465-L480](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/shared/artifactIntegrationServerTools.ts#L465-L480) | 08 |
| Its answers, limits and waits are VS Code's projection | [artifactIntegrationStatus.ts#L9-L192](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/shared/artifactIntegrationStatus.ts#L9-L192) | 08 |
| The first turn gets no integrations guidance in this plan | (defaulted: VS Code's guidance names three tools that a later plan adds) [artifactIntegrationServerTools.ts#L132-L156](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/shared/artifactIntegrationServerTools.ts#L132-L156) | 08 |
| The pull request integration reads with a token lent by a connection of the session's owner; with no users file, any lent token | Softov, 2026-12-03: "the owner token, but also we need the per chat credential" | 06 |
| A credential per chat, as VS Code reads with the recording chat's, is its own work: [ideas/a-chat-holds-its-own-credential.md](../../../ideas/a-chat-holds-its-own-credential.md) | Softov, 2026-12-03, the same answer | - |
| Agent Merge uses VS Code's review-feedback rule too: a Copilot review starts a repair, and a comment from someone without a maintainer role does not | Softov, 2026-12-03: "Yes, as VS Code" | 05 |

## Proposed architecture

- **Data flow** - a recorded entry becomes an `ArtifactRecord`, which the registry matches to `github.pullRequest`. The binding reads a shared pull request resource. It builds a view and details from the fragments.
- **Event flow** - a fragment changes, and the binding and the artifact model rebuild their values. Each subscription sends an update only when its value differs.
- **State flow** - the ledger holds bindings and runs, and gives the snapshot its `runs`. Fragment state lives in memory per resource key, and goes with its last holder.
- **Layer responsibilities** - `repo/`: GitHub reads and shared rules · `host/`: ledger, models, server and integration · `tools/`: the tool · server: the file.
- **Source-of-truth files** - `packages/sdk/src/types/artifactintegrations.ts` (new), `packages/sdk/src/host/artifactintegrations.ts` (new).

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - The ledger keeps bindings and runs](task-01-the-ledger-keeps-bindings-and-runs.md) | done | - |
| [02 - The host serves artifact subscriptions](task-02-the-host-serves-artifact-subscriptions.md) | done | 01 |
| [03 - Integrations are advertised and gated](task-03-integrations-are-advertised-and-gated.md) | done | 02 |
| [04 - A client offers its own integrations](task-04-a-client-offers-its-own-integrations.md) | done | 02 |
| [05 - GitHub reads a pull request by fragment](task-05-github-reads-a-pull-request-by-fragment.md) | done | - |
| [06 - A pull request polls each fragment](task-06-a-pull-request-polls-each-fragment.md) | done | 05 |
| [07 - A pull request shows checks and threads](task-07-a-pull-request-shows-checks-and-threads.md) | done | 02, 06 |
| [08 - An agent reads artifact status](task-08-an-agent-reads-artifact-status.md) | done | 03, 07 |

## Risks and tradeoffs

- The advertised feature makes this host the window's coordinator - task 03 follows the surface it advertises, and the plan merges as one change.
- Agent Merge takes VS Code's feedback rule, so a Copilot review starts a repair and an outsider's does not - its suite pins this.
- Polling reads GitHub while a window shows a pull request - fragments share one resource per key, and polling stops when the last holder lets go.
- These are later plans, each from [briefs/artifact-integrations.md](../../../briefs/artifact-integrations.md), and this plan builds none of them:
  - **Actions** - `invoke`, `cancel`, `reconcile`, item actions, the six pull request actions and `run_artifact_action`.
  - **Automation and consent** - `configure`, the five options, consent, the checkpoint and its poll, and the Mark Ready ignored checks. Also `notice`, the two automation tools and the first turn's guidance.
  - **Autopilot on Create PR** - `autopilot` and `autopilotAvailable`.
  - **Client integrations** - composing a client's offer into an artifact and into the tool, and the extension bridge.

## Resume state

- **Done so far:** tasks 01 to 08, merged as #673. `implemented.md` was written when Softov accepted the plan as built on 2026-12-11.
- **Next action:** none; the plan is `built`.
- **Open questions:** none; Softov answered the token and the review rule on 2026-12-03 (*Answers*).
- **Watch out for:** VS Code's pull request code is split over `platform/github/` and `agentHost/node/artifactIntegrations/`, and each task links the lines to copy.
  The VS Code checkout at `/github/externals/vscode` has no working tree for these files: read them with `git show 9f04a0193e28:<path>`.

## Final verification checklist

- [ ] A window's `acquire` of a recorded pull request answers revision 0 with a `github.pullRequest` contribution, and an update follows when a check finishes.
- [ ] `details` of `checks` lists a required check that never reported as pending.
- [ ] A single sign-on refusal shows `authenticationRequired` with the page, and no `auth/required` reaches a client.
- [ ] `configure` and `invoke` answer `-32603` in the agreed words, and the ledger file is unchanged.
- [ ] `get_artifact_status` with no `artifact` lists the recorded pull request with its summary.
- [ ] `npm test` and `npm run typecheck` pass.
