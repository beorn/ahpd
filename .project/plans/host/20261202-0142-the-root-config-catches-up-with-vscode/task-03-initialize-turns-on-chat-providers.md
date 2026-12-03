---
title: Initialize turns on chat providers
status: done
depends: []
layer: "sdk"
refs:
  - "[code://packages/sdk/src/host/handshake.ts#L495](../../../../packages/sdk/src/host/handshake.ts#L495) - the answer's `multipleChatProviders`"
  - "[code://packages/sdk/src/host/gate.ts#L390-L402](../../../../packages/sdk/src/host/gate.ts#L390-L402) - the grant a root push needs"
  - "[code://packages/sdk/src/vscoderootconfig.ts#L598-L599](../../../../packages/sdk/src/vscoderootconfig.ts#L598-L599) - `multipleChatProvidersOn`"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/meta/vscode/agentHostMultipleChatProvidersMeta.ts#L8-L17 - the window's flag
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/protocolServerHandler.ts#L1086-L1100 - who may turn the gate on
---

## Objective

An `initialize` with `_meta['vscode.multipleChatProviders']: true` turns the gate on before the answer, when the connection may change the root config.

## Files

- `UPDATE: packages/sdk/src/host/handshake.ts:495` - read the flag and set the key before the answer is built.
- `UPDATE: packages/sdk/test/` - the handshake suite; find it with `rg -ln "multipleChatProviders" packages/sdk/test`.

## Steps

1. Read `params._meta['vscode.multipleChatProviders'] === true` in `initialize`.
2. Ask whether the connection may push `multipleChatProviders.enabled`, as `dispatchNeeds` answers for a root push.
3. If it may, apply `multipleChatProviders.enabled: true` as a `root/configChanged` from that connection.
4. Build the answer after that, so it says `multipleChatProviders` to a client of 1.1.0.
5. Do nothing when the gate is already on or the connection may not change it.

## Validation

- With no users and the gate set off, a window that flags it gets `multipleChatProviders`.
- On a host with users, a member without `config:change` leaves the gate off.
- Other clients see the key change on the root.

## Resume

The build reads `_meta['vscode.multipleChatProviders']` after version negotiation and before the answer.
When the gate is off, it asks `dispatchNeeds` for the grant a push of the key needs. It checks that grant with `heldToGrants`, as the root handler does.
When the connection may, it sets the key and dispatches a `root/configChanged`. It persists the root config, and applies the two effects a push has: chat movability and each session's `vscode.movable`.
A connection with no principal on a host with users is refused. That is every client that signs in after `initialize`. A personal connection token, or the host's own root connection, may turn it on.
`chat-own-agent.test.ts` has a case with no users that hears the root change on another window. Its other case leaves the gate off for a member without `config:change`, and on for a principal that holds it.
`pnpm exec tsc -p tsconfig.json --noEmit`, `chat-own-agent.test.ts` (10 tests), `root-config.test.ts` (41 tests) and `wire.test.ts` (17 tests) pass, and `pnpm boundary` reports none undeclared.
