---
title: The host serves client forwarding
status: done
depends: []
layer: "sdk"
refs:
  - "[code://packages/sdk/src/host/shellauth.ts#L17-L30](../../../../packages/sdk/src/host/shellauth.ts#L17-L30) - the sibling this copies: the socket folder, the helper, `envFor`"
  - "[code://packages/sdk/src/host/spawn.ts#L1190-L1196](../../../../packages/sdk/src/host/spawn.ts#L1190-L1196) - where an agent process gets the helper variables"
  - "[code://packages/sdk/src/host/shells.ts#L262-L268](../../../../packages/sdk/src/host/shells.ts#L262-L268) - where a shell gets them"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentHostClientForwarding.ts#L308-L421 - the sandbox rule, the credential helper, the SSH socket
---

## Objective

While the root key `clientForwarding` is on, the host answers `vscode.clientForwarding`.
The processes it starts then reach the client's Git credentials and its SSH and GPG agents.

## Files

- `UPDATE: packages/sdk/src/vscoderootconfig.ts:284-289` - add `clientForwarding`, a boolean, default `false`, beside `shellAuthentication`.
- `CREATE: packages/sdk/src/host/forwarding.ts` - the sockets, the credential helper, `envFor`, the client registry and the sandbox rule.
- `UPDATE: packages/sdk/src/host/context.ts` - the forwarding service on the context, beside `shellAuth`.
- `UPDATE: packages/sdk/src/host.ts` - create the service, update it on start and on a root change, close it on stop.
- `UPDATE: packages/sdk/src/host/handshake.ts` - read `vscode.clientForwarding` from the client, and answer it while the key is on.
- `UPDATE: packages/sdk/src/host/actions.ts` - update the service when `clientForwarding` changes.
- `UPDATE: packages/sdk/src/host/spawn.ts:1196` - add the forwarding variables to `helperEnv` for a chat on this host.
- `UPDATE: packages/sdk/src/host/shells.ts:268` - the same for a shell.
- `CREATE: packages/sdk/test/host-forwarding.test.ts` - the capability, the variables, the sandbox rule, the owner rule and the fallback.

## Steps

1. Declare `clientForwarding` in `vscoderootconfig.ts`, and say in its description that a process in the container can read a forwarded password.
2. Write `forwarding.ts` with VS Code's method names and shapes from `clientForwardingProtocol.ts`.
3. Keep the clients that said `vscode.clientForwarding`, newest last, each with the result of `vscode/forwarding/describe`.
4. Pick the newest such client whose principal owns the session; on a host with no users, pick the newest one.
5. Listen on an SSH agent socket and a Git credential socket in an owner-only folder under `/tmp`.
6. Write the credential helper script, and set `credential.helper` with `GIT_CONFIG_COUNT`, `GIT_CONFIG_KEY_<n>` and `GIT_CONFIG_VALUE_<n>`.
7. Answer a helper's request with `vscode/forwarding/gitCredential` to the picked client.
8. Drop the answer when a session turned its sandbox on while the client answered.
9. Forward an SSH agent connection with `vscode/forwarding/open`, `data` and `close`, base64 in both directions.
10. Serve the host's own agent when no client offers one, and an empty agent when the host has none.
11. Serve the GPG agent and `keyboxd` sockets the same way, except on Windows.
12. Return no variables, and forward nothing, while any session on the host has its sandbox on.
13. Return `SSH_AUTH_SOCK` and the helper variables from `envFor(chat)` only while the key is on.
14. Remove the folder and close every forwarded connection when the key goes off or the host stops.
15. Answer `vscode.clientForwarding: true` in the `initialize` `_meta` only to a client that said it, and only while the key is on.

## Validation

- Test in `packages/sdk/test/host-forwarding.test.ts` that the capability follows the key.
- Test in the same file that a fake client serves a credential and an agent connection.
- The same file: a sandboxed session empties both; another person's client is never picked; the fallback agent serves.
- `pnpm --filter @ahpd/sdk test` and `pnpm typecheck`, both green.

## Resume

Done 2026-12-02. The capability, the variables, the sandbox rule, the owner rule, the fallback and the sockets have tests in `packages/sdk/test/host-forwarding.test.ts`. They pass, and so do the typecheck and the boundary check.

