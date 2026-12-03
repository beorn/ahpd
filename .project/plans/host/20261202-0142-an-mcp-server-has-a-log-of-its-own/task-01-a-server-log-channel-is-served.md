---
title: A server log channel is served
status: done
depends: []
layer: "sdk"
refs:
  - "[code://packages/sdk/src/host/telemetry.ts#L153-L171](../../../../packages/sdk/src/host/telemetry.ts#L153-L171) - the fan-out to subscribed log channels"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/otlp/mcpServerLogsChannel.ts#L6-L50 - the template and its parser
---

## Objective

The host serves `ahp-otlp://mcp-logs/<session>/<server>/{level}`, and a record written for a server reaches only the connections subscribed to its channel.

## Files

- `CREATE: packages/sdk/src/host/mcplogs.ts` - the template, its parser, and `write(session, server, level, record)`.
- `UPDATE: packages/sdk/src/host/telemetry.ts` - a channel under `mcp-logs` is not the host's log, and accepts a subscription.
- `CREATE: packages/sdk/test/mcplogs.test.ts` - the channel's cases.

## Steps

1. Port VS Code's template builder and parser, with base64url segments.
2. Accept a subscription to a parsed channel whose session the connection may read.
3. Send each record as `otlp/exportLogs` to each subscribed connection whose level the record reaches.
4. Write no record to the host's log, its OTLP channels or an exporter.
5. Add a helper that puts the template on an MCP server customization's `_meta`.

## Validation

- A record for one server reaches its subscriber and no subscriber of another server.
- A connection that may not read the session cannot subscribe.
- The host's log channel receives nothing from `write`.

## Resume

- **Done so far:** `packages/sdk/src/host/mcplogs.ts` builds and parses VS Code's `ahp-otlp://mcp-logs/<session>/<server>/{level}`, with both segments in base64url, and writes a record only to the connections subscribed to that server's channel at a level the record reaches. The record is the `ExportLogsServiceRequest` shape `telemetry.ts` now shares. `withMcpServerLogs` puts the template on a customization's `_meta` under `vscode.agentHost/mcpServerLogs`. A parsed channel is stateless in a snapshot, and a subscriber must hold the session's read and own it.
- **Next action:** none for this task.
- **Open questions:** none.
- **Watch out for:** a subscribe to a server's log needs `file:watch` too, as every `ahp-otlp` channel does in `channelRead`.

