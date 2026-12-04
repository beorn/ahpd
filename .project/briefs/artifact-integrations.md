---
title: Artifact integrations
created: 2026-11-21
refs:
  - git://da2af9b01 - ahpd main when the facts were checked again, release 0.16.0 and later merges
  - git://8a5a86a5c - ahpd main when the facts were first checked
  - "[briefs/vscode-methods-ahpd-does-not-serve.md](vscode-methods-ahpd-does-not-serve.md) - group *Artifact integrations*"
  - "[code://packages/sdk/src/tools/artifacts.ts#L21](../../packages/sdk/src/tools/artifacts.ts#L21) - the artifact types a session records"
  - "[code://packages/sdk/src/host.ts#L1833](../../packages/sdk/src/host.ts#L1833) - the host makes Agent Merge, which VS Code turns off while integrations are on"
  - "[code://packages/sdk/src/host/agentmerge.ts#L186-L222](../../packages/sdk/src/host/agentmerge.ts#L186-L222) - the merge gate and `classifyChecks`, which counts only required checks"
  - "[code://packages/sdk/src/host/agentmerge.ts#L434](../../packages/sdk/src/host/agentmerge.ts#L434) - a repair turn is told not to enqueue the pull request"
  - "[code://packages/sdk/src/sessions/changes.ts#L1336-L1352](../../packages/sdk/src/sessions/changes.ts#L1336-L1352) - `prepare-pull-request` answers `agentMergeAvailable`, and `create-pr` takes `agentMerge`"
  - "[code://packages/sdk/src/vscoderootconfig.ts#L247-L257](../../packages/sdk/src/vscoderootconfig.ts#L247-L257) - `artifactIntegrations`, declared and read by nothing"
  - "[code://UPSTREAM.md#L45-L64](../../UPSTREAM.md#L45-L64) - Pass 8, *Agent Merge* and *Artifact integrations*, the open boxes"
  - git://github.com/microsoft/vscode@ddbdd50a9ed1 - `ARTIFACT_INTEGRATIONS_PROPOSAL.md`, 1,207 lines; `common/clientArtifactIntegrations.ts`, the client channel; `node/artifactIntegrations/`, the host side
  - git://9f04a0193e28 - VS Code main when the later facts were checked
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/artifactToolsConfiguration.ts#L17-L18 - `chat.artifactIntegrations.enabled`, on by default in Insiders, and Agent Merge unavailable while it is on
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/ARTIFACT_INTEGRATIONS_PROPOSAL.md#L104 - a request for Agent Merge turns on the pull request repair rules
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/ARTIFACT_INTEGRATIONS_PROPOSAL.md#L130-L137 - Create PR offers Autopilot; the Mark Ready ignored checks; which checks count
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/artifactIntegrations/githubPullRequestArtifactIntegration.ts#L451 - the Add to Merge Queue action
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/githubPullRequestArtifact.ts#L101-L108 - required checks that never reported
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/workbench/contrib/sessions/providers/agentHost/browser/githubPullRequestArtifactWorkspaceConfiguration.ts#L21 - the window reads the Mark Ready ignored checks from the chat's working directory
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/systemTurnActivity.ts#L32-L61 - the activity labels of a repair turn
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/meta/vscode/agentPullRequestOperationMeta.ts#L31-L69 - `autopilot` on Create PR, and `autopilotAvailable`
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/agentHostSchema.ts#L717-L718 - root keys `artifactIntegrations` and `githubArtifactMarkReadyIgnoredChecks`
---

# Artifact integrations

Softov wants VS Code's artifact integrations researched, then planned, so ahpd serves the five `vscode/*artifactIntegrations*` methods. An integration enriches an artifact a session recorded, such as a pull request, with live state, actions and opt-in automation. He chose a brief before any plan because the proposal is a framework, not two methods.

## What others do

