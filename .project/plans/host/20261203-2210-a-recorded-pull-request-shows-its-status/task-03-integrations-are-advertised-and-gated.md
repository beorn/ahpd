---
title: Integrations are advertised and gated by the root key
status: done
depends: [task-02-the-host-serves-artifact-subscriptions.md]
layer: "sdk"
refs:
  - "[code://packages/sdk/src/host/handshake.ts#L645-L700](../../../../packages/sdk/src/host/handshake.ts#L645-L700) - the `initialize` `_meta` flags"
  - "[code://packages/sdk/src/vscoderootconfig.ts#L244-L256](../../../../packages/sdk/src/vscoderootconfig.ts#L244-L256) - the root key and its stale comment"
  - "[code://packages/sdk/src/host/agentmerge.ts#L683](../../../../packages/sdk/src/host/agentmerge.ts#L683) - Agent Merge's own read of the root key"
  - "[code://packages/sdk/src/tools/agentmerge.ts#L98](../../../../packages/sdk/src/tools/agentmerge.ts#L98) - the Agent Merge tools' read of the root key"
  - "[code://packages/sdk/src/host/changesets.ts#L713](../../../../packages/sdk/src/host/changesets.ts#L713) - Create PR's read of the root key"
  - "[code://packages/sdk/src/host/actions.ts#L509-L510](../../../../packages/sdk/src/host/actions.ts#L509-L510) - where a change of the root key is heard"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/meta/agentHostArtifactIntegrationMeta.ts#L15-L32 - the two capability keys and how a window reads them
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/protocolServerHandler.ts#L4752-L4756 - the server exists whatever the root key says
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/artifactIntegrations/common/artifactIntegrationService.ts#L141-L147 - `acquire` while the key is off
---

## Objective

`initialize` says `_meta['vscode.artifactIntegrations'] = 1`, so a VS Code window makes this host the coordinator of its artifacts.
While the root key `artifactIntegrations` is off, `acquire` fails in VS Code's words, and a subscription already open stays open.
Every reader of the root key asks one function.

## Files

- `UPDATE: packages/sdk/src/host/handshake.ts:645-700` - add `'vscode.artifactIntegrations': 1`, and no `vscode.artifactIntegrationNotices`.
- `UPDATE: packages/sdk/src/vscoderootconfig.ts:244-256` - export `artifactIntegrationsOn(rootConfig)`, and correct the comment that says nothing is served.
- `UPDATE: packages/sdk/src/host/artifactintegrations.ts` - `acquire` refuses while the key is off.
- `UPDATE: packages/sdk/src/host/agentmerge.ts:683` - `paused` calls `artifactIntegrationsOn`.
- `UPDATE: packages/sdk/src/tools/agentmerge.ts:98` - `isEnabledForSession` calls `artifactIntegrationsOn`.
- `UPDATE: packages/sdk/src/host/changesets.ts:713` - Create PR calls `artifactIntegrationsOn`.
- `CREATE: packages/sdk/test/artifact-integrations-gate.test.ts` - the advertising and the gate.

## Steps

1. Add `'vscode.artifactIntegrations': 1` to `_meta`, with a comment that links `protocolServerHandler.ts#L4752-L4756`.
2. Leave out `vscode.artifactIntegrationNotices`, with a comment that links `proposal#L87` and names the later automation plan.
3. Write `artifactIntegrationsOn(rootConfig)`, which answers `rootConfig.artifactIntegrations === true`.
4. Replace the three inline reads of the key with it; leave `actions.ts`, which asks whether the key moved.
5. Refuse `acquire` while the key is off with `Artifact integrations are disabled.`, thrown as an `Error`.
6. Leave every open subscription as it is when the key turns off, as VS Code's service does.
7. Correct the root key's comment: the host serves pull request status, and Agent Merge pauses meanwhile.

## Validation

- `artifact-integrations-gate.test.ts` holds these cases:
  - "initialize says vscode.artifactIntegrations 1 with the root key off and on", after [agentHostArtifactIntegrationMeta.ts#L22-L28](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/meta/agentHostArtifactIntegrationMeta.ts#L22-L28).
  - "initialize says nothing of artifact notices", after [agentHostArtifactIntegrationMeta.ts#L30-L32](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/meta/agentHostArtifactIntegrationMeta.ts#L30-L32).
  - "acquire with the key off fails in VS Code's words", after [artifactIntegrationService.ts#L141-L147](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/artifactIntegrations/common/artifactIntegrationService.ts#L141-L147).
  - "a subscription opened with the key on stays open after it turns off".
  - "acquire succeeds again once the key turns on", after [artifactIntegrations.test.ts#L231-L262](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/artifactIntegrations/test/common/artifactIntegrations.test.ts#L231-L262).
- `agentmerge-watch.test.ts` and `agentmerge-folders.test.ts` pass unchanged: Agent Merge still pauses while the key is on.
- Each case waits for a root config change by the clock, up to `WAIT_MS`, never by a count of ticks.
- `npm test -w packages/sdk` and `npm run typecheck` pass.

## Resume
initialize says vscode.artifactIntegrations 1, artifactIntegrationsOn is the one reader of the root key, and acquire is refused while it is off.
