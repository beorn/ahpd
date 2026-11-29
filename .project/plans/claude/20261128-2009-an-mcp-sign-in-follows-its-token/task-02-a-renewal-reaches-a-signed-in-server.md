---
title: A renewal reaches a signed-in server
status: done
depends: [task-01-a-failed-reconnect-keeps-the-wait.md]
layer: "sdk, agent-claude"
refs:
  - "[code://packages/sdk/src/host/handshake.ts#L914-L917](../../../../packages/sdk/src/host/handshake.ts#L914-L917) - the `awaiting()` filter"
---

## Objective

A targeted token reaches its session's chats whether the server waits or not, and agent-claude applies a renewal for a server it signed in.

## Files

- `UPDATE: packages/sdk/src/host/handshake.ts:914-917` - a targeted token skips the `awaiting()` filter.
- `UPDATE: packages/agent-claude/src/session/servers.ts:792-818` - a `signedIn` map beside `wanted`, read by `authenticated`.
- `UPDATE: packages/sdk/test/authenticate-target.test.ts` - a renewal for a signed-in server reaches its chat.
- `UPDATE: packages/agent-claude/test/agent-claude-mcp-sign-in.test.ts` - a renewal replaces the header.

## Steps

1. Hand a targeted token to every chat of the target session in `handshake.ts`.
2. Keep the `awaiting()` filter for a token with no target.
3. Keep each signed-in server in a `signedIn` map after it leaves `wanted`.
4. Look the resource up in `wanted` and then in `signedIn` in `authenticated`.
5. Drop a server from both maps when it leaves the session's set.
6. Write the tests.

## Validation

- `authenticate-target.test.ts`: a renewal reaches the chat of a signed-in server.
- `agent-claude-mcp-sign-in.test.ts`: a renewal replaces the `Authorization` header.

## Resume

`handshake.ts` gives a targeted token to every chat of its session, and keeps the `awaiting()` filter for a token with no target.
`servers.ts` keeps a `signedIn` map; `authenticated` reads `wanted`, then `signedIn` for a named server.
`discover` moves a signed-in server that reports `needs-auth` back to `wanted` with its metadata, without a new fetch.
A server the CLI no longer reports leaves both maps.
Tests: the renewal cases in `authenticate-target.test.ts` and `agent-claude-mcp-sign-in.test.ts`.
