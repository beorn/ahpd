---
title: The host serves artifact subscriptions
status: done
depends: [task-01-the-ledger-keeps-bindings-and-runs.md]
layer: "sdk"
refs:
  - "[code://packages/sdk/src/host/vscodemethods.ts#L156-L199](../../../../packages/sdk/src/host/vscodemethods.ts#L156-L199) - `VscodeMethods`, the table the method joins"
  - "[code://packages/sdk/src/host/vscodemethods.ts#L1227-L1250](../../../../packages/sdk/src/host/vscodemethods.ts#L1227-L1250) - `vscode/removeSessionArtifact`: a session URI checked, and the session restored first"
  - "[code://packages/sdk/src/host/vscodemethods.ts#L727-L767](../../../../packages/sdk/src/host/vscodemethods.ts#L727-L767) - `connection.peer.notify`, how a `vscode/*` notification reaches one connection"
  - "[code://packages/sdk/src/host.ts#L2955-L2990](../../../../packages/sdk/src/host.ts#L2955-L2990) - what a closing connection drops"
  - "[code://packages/sdk/src/host/gate.ts#L84-L97](../../../../packages/sdk/src/host/gate.ts#L84-L97) - the grants of the session's `vscode/*` methods"
  - "[code://packages/sdk/src/tools/artifacts.ts#L55-L68](../../../../packages/sdk/src/tools/artifacts.ts#L55-L68) - `Artifact`, which gains `origin`"
  - "[code://packages/sdk/src/tools/artifacts.ts#L170-L216](../../../../packages/sdk/src/tools/artifacts.ts#L170-L216) - `recordArtifact` and `artifactsIn`"
  - "[code://packages/sdk/src/tools/artifacts.ts#L282-L297](../../../../packages/sdk/src/tools/artifacts.ts#L282-L297) - the add tool's `run`, which knows `at.chat` and `at.turn()`"
  - "[code://packages/sdk/src/host/facts.ts#L1363-L1377](../../../../packages/sdk/src/host/facts.ts#L1363-L1377) - `recordPullRequest`, the Create PR writer"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/artifactIntegrations/common/artifactIntegrationProtocol.ts#L22-L229 - the request kinds, their validation and the server
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/artifactIntegrations/common/artifactIntegrationService.ts#L228-L254 - an artifact model from a recorded entry
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/artifactIntegrations/common/artifactIntegrationService.ts#L330-L346 - the snapshot
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/artifactIntegrations/agentHostArtifactRuntime.ts#L170-L180 - a session entry as an `ArtifactRecord`
---

## Objective

A connection asks `vscode/artifactIntegrations` and gets an artifact or details subscription, with updates as `vscode/artifactIntegrations/update` on that connection.
The host serves the reading kinds as VS Code's `ArtifactIntegrationServer` does, and refuses the kinds that change state.
A recorded entry keeps the chat that recorded it, so an integration reads as that chat.

## Files

- `UPDATE: packages/sdk/src/types/artifactintegrations.ts` - add `ArtifactIntegrationRequest`, `ArtifactIntegrationUpdate`, `ArtifactIntegrationResponse`, `ArtifactSnapshot`, `ArtifactContributionSnapshot` and `ArtifactDetails`.
- `CREATE: packages/sdk/src/host/artifactintegrations.ts` - the registry of host integrations, the artifact model, the details model and the server per connection.
- `UPDATE: packages/sdk/src/host/vscodemethods.ts:156-199` - declare `vscode/artifactIntegrations` and serve it through the connection's server.
- `UPDATE: packages/sdk/src/host/gate.ts:97` - `vscode/artifactIntegrations` asks `session:state`.
- `UPDATE: packages/sdk/src/host.ts:2955-2990` - a closing connection disposes its server, which releases its subscriptions.
- `UPDATE: packages/sdk/src/tools/artifacts.ts:55-68` - `Artifact` gains `origin?: { chat, turnId? }`, and `artifactsIn` reads it back.
- `UPDATE: packages/sdk/src/tools/artifacts.ts:170-202` - `recordArtifact` takes an origin; a promoted or recorded entry keeps the origin it had.
- `UPDATE: packages/sdk/src/tools/artifacts.ts:282-297` - the add tool records `{ chat: at.chat, turnId: at.turn() }`.
- `UPDATE: packages/sdk/src/host/facts.ts:1363-1377` - Create PR records the chat that asked, or the session's default chat.
- `CREATE: packages/sdk/test/artifact-integrations.test.ts` - the server's cases.
- `UPDATE: packages/sdk/test/artifacttools.test.ts` - the origin cases.

## Steps

