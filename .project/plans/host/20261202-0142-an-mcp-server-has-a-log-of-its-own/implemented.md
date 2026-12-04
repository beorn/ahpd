---
title: An MCP server has a log of its own - implemented
date: 2026-12-02
refs:
  - git://41b968fa79c0b4bfcc049c583842ba71098d4c33
  - "[code://packages/sdk/src/host/mcplogs.ts](../../../../packages/sdk/src/host/mcplogs.ts)"
  - "[code://packages/sdk/src/tools/server.ts](../../../../packages/sdk/src/tools/server.ts)"
  - "[code://packages/agent-claude/src/session/servers.ts](../../../../packages/agent-claude/src/session/servers.ts)"
---

A VS Code window opens an MCP server's output channel and reads what that server did.
For a server whose traffic passes through ahpd, the log holds that traffic.
For a server the Claude CLI runs, the log holds its status changes and errors.
The log reaches only the client that asked for it, never the host's log or its telemetry.

## What was built

- [`code://packages/sdk/src/host/mcplogs.ts`](../../../../packages/sdk/src/host/mcplogs.ts) - builds and parses VS Code's `ahp-otlp://mcp-logs/<session>/<server>/{level}`, with both segments in base64url so a name with `/` survives.
- A record goes only to the connections subscribed to that server's channel at a level the record reaches. A subscriber must hold the session's read and own it, and `file:watch`.
- `withMcpServerLogs` puts the channel template on a customization's `_meta`. `telemetry.ts` shares the `ExportLogsServiceRequest` shape.
- [`code://packages/sdk/src/tools/server.ts`](../../../../packages/sdk/src/tools/server.ts) - each proxied request is a debug record and each answer a trace record, or an error record at 400 and above. A failed, redirected or unreachable upstream is an error record. No record holds a header value.
- The host's tools server writes the same records, and `agent-acp` publishes it as the customization `host`.
- `Start.mcpServerLog(server, line)` is the seam a backend writes with, implemented in `spawn.ts`.
- [`code://packages/agent-claude/src/session/servers.ts`](../../../../packages/agent-claude/src/session/servers.ts) - the first record says traffic is not logged for the server, a status change is info, and one that carries an error is error. A read that changed nothing writes nothing.

## Verified

- `mcplogs.test.ts`, `tools-proxy.test.ts`, `toolserver.test.ts`, `agent-claude-mcp-logs.test.ts` and `agent-acp-targeted-token.test.ts`.
- The PR body states no counts or suite run.

## Departures from the plan

- `tooling.ts` needed no change, because the traffic passes in `tools/server.ts` and the wiring is in `spawn.ts`.
- `spawn.ts`, `claude.ts` and `context.ts` changed, though the *Files* lists did not name them.
- `Start.toolsServer` gained `name`.

## Left for later

- The Claude CLI's traffic is not logged, only its status and errors. The first record says so.
