---
title: A session placed off this host has a token of its own
status: done
depends: []
layer: "sdk | server"
refs:
  - "[code://packages/sdk/src/host/spawn.ts#L1330-L1371](../../../../packages/sdk/src/host/spawn.ts#L1330-L1371) - where a session off this host is made a nested session"
  - "[code://packages/sdk/src/sessions/nested.ts#L138-L180](../../../../packages/sdk/src/sessions/nested.ts#L138-L180) - `NestedOptions`"
  - "[code://packages/sdk/src/sessions/nested.ts#L1311-L1340](../../../../packages/sdk/src/sessions/nested.ts#L1311-L1340) - `bringUp`, the nested start every road to a nested session goes through"
  - "[code://packages/sdk/src/host/lifecycle.ts#L843](../../../../packages/sdk/src/host/lifecycle.ts#L843) - `removeSession`, where a session's tokens are dropped"
  - "[code://packages/server/src/proxy/caller.ts#L25-L44](../../../../packages/server/src/proxy/caller.ts#L25-L44) - `SessionCaller`, the shape `whose` answers"
  - "[code://packages/server/src/commands/run.ts#L764-L789](../../../../packages/server/src/commands/run.ts#L764-L789) - `proxied`, where `whose` is wired"
---

## Objective

A nested start on a machine whose port says `modelGateway(id)` mints a random token for its chat, when the agent declares a `gateway` variable.
The gateway's `whose` answers the token's session, chat, owner, principal and scope.
It answers nothing once the chat closes, its host ends or the session is removed.
A session on such a machine is refused at start while this host serves no model API.

## Files

- `CREATE: packages/sdk/src/session-tokens.ts` - `sessionTokens()`: `mint(chat, holder)`, `whose(token)`, `drop(chat, token?)`, `dropSession(session)`; only a SHA-256 of each token is kept.
- `UPDATE: packages/sdk/src/types/computers.ts:62-81` - `NestedGateway` and `NestedStart.gateway`.
- `UPDATE: packages/sdk/src/types/computers.ts:403-412` - `ComputerPort.modelGateway?(id): Promise<boolean>` beside `remote`.
- `UPDATE: packages/sdk/src/types/machine.ts:100-103` - `EnvNeed.gateway?: 'key' | 'url'`.
- `UPDATE: packages/sdk/src/sessions/nested.ts:124-180` - `NestedAsked.gateway` and `NestedOptions.gateway`, which opens and closes a token.
- `UPDATE: packages/sdk/src/sessions/nested.ts:211-232` - `startInside` passes `gateway` to `nested`.
- `UPDATE: packages/sdk/src/sessions/nested.ts:1311-1340` - `bringUp` opens a token before the start and closes it when the host ends or the start fails.
- `UPDATE: packages/sdk/src/host/spawn.ts:1330-1371` - the gateway of a nested session: the port's answer, the agent's `gateway` needs, the refusal with no model API.
- `UPDATE: packages/sdk/src/types/host.ts` - `HostOptions.modelGatewayAt?()`, the local URL of this host's model API, and `Host.whose(token)`.
- `UPDATE: packages/sdk/src/host.ts` - the token table beside the sessions, and `whose`.
- `UPDATE: packages/sdk/src/host/lifecycle.ts:843` - `dropSession` in `removeSession`.
- `UPDATE: packages/server/src/commands/run.ts:764-789` - `whose` from the host, and `modelGatewayAt` from the listener that carries the model API.
- `CREATE: packages/sdk/test/session-tokens.test.ts` - the table on its own.
- `CREATE: packages/sdk/test/nested-gateway.test.ts` - a nested start on a gateway machine, through a host.
- `CREATE: packages/server/test/gateway-session-token.test.ts` - a call through the gateway with a session's token.

## Steps

1. Write `sessionTokens()`: 32 random bytes in base64url per token, keyed by its SHA-256, one per chat.
2. Make `mint` for a chat replace that chat's earlier token, so a restart leaves only the new one.
3. Make `drop(chat, token)` drop the chat's token only while it is still that token.
4. Make `whose` read the holder through a function, so each call reads the current owner and scope.
5. Add `EnvNeed.gateway`, `NestedGateway`, `NestedStart.gateway` and `ComputerPort.modelGateway`, each documented.
6. Add `NestedOptions.gateway` with `open(id)` and `close(token)`, and call `open` in `bringUp` before the host starts.
7. Pass the opened gateway in `NestedAsked` and on to `nested`; never to `connect`, since a node has no profile.
8. Call `close` when the host exits, closes or errors, when the start throws, and when the session closes.
9. In `spawn.ts`, open a gateway only for a machine off this host whose port answers `modelGateway(id)` true.
10. Read the `key` and `url` variables from `agent.machine()`, and open nothing when there are none.
11. Refuse with a sentence when `modelGatewayAt()` answers nothing, naming the machine and both ways out.
12. Mint for the chat URI, with a holder of the session, the chat, `kept.owner`, `ctx.principalFor` and the charged scope.
13. Expose `whose` on the host, and drop the session's tokens in `removeSession`.
14. In `run.ts`, pass `whose: (token) => host.whose(token)` to `proxied`.
15. In `run.ts`, answer `modelGatewayAt` with the loopback URL of the listener that carries the model API, or nothing.
16. Never write a token into a log line, an error or a sentence.

## Validation

- `packages/sdk/test/session-tokens.test.ts`: mint, whose, a wrong token, a second mint for the chat, `drop` of an old token, `dropSession`.
- `packages/sdk/test/nested-gateway.test.ts`: `whose` answers the token of a gateway start with the session's owner.
- `packages/sdk/test/nested-gateway.test.ts`: after a dispose, a close or a host that ends, `whose` answers nothing.
- `packages/sdk/test/nested-gateway.test.ts`: a machine whose port answers false, and an agent with no `gateway` need, start with no gateway.
- `packages/sdk/test/nested-gateway.test.ts`: with no model API the session fails with the sentence; no log line or error holds the token.
- `packages/server/test/gateway-session-token.test.ts`: a call with the token reaches the provider and charges the session's owner.
- `packages/server/test/gateway-session-token.test.ts`: the gateway answers a call after `drop` with a 401.
- `pnpm exec tsc -p tsconfig.json --noEmit` and `pnpm boundary` pass.

## Resume

Done 2026-12-04.
The nested session drops its own token when its host inside exits or errors, when its start fails, and when it closes.
`removeSession` drops the session's tokens as well, before the rest of the removal.
`whose` reads the holder at each call through `kept.owner`, `ctx.principalFor` and `charged`.
The daemon passes `modelGatewayAt` to `createHost` and to `host.replace`, so a fold keeps it.
`session-tokens.test.ts`, `nested-gateway.test.ts` and `gateway-session-token.test.ts` pass.