- **VS Code** gates the feature by `chat.artifactIntegrations.enabled`: on by default in Insiders, off in Stable (`ddb8999ab94c`).
  - While it is on, Agent Merge is off, without its saved choices being rewritten.
  - The pieces are an artifact record, an integration resource model, a session binding, and one coordinator that runs every action through a durable ledger.
- Agents reach integrations through four server tools: `get_artifact_status`, `run_artifact_action`, `set_artifact_automation` and `disable_artifact_automation`. The last three run only in a turn that traces back to a person or a scheduled automation.
- A client offers its own integrations through `vscode/clientArtifactIntegrations/register`. It serves the host's `vscode/clientArtifactIntegrations` requests and sends `vscode/clientArtifactIntegrations/update`. The host's own go through `vscode/artifactIntegrations` and `vscode/artifactIntegrations/update`.
- The built-in integration is GitHub pull requests: checks, review threads, Fix CI, Address Reviews, Resolve Conflicts, Mark Ready and Merge. Automatic repair and merge need consent.

### Changes on VS Code main up to `9f04a0193e28`

| Change | Commit | What VS Code does |
| --- | --- | --- |
| Integrations replace Agent Merge | `ddb8999ab94c`, `9be72a189ece` | Integrations are on by default in Insiders. Agents are told that pull request Autopilot replaces Agent Merge. A request to turn on Agent Merge turns on the review, CI and branch update repairs, and merges only when asked. |
| Merge queues | `e54bdd505df4` | On a branch that needs a merge queue, the pull request offers Add to Merge Queue in place of Merge. It shows the queue position and says why the queue removed it. Fix Checks repairs the checks that failed only in the merge group. |
| Required checks that never reported | `690d3c2f98d5` | A required check with no report on the head shows as pending, so the merge does not wait without a word. |
| Mark Ready ignored checks | `9b38d8cde3e5` | The window reads `chat.artifactIntegrations.githubPullRequests.autoMarkReadyIgnoredChecks` from the settings file of the chat's working directory, a worktree included. It watches that file, and the host gets the value through `githubArtifactMarkReadyIgnoredChecks`. |
| Single sign-on | `12cf3eeb3787`, `4c37d2abd924` | A single sign-on refusal does not ask clients to sign in again: the artifact and the Agent Merge notice link the authorization page. A token given again unchanged keeps its credential. |
| Merge automation is not auto-merge | `d8e7b56cfb4b` | The tool texts call it the integration's own merge automation, so an agent asked for auto-merge does not turn it on. |
| Autopilot notices | `d06785675bb9` | A notice names the agent that changed a rule, and says Autopilot is off only when no integration of the artifact keeps a rule on. |
| Activity labels | `dfa9f06b739f`, `e443c4ad7dc6` | The session summary's activity names a repair turn: "Agent Merge: Fixing CI...", "Autopilot: Fixing CI...", or "Fixing CI..." for an action a person or an agent ran. |
| Unconfirmed prompts | `56bbca3c4876` | A prompt whose outcome is unknown stays uncertain until its chat confirms it, so a restore does not cancel a turn it cannot find. |
| Unchanged snapshots | `1fc916d4c038` | An artifact snapshot is sent only when it differs from the last one sent. |
| Create PR offers Autopilot | `bf7062c6da8f` | While integrations replace Agent Merge, the Create PR form offers the `autopilot` rules `addressReviews`, `fixCI`, `resolveConflicts`, `markReady` and `merge` (`never`, `ifUnchanged` or `always`). The host says `autopilotAvailable`. |

## What ahpd has today

