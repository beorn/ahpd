---
title: A chat holds its own credential
created: 2026-12-03
refs:
  - "[code://packages/sdk/src/host/auth.ts](../../packages/sdk/src/host/auth.ts) - `getAuthToken`, the first lent token that fits, which is per connection and not per chat"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/artifactIntegrations/githubPullRequestArtifactIntegration.ts - VS Code's pull request integration reads with the credential of the chat that recorded the artifact
---

A chat keeps the credential its work runs with, as VS Code's host keeps one per chat, so a read or a write for that chat uses that chat's token and not the first one any connection lent.
Softov asked for it on 2026-12-03 ("we also need the per chat credential"), when the first artifact integrations plan chose the session owner's token for now.
The artifact integrations reads, Agent Merge and the session's GitHub facts would all take it.
See [plans/host/20261203-2210-a-recorded-pull-request-shows-its-status](../plans/host/20261203-2210-a-recorded-pull-request-shows-its-status/plan.md) and [briefs/artifact-integrations.md](../briefs/artifact-integrations.md).
