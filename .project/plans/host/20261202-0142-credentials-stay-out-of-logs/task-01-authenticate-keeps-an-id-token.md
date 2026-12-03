---
title: authenticate keeps an ID token
status: done
depends: []
layer: "sdk"
refs:
  - "[code://packages/sdk/src/host/handshake.ts#L915-L935](../../../../packages/sdk/src/host/handshake.ts#L915-L935) - the params read, and the `accountId` check the new one copies"
  - "[code://packages/sdk/src/host/handshake.ts#L1101-L1108](../../../../packages/sdk/src/host/handshake.ts#L1101-L1108) - the credential kept on the connection"
  - "[code://packages/sdk/src/types/host.ts#L2181-L2190](../../../../packages/sdk/src/types/host.ts#L2181-L2190) - `Credential`"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentHostAuthenticationService.ts#L195 - VS Code's check of `idToken`
---

## Objective

`authenticate` takes an optional `idToken`, refuses one that is there and empty, and keeps it on the credential with its token.
Nothing reads it.

## Files

- `UPDATE: packages/sdk/src/host/handshake.ts:933-935` - the `idToken` check beside the `accountId` one.
- `UPDATE: packages/sdk/src/host/handshake.ts:1101-1108` - `idToken` kept on the credential.
- `UPDATE: packages/sdk/src/types/host.ts:2181-2190` - `Credential.idToken`, with a doc that it is account information and nothing here reads it.
- `UPDATE: packages/sdk/test/authenticate-watching.test.ts` - the cases in *Validation*.

## Steps

1. Read `params.idToken` the way the handler reads `accountId`.
2. Refuse a value that is not a nonempty string with `idToken must be a nonempty string`.
3. Keep it on the credential when the client sent it.
4. Leave the revoke branch, the log line and the nested host as they are.

## Validation

- `packages/sdk/test/authenticate-watching.test.ts`: the connection's credential holds a sent `idToken`.
- The same file: an empty one answers `-32602`, and an absent one leaves the field out.
- `pnpm -s typecheck` passes.

## Resume

Done on 2026-12-02: `authenticate` refuses an empty `idToken` with `-32602` and keeps a sent one with the token, and `Credential.idToken` says nothing here reads it.
Found: the host exposes no connection to a test. The credential cases drive `createHandshake` over a connection of their own in `authenticate-watching.test.ts`, not `createHost`.
Left: nothing.
