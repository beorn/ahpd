---
title: A revoked MCP token leaves its server - implemented
date: 2026-12-02
refs:
  - git://4604a7917
  - "[code://packages/sdk/src/host/handshake.ts](../../../../packages/sdk/src/host/handshake.ts)"
  - "[code://packages/agent-claude/src/session/servers.ts](../../../../packages/agent-claude/src/session/servers.ts)"
---

A revoke that names one MCP server now reaches the session that holds it.
The server stops getting the old token and asks for a sign-in again.
Before, such a revoke only deleted the host's copy, and a running backend kept sending the token upstream.

## What was built

- [`code://packages/sdk/src/host/handshake.ts`](../../../../packages/sdk/src/host/handshake.ts) - `authenticate` with an empty token and a `target` calls the session's backend `expired` for that server, as an expiry does.
  It sends the client no `auth/required`, since the client that revoked already knows.
  A revoke with no target tells nothing running, as before.
- [`code://packages/agent-claude/src/session/servers.ts`](../../../../packages/agent-claude/src/session/servers.ts) - an expiry or revoke before the CLI starts takes the header off the server's config.
  The first CLI starts without it, and the server draws `authRequired` with reason `expired`.
- `docs/sdk/AUTHENTICATION.md` describes the revoke.

## Verified

- Two cases in `authenticate-target.test.ts`.
- `agent-acp-targeted-token.test.ts` checks that the upstream sees no `authorization` after the revoke.
- A case in `agent-claude-mcp-sign-in.test.ts`.
- The sdk, agent-claude, agent-acp and computer suites pass.

## Departures from the plan

- none

## Left for later

- The final verification checklist runs by hand.
