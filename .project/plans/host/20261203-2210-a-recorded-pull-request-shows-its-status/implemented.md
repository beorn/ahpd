---
title: A recorded pull request shows its live status - implemented
date: 2026-12-11
refs:
  - git://a9d6a04ef - the merge of #673
  - "[code://packages/sdk/src/host/artifactintegrations.ts](../../../../packages/sdk/src/host/artifactintegrations.ts) - the registry, the artifact model and the per-connection server"
  - "[code://packages/sdk/src/host/githubpullrequestartifact.ts](../../../../packages/sdk/src/host/githubpullrequestartifact.ts) - the `github.pullRequest` integration"
  - "[code://packages/sdk/src/tools/artifactstatus.ts](../../../../packages/sdk/src/tools/artifactstatus.ts) - `get_artifact_status`"
---

ahpd now serves VS Code's artifact integrations for reading. A window that says `vscode.artifactIntegrations` acquires a session's artifacts. A recorded pull request then shows its checks, review threads and merge state live, in its pill and its details view. An agent reads the same status with `get_artifact_status`. The host acts on no pull request and runs no automation: those kinds answer `-32603`.

## What was built

- [`code://packages/sdk/src/types/artifactintegrations.ts`](../../../../packages/sdk/src/types/artifactintegrations.ts) - the request kinds, updates, records and ledger types.
- [`code://packages/sdk/src/host/artifactledger.ts#L33-L132`](../../../../packages/sdk/src/host/artifactledger.ts#L33-L132) - the ledger of bindings and runs, its authority, and a file that cannot be read is never written over.
- [`code://packages/server/src/artifactledgerstore.ts#L26`](../../../../packages/server/src/artifactledgerstore.ts#L26) - `fileArtifactLedgerStorage`, at [`artifactIntegrationsPath`](../../../../packages/server/src/config.ts#L1006) beside `root-config.json`.
- [`code://packages/sdk/src/host/artifactintegrations.ts#L101-L141`](../../../../packages/sdk/src/host/artifactintegrations.ts#L101-L141) - `artifactRecordOf`, `artifactChatOf`, the registry and `acquireArtifactModel`.
- [`code://packages/sdk/src/host/artifactintegrations.ts#L275-L450`](../../../../packages/sdk/src/host/artifactintegrations.ts#L275-L450) - `createArtifactServer` and `createArtifactIntegrations`; `acquire` is refused while the root key is off.
- [`code://packages/sdk/src/host/vscodemethods.ts#L1267-L1292`](../../../../packages/sdk/src/host/vscodemethods.ts#L1267-L1292) - `vscode/artifactIntegrations` and the client's `register` and `update`.
- [`code://packages/sdk/src/host/handshake.ts#L675`](../../../../packages/sdk/src/host/handshake.ts#L675) - `initialize` says `vscode.artifactIntegrations: 1`.
- [`code://packages/sdk/src/host/clientartifactintegrations.ts#L108-L205`](../../../../packages/sdk/src/host/clientartifactintegrations.ts#L108-L205) - a client's offer, kept per client ID, with the 60-second deadline.
- [`code://packages/sdk/src/repo/pullrequestfeedback.ts#L22`](../../../../packages/sdk/src/repo/pullrequestfeedback.ts#L22) - `isPullRequestFeedbackAuthor`, the review rule Agent Merge now shares.
- [`code://packages/sdk/src/repo/requiredchecks.ts#L43-L84`](../../../../packages/sdk/src/repo/requiredchecks.ts#L43-L84) - `classifyChecks`, moved out of `agentmerge.ts`, with the required checks that never reported.
- [`code://packages/sdk/src/host/pullrequestresource.ts#L177`](../../../../packages/sdk/src/host/pullrequestresource.ts#L177) - `createPullRequestResources`: four fragments, each on its own timer, polled only while held.
- [`code://packages/sdk/src/host/githubpullrequestartifact.ts#L238`](../../../../packages/sdk/src/host/githubpullrequestartifact.ts#L238) - `githubPullRequestIntegration`: the match, the view, the details lists, the sign-on refusal and `authenticate`.
- [`code://packages/sdk/src/tools/artifactstatus.ts#L21-L344`](../../../../packages/sdk/src/tools/artifactstatus.ts#L21-L344) - `get_artifact_status`, offered only while the root key is on.
- `docs/sdk/AHP.md`, `docs/sdk/TOOLS.md`, `UPSTREAM.md` and `docs/updates/v0_17.md` - the five methods, the tool and the release notes.

## Verified

- Accepted as built by Softov on 2026-12-11.
- PR #673, merged 2026-12-04; all 18 CI checks passed.
- `packages/sdk/test/artifact-ledger.test.ts`, 9 cases, and `packages/server/test/artifact-ledger-file.test.ts`, 3: the ledger, its authority, and a file it cannot read.
- `packages/sdk/test/artifact-integrations.test.ts`, 20 cases, and `packages/sdk/test/artifact-integrations-gate.test.ts`, 5: the subscriptions, revisions, the refused kinds and the root key.
- `packages/sdk/test/client-artifact-integrations.test.ts`, 11 cases: `register`, `update` and the deadline.
- `packages/sdk/test/pullrequestfeedback.test.ts`, 4 cases; `packages/sdk/test/requiredchecks.test.ts`, 5; `packages/sdk/test/github.test.ts`, 10 new cases for the fragment reads.
- `packages/sdk/test/pullrequestresource.test.ts`, 17 cases: the timers, the holders and the stop once merged.
- `packages/sdk/test/githubpullrequestartifact.test.ts`, 22 cases: the view, the details, the sign-on refusal and `authenticate`.
- `packages/sdk/test/artifactstatus.test.ts`, 14 cases; `packages/sdk/test/agentmerge-watch.test.ts`, 2 new cases for the shared review rule.

## Departures from the plan

- A pull request resource is kept per person as well as by `[apiHost, owner, repo, number]`. Two people's holds on one pull request never read with each other's token.

## Left for later

- Actions, automation and consent, Autopilot on Create PR, and composing a client's integrations are later plans from [briefs/artifact-integrations.md](../../../briefs/artifact-integrations.md), as *Risks and tradeoffs* names.
- A credential per chat is [ideas/a-chat-holds-its-own-credential.md](../../../ideas/a-chat-holds-its-own-credential.md).
