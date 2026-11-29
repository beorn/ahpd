---
title: An ACP agent reaches MCP through the host
created: 2026-11-29
refs:
  - git://bae7f6087 - the ahpd main the facts were checked at
  - git://abfb33748 - beorn's fork: a pass-through to an upstream MCP server on the tools listener
  - git://41bf02a30 - beorn's fork: agent-acp hands the agent the pass-through, and takes renewals and expiries
  - git://83c7da1b4 - beorn's fork: each configured server is an `mcpServer` customization, so a targeted token can name it
  - git://46fa719e9 - beorn's fork: `protectedResource` moves to the sdk
  - git://0dd84de8d - beorn's fork: one builder for an MCP server's customization
  - "[code://packages/agent-acp/src/session/opening.ts#L135](../../packages/agent-acp/src/session/opening.ts#L135) - the servers agent-acp hands the agent"
  - "[code://packages/agent-acp/src/session/opening.ts#L596](../../packages/agent-acp/src/session/opening.ts#L596) - `session/new` carries them once"
---

# An ACP agent reaches MCP through the host

A token a client renews for an MCP server never reaches an ACP agent.
ACP hands a server its URL and headers once, at `session/new`.
An ACP agent reaches each configured HTTP MCP server through the host instead, so a renewal and an expiry apply on the next request.
Each such server also shows as the session's `mcpServer` customization, so a client can sign in to it.

## What others do

- beorn's fork, 5 commits: the tools listener opens `/ahp-mcp/<uuid>` with a token of its own for each server. The agent gets that URL and token. The host keeps the configured headers and the client's token, and adds the current one to each request it forwards.
- The pass-through forwards only the MCP headers, refuses a redirect, and tells the session of a 401 or 403. A machine that cannot reach the daemon gets the server direct, with a log line that a renewal will not reach it.
- Each configured server is an `mcpServer` customization with a stable id, `starting` until the open answers and `ready` after.

## What ahpd has today

- agent-acp hands `start.mcpServers` to the agent in `session/new`, `session/load` and `session/resume`, once.
- agent-acp has no `authenticated` and no `expired`, so a targeted token for an ACP session reaches nothing.
- An ACP session publishes no `mcpServer` customization for a configured server.
- agent-claude has the renewal and the expiry since #513, through the Claude CLI.

## Who writes

- `packages/agent-acp/src/session/opening.ts`: `acp/20261129-0131-a-request-ahpd-owes-has-a-bound` does not touch it. `host/20261128-2009-a-record-names-its-mcp-servers`, merged as #514, chose which servers reach it.
- The tools listener in `packages/sdk/src/tools/`: #510 added the host tool time limit there.

## The change

- The tools listener serves a pass-through per configured HTTP MCP server, with a token of its own.
- The pass-through adds the session's current token to each request.
- agent-acp hands the agent the pass-through, takes `authenticated` and `expired`, and publishes each server as an `mcpServer` customization.
- A machine that cannot reach the daemon gets the server direct.

## Open points

- A new route on the tools listener and a second way a server reaches an agent. The review rated it a large change.
