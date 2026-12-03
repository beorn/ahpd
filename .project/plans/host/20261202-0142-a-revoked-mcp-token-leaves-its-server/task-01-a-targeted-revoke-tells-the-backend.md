---
title: A targeted revoke tells the backend
status: done
depends: []
layer: "sdk"
refs:
  - "[code://packages/sdk/src/host/handshake.ts#L966-L991](../../../../packages/sdk/src/host/handshake.ts#L966-L991) - the revoke branch"
  - "[code://packages/sdk/src/host/handshake.ts#L240-L262](../../../../packages/sdk/src/host/handshake.ts#L240-L262) - `expiredOnServer`"
---

## Objective

A revoke with a target that took a token calls `expiredOnServer` for that target, and sends no `auth/required` whatever the chats answer.

## Files

- `UPDATE: packages/sdk/src/host/handshake.ts:966-991` - the revoke calls `expiredOnServer` when it took a token with a target, and the comment says so.
- `UPDATE: packages/sdk/test/authenticate-target.test.ts` - the cases in *Validation*.
- `UPDATE: packages/agent-acp/test/agent-acp-targeted-token.test.ts` - the bridge case.
- `UPDATE: docs/sdk/AUTHENTICATION.md` - a revoked MCP token reaches the backend.

## Steps

1. Call `expiredOnServer(resource, target)` when `connection.tokens.delete(key)` answers true and the revoke has a `target`.
2. Ignore its answer: send no `auth/required`.
3. Rewrite the comment that says the host tells nothing running.
4. Add one sentence to `AUTHENTICATION.md`.

## Validation

- `packages/sdk/test/authenticate-target.test.ts`: a targeted revoke calls the chat's `expired` with the resource and the server.
- The same file: an untargeted revoke does not, and neither sends `auth/required`.
- `packages/agent-acp/test/agent-acp-targeted-token.test.ts`: after a revoke the pass-through sends no `authorization`, and the server reads `authRequired` with reason `expired`.
- The sdk and agent-acp suites pass.

## Resume

Done. The revoke branch calls `expiredOnServer(resource, target)` when it deleted a token and the revoke named a target, and ignores its answer. The comment now says which revokes tell a backend and which do not.

Two cases were added to `packages/sdk/test/authenticate-target.test.ts`. A targeted revoke asks the session's chat for the resource and the server, and sends no `auth/required`. An untargeted revoke asks no chat.

The ACP case is in `packages/agent-acp/test/agent-acp-targeted-token.test.ts`. It mounts the host's pass-through on a loopback listener, sends a token upstream, then revokes it. The next pass-through request carries no `authorization`, and the server reads `authRequired` with reason `expired`.

`pnpm exec tsc -p tsconfig.json --noEmit` and `pnpm boundary` pass. The reviewer's suite runs pass.

