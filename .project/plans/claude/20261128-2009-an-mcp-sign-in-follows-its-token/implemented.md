---
title: An MCP sign-in follows its token - implemented
date: 2026-11-28
refs:
  - git://ce2b63dff - the last code commit, tasks 01 to 04
  - "[code://packages/sdk/src/sessions/nested.ts](../../../../packages/sdk/src/sessions/nested.ts)"
  - "[code://packages/agent-claude/src/session/servers.ts](../../../../packages/agent-claude/src/session/servers.ts)"
  - "[code://packages/agent-claude/src/session/customizations.ts](../../../../packages/agent-claude/src/session/customizations.ts)"
  - "[code://packages/sdk/src/host/handshake.ts](../../../../packages/sdk/src/host/handshake.ts)"
  - "[code://packages/sdk/src/types/session.ts](../../../../packages/sdk/src/types/session.ts)"
---

A Claude session's MCP server keeps waiting for a sign-in when its reconnect fails.
A token aimed at a server already signed in renews its header.
An expired targeted token takes the header away, and the server reads `authRequired` with reason `expired`.
A failed call of a server's tool makes the session read the server status again, so a server the CLI moved to `needs-auth` reads `authRequired`.
A Claude session that runs in a computer renews a signed-in server and shows an expired token the same way.

## What was built

- [`code://packages/agent-claude/src/session/servers.ts`](../../../../packages/agent-claude/src/session/servers.ts) - the sign-in state of each server: `wanted`, the new `signedIn` map and `lapsed` set, and the `expired` method.
- [`code://packages/agent-claude/src/session/customizations.ts`](../../../../packages/agent-claude/src/session/customizations.ts) - a server in `lapsed` reads `authRequired` with reason `expired`.
- [`code://packages/agent-claude/src/session/stream.ts`](../../../../packages/agent-claude/src/session/stream.ts) - `results` re-reads the server status once after a failed MCP tool result.
- [`docs/sdk/AUTHENTICATION.md`](../../../../docs/sdk/AUTHENTICATION.md) - an MCP server's token: renewal, expiry and a refused call.
- [`code://packages/sdk/src/host/handshake.ts`](../../../../packages/sdk/src/host/handshake.ts) - a targeted token reaches every chat of its session, and `expireToken` asks the chats before it sends `auth/required`.
- [`code://packages/sdk/src/types/session.ts`](../../../../packages/sdk/src/types/session.ts) - the optional `Session.expired(resource, server)`, and the optional `expiresIn` of `Session.authenticated`.
- [`code://packages/sdk/src/sessions/nested.ts`](../../../../packages/sdk/src/sessions/nested.ts) - a nested session's `expired`, and its renewal of a server that has signed in.
- [`code://packages/sdk/src/sessions/nested.ts`](../../../../packages/sdk/src/sessions/nested.ts) - `expired` waits for the host inside: true when its server reads `expired`, false when it sends `auth/required`.
- [`code://packages/sdk/src/sessions/nested.ts`](../../../../packages/sdk/src/sessions/nested.ts) - `authenticated` sends a token's `expiresIn` inside, where the host inside runs the token out.

## Verified

- `packages/agent-claude/test/agent-claude-mcp-sign-in.test.ts` - 4 tests pass: a failed reconnect, a renewal, an expiry, a refused call.
- `packages/sdk/test/authenticate-target.test.ts` - 10 tests pass, with a renewal case, three expiry cases and the `expiresIn` a chat gets.
- `packages/sdk/test/nested-proxy.test.ts` - a nested renewal, two nested expiries, a nested token with no expiry, and a backend inside with no `expired` pass.
- The agent-claude suite: 76 files, 755 tests pass.
- The sdk suite: 298 files, 5470 tests pass and 6 are skipped.
- The computer suite: 44 files, 701 tests pass and 4 are skipped.
- `pnpm -s typecheck` passes.

## Departures from the plan

- Task 02 - `discover` moves a signed-in server that reports `needs-auth` back to `wanted` with the metadata it published, without a new fetch.
- Task 02 - a server leaves `wanted`, `signedIn` and `lapsed` when the CLI no longer reports it, in `refreshMcp`.
- Task 02 - a token with no target still reaches only a waiting server, so a renewal must name its server.
- Task 03 - a lapsed server reads `expired` while the CLI reports it `connected`, `pending` or `needs-auth`.
- Task 03 - a lapsed server that the CLI reports `disabled` or `failed` reads as the CLI says.
- Task 03 - the Claude backend now takes the expiry, so the old sdk expiry test runs on a backend with no `expired`.
- Task 04 - steps 2 and 3 are dropped, with the check that the session needs input.
- Task 04 - AHP 1.1.0 `McpServerAuthRequiredState` asks for `InputNeeded` only for a server that backs a running tool call.
- Task 04 - the host raises that as `toolAuthentication` from the chat state, and the refused call is already complete, so no new entry is right.
- Task 04 - the release note is left to the lead.
- Task 05 - `8d25e23e0` answered true for every token sent inside with an expiry, and steps 9 to 11 fixed that.
- Task 05 - before the fix, a backend inside with no `expired` left its client with no signal.
- Task 05 - the nested `expired` waits for the inner request timeout at most, and then answers false.
- Task 05 - the nested test fixture now publishes its server with `session/customizationsChanged`, as a Claude session does.
- `docs/sdk/AUTHENTICATION.md` - the targeted-token paragraph no longer says a token for a server that does not wait is `-32602`, which the code did not do.