- A session records artifacts of six types, `pullRequest` among them ([`code://packages/sdk/src/tools/artifacts.ts#L21`](../../packages/sdk/src/tools/artifacts.ts#L21)).
- Agent Merge runs repairs on a pull request and merges it ([`code://packages/sdk/src/host.ts#L1833`](../../packages/sdk/src/host.ts#L1833)).
- `classifyChecks` counts only the checks GitHub marks required, and the merge gate takes `UNSTABLE` ([`code://packages/sdk/src/host/agentmerge.ts#L186-L222`](../../packages/sdk/src/host/agentmerge.ts#L186-L222)).
- A repair turn is told not to enqueue the pull request ([`code://packages/sdk/src/host/agentmerge.ts#L434`](../../packages/sdk/src/host/agentmerge.ts#L434)). Nothing in `packages/sdk/src` reads a merge queue or the `X-GitHub-SSO` header.
- `prepare-pull-request` answers `agentMergeAvailable`, and `create-pr` takes `agentMerge`. Neither knows `autopilot` ([`code://packages/sdk/src/sessions/changes.ts#L1336-L1352`](../../packages/sdk/src/sessions/changes.ts#L1336-L1352)).
- The root setting `artifactIntegrations` is declared, off by default, and nothing reads it ([`code://packages/sdk/src/vscoderootconfig.ts#L247-L257`](../../packages/sdk/src/vscoderootconfig.ts#L247-L257)). `githubArtifactMarkReadyIgnoredChecks` is not declared.
- No session summary activity names an Agent Merge turn: a search for "Fixing" in `packages/sdk/src` finds none.
- No integration, ledger, consent, or integration tool.
- The Pass 8 boxes of *Agent Merge* and *Artifact integrations* are open ([`code://UPSTREAM.md#L45-L64`](../../UPSTREAM.md#L45-L64)).

## Who writes

- `packages/sdk/src/host/agentmerge.ts` and `packages/sdk/src/tools/artifacts.ts`: no branch of `origin`, `beorn` or `maycxc` that is not merged changes them at `da2af9b01`.
- The brief `agent-merge-counts-the-checks-that-matter`, written now by another session, changes `agentmerge.ts`. It goes first.
- `packages/sdk/src/sessions/changes.ts`: `beorn/main` changes it, for the checkpoint trees of a session's changes, not for `create-pr`.

## The change

- The facts this brief still needs come first: the proposal's contracts, VS Code's host side, and ahpd's Agent Merge, compared point by point.
- Plans follow, each one feature.
- While the root setting `artifactIntegrations` is on, Agent Merge does not run, and its saved choices stay as they are. Softov, 2026-11-22, "Off while integrations on (Recommended)".
- The GitHub integration is new code built to VS Code's integration model. Softov, 2026-11-22, "New code as VS Code's".
- Integrations carry Agent Merge: Agent Merge becomes the pull request integration's repair and merge rules (Softov, 2026-11-30).
- The answer of 2026-11-30 replaces the answer of 2026-11-22 that Agent Merge stays as it is (Softov, 2026-12-01).
  Only the other half of the 2026-11-22 answer stays: the GitHub integration is new code built to VS Code's model.
- Create PR offers Autopilot (Softov, 2026-11-30).
- The Agent Merge check fix goes first, in its own brief, `agent-merge-counts-the-checks-that-matter` (Softov, 2026-11-30).
- The pull request integration covers merge queues, required checks that never reported, the Mark Ready ignored checks, single sign-on, and the activity labels.
  *Changes on VS Code main up to `9f04a0193e28`* gives the facts.
- [briefs/the-root-config-catches-up-with-vscode.md](the-root-config-catches-up-with-vscode.md) declares the root key `githubArtifactMarkReadyIgnoredChecks`, which the integration reads.

## Questions for the plan

- Answered by Softov on 2026-12-03: a research note on the proposal's contracts comes first, and it also answers both items of *Open points*. "Yes, in the note".
- Answered by Softov on 2026-12-03: the first plan is the framework and the pull request's status. That is the host side of the five methods, the binding ledger, and the read side of `github.pullRequest` (checks, review threads, merge state), with the tool `get_artifact_status`. Actions and automation come next. "Framework + PR status".

## Open points

- Not checked: how VS Code's Agent Merge controller and the pull request integration share the repair prompts at `9f04a0193e28`.
- Not checked: whether a window that sees `artifactIntegrations` on still sends `agentMerge` on Create PR to a host that says no `autopilotAvailable`.