1. Copy the three protocol types and `isArtifactIntegrationRequest` from `artifactIntegrationProtocol.ts#L22-L90`.
2. Copy the snapshot, contribution, view, availability and details types from `artifactIntegration.ts`, as task 07 and the later plans read them.
3. Add `origin` to `Artifact`, and write it in the add tool as VS Code's `artifactServerTools.ts#L257` writes it.
4. Keep an entry's existing origin when `recordArtifact` promotes it or finds it recorded.
5. Give a Create PR entry the chat that asked, else the session's default chat, as `agentHostPullRequestOperationProvider.ts#L282-L297` does.
6. Build an `ArtifactRecord` from an entry: `resource` is `link ?? uri`, and an entry with neither has no record.
7. Read an entry without an origin as the session's default chat, as `agentHostArtifactRuntime.ts#L142` does.
8. Write the registry of host integrations, each with an id, a label, `match(record)` and `bind(match)`; leave it empty.
9. Write the artifact model: restore the session and find the entry.
10. Fail with `The recorded artifact could not be found.` when the session holds no such entry.
11. Prefer a stored binding's origin while the entry's resource stays the same, as `artifactIntegrationService.ts#L237-L241` does.
12. Build the snapshot `{ authority, session, artifact, contributions, mainIntegrationId?, runs }`, with the last 50 runs from the ledger.
13. Check the caller may read the session, as subscribing to its channel checks.
14. Answer a request that fails validation with `-32602` "Invalid artifact integration request".
15. Serve `acquire` and `details`: refuse a duplicate ID, answer revision 0, and count each update from there.
16. Send an update only when the value differs structurally from the last one sent, with `isDeepStrictEqual`.
17. Serve `release`, `loadMore` and `history` in VS Code's words, with `history` paged from the ledger.
18. Answer `runItemAction` "Artifact details do not offer item actions", since no details offer one yet.
19. Answer `notice` "This artifact coordinator does not support client automation notices".
20. Answer `configure` "This artifact coordinator does not support artifact automation".
21. Answer `invoke`, `cancel` and `reconcile` "This artifact coordinator does not support artifact actions".
22. Throw each refusal as an `Error`, so the peer answers `-32603` with its message.
23. Check the subscription before each refusal, so an unknown one fails "Artifact subscription not found" first.
24. Dispose the connection's server when the connection closes, and release every subscription it held.
25. Write no binding in any of these steps.

## Validation

- `artifact-integrations.test.ts` holds these cases, each after the VS Code case it names:
  - "acquire answers revision 0 and each change adds one", after [artifactIntegrationProtocol.ts#L122-L147](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/artifactIntegrations/common/artifactIntegrationProtocol.ts#L122-L147).
  - "an equal snapshot sends no update", after [artifactIntegrationProtocol.test.ts#L129-L154](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/artifactIntegrations/test/common/artifactIntegrationProtocol.test.ts#L129-L154).
  - "a duplicate subscription ID fails", with "Duplicate artifact subscription".
  - "details need an open artifact subscription", with "Artifact subscription not found".
  - "release closes a subscription and its updates stop".
  - "closing the connection releases its subscriptions", after [artifactIntegrationProtocol.test.ts#L306-L314](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/artifactIntegrations/test/common/artifactIntegrationProtocol.test.ts#L306-L314).
  - "a second connection reuses a subscription ID", as a window that reconnects does after [#L169-L194](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/artifactIntegrations/test/common/artifactIntegrationProtocol.test.ts#L169-L194).
  - "history checks its bounds and its cursor", after [artifactIntegrationProtocol.test.ts#L316-L327](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/artifactIntegrations/test/common/artifactIntegrationProtocol.test.ts#L316-L327).
  - "an unknown session or entry fails in VS Code's words".
  - "a malformed request answers -32602", after [protocolServerHandler.ts#L3095-L3097](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/protocolServerHandler.ts#L3095-L3097).
  - "configure, invoke, cancel, reconcile and notice answer -32603 in the agreed words", and the ledger's revision stays 0.
  - "observing an artifact stores nothing", after [artifactIntegrations.test.ts#L350-L374](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/artifactIntegrations/test/common/artifactIntegrations.test.ts#L350-L374).
  - "a caller who may not read the session gets the gate's refusal".
- `artifacttools.test.ts` holds these cases:
  - "the add tool records the calling chat and turn as the origin".
  - "a promoted reference keeps its origin and its ID", after [artifactIntegrations.test.ts#L816-L829](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/artifactIntegrations/test/common/artifactIntegrations.test.ts#L816-L829).
  - "Create PR records the operation's chat".
- Each case waits for an update by the clock, up to `WAIT_MS` from `tools/wait.ts`, never by a count of ticks.
- `npm test -w packages/sdk` and `npm run typecheck` pass, the gate's staleness test among them.

## Resume
The host serves vscode/artifactIntegrations: a per-connection server, an empty integration registry, entry origin, the ledger and entry change signals.
