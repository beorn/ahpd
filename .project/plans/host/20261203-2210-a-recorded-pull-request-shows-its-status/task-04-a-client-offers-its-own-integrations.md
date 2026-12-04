---
title: A client offers its own integrations
status: done
depends: [task-02-the-host-serves-artifact-subscriptions.md]
layer: "sdk"
refs:
  - "[code://packages/sdk/src/host/vscodemethods.ts#L156-L199](../../../../packages/sdk/src/host/vscodemethods.ts#L156-L199) - `VscodeMethods`, which the two client methods join"
  - "[code://packages/sdk/src/host/relay.ts#L95-L114](../../../../packages/sdk/src/host/relay.ts#L95-L114) - `sendReverseRequest`, a request to one client and its refusal logged"
  - "[code://packages/sdk/src/host.ts#L2955-L2990](../../../../packages/sdk/src/host.ts#L2955-L2990) - what a closing connection drops"
  - "[code://packages/sdk/src/host/gate.ts#L97](../../../../packages/sdk/src/host/gate.ts#L97) - the grant of a session's artifacts"
  - "[code://packages/sdk/src/types/host.ts#L1340-L1341](../../../../packages/sdk/src/types/host.ts#L1340-L1341) - the `timer` option a deadline runs on"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/artifactIntegrations/clientArtifactIntegrationEndpoint.ts#L17-L106 - the endpoint
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/artifactIntegrations/agentHostArtifactIntegrationDirectory.ts#L48-L69 - one offer per client, the newest kept
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/clientArtifactIntegrations.ts#L10-L19 - the registry, "without moving their authority"
---

## Objective

A window offers the integrations it coordinates with `vscode/clientArtifactIntegrations/register`, and feeds their updates with `vscode/clientArtifactIntegrations/update`.
The host keeps each window's offer, and can ask the window with `vscode/clientArtifactIntegrations` under a 60-second deadline.
Nothing in this plan composes a window's integration into an artifact or the tool: the client integrations plan does.

## Files

- `CREATE: packages/sdk/src/host/clientartifactintegrations.ts` - the endpoint per connection and the registry of offers by client ID.
- `UPDATE: packages/sdk/src/types/artifactintegrations.ts` - add `ArtifactIntegrationDescriptor` and its check.
- `UPDATE: packages/sdk/src/host/vscodemethods.ts:156-199` - declare and serve `vscode/clientArtifactIntegrations/register` and `vscode/clientArtifactIntegrations/update`.
- `UPDATE: packages/sdk/src/host/gate.ts:97` - both ask `session:artifacts`.
- `UPDATE: packages/sdk/src/host.ts:2955-2990` - a closing connection ends its endpoint.
- `CREATE: packages/sdk/test/client-artifact-integrations.test.ts` - the endpoint's cases.

## Steps

1. Copy `ArtifactIntegrationDescriptor` and `isArtifactIntegrationDescriptor` from `artifactIntegration.ts#L523-L529` and its validation.
2. Refuse a `register` whose `integrations` is not an array with `Invalid client artifact integrations`.
3. Keep the first 100 valid descriptors, drop each invalid one alone, and log how many it dropped.
4. Withdraw the window's offer on an empty list.
5. Key the registry by client ID, so a reconnecting window's newest offer replaces its older one.
6. Refuse an `update` that fails `isArtifactIntegrationUpdate` with `Invalid client artifact integration update`.
7. Hand a valid `update` to the endpoint's own listeners, which the client integrations plan subscribes.
8. Write the endpoint's `request(request)`: send `vscode/clientArtifactIntegrations` to its connection, with the root channel.
9. Arm a 60-second deadline on the host's `timer` before sending.
10. Fail a silent window with `The VS Code window did not respond in time; the outcome of this request is uncertain.`.
11. Refuse an answer that fails `isArtifactIntegrationResponse` with `Invalid client artifact integration response`.
12. After the connection ends, answer `release` with `{ kind: 'ok' }` and fail the rest without sending.
13. Use `The VS Code window disconnected; the request was not sent` for that failure.
14. Remove the window's offer from the registry when its connection ends.

## Validation

- `client-artifact-integrations.test.ts` holds these cases, each after the VS Code case it names:
  - "register keeps 100 valid descriptors and drops the invalid ones alone", after [clientArtifactIntegrationEndpoint.ts#L56-L65](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/artifactIntegrations/clientArtifactIntegrationEndpoint.ts#L56-L65).
  - "an empty register withdraws the offer".
  - "a reconnecting window's newest offer replaces its older one", after [agentHostArtifactIntegrationDirectory.ts#L48-L69](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/artifactIntegrations/agentHostArtifactIntegrationDirectory.ts#L48-L69).
  - "a malformed register or update fails in VS Code's words".
  - "the endpoint settles release itself after the connection ends", after [clientArtifactIntegrationEndpoint.test.ts#L46-L63](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/test/node/clientArtifactIntegrationEndpoint.test.ts#L46-L63).
  - "the endpoint gives up on a window that does not answer in 60 seconds", after [clientArtifactIntegrationEndpoint.test.ts#L66-L74](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/test/node/clientArtifactIntegrationEndpoint.test.ts#L66-L74).
  - "a caller without session:artifacts gets the gate's refusal".
- Run the 60-second deadline on the host's injected `timer`.
- Wait for the refusal by the clock, up to `WAIT_MS`, never by a count of ticks.
- `npm test -w packages/sdk` and `npm run typecheck` pass, the gate's staleness test among them.

## Resume
A window offers its integrations with register and update; the host keeps one offer per client ID and asks the window under a 60-second deadline.
