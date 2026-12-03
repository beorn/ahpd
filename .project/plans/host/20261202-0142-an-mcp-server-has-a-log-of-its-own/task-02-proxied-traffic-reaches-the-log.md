---
title: Proxied traffic reaches the log
status: done
depends:
  - task-01-a-server-log-channel-is-served.md
layer: "sdk"
refs:
  - "[code://packages/sdk/src/host/spawn.ts#L1365-L1368](../../../../packages/sdk/src/host/spawn.ts#L1365-L1368) - `proxyServer`"
  - "[code://packages/sdk/src/tools/server.ts#L668](../../../../packages/sdk/src/tools/server.ts#L668) - `openProxy`"
---

## Objective

Each request and answer through the ACP pass-through or the host's tools server is a record in that server's log.
The server's customization advertises the channel.

## Files

- `UPDATE: packages/sdk/src/tools/server.ts:668` - a callback for each request and answer the proxy passes.
- `UPDATE: packages/sdk/src/host/spawn.ts:1365-1368` - write those records to the server's log under the session.
- `UPDATE: packages/sdk/src/host/tooling.ts` - the host's tools server writes its calls and answers.
- `UPDATE: packages/sdk/test/` - the proxy suite; find it with `rg -ln "openProxy" packages/sdk/test`.

## Steps

1. Add the channel template to the MCP server customizations these servers show as.
2. Write each JSON-RPC request as a debug record, and each answer and error as a trace or error record.
3. Leave out every request header.
4. Write an upstream failure, with its status, as an error record.

## Validation

- A proxied `tools/call` gives one request record and one answer record on the channel.
- No record holds a header value.
- A subscriber of another session's server receives nothing.

## Resume

- **Done so far:** `ToolsServers.open` and `openProxy` take a `McpTraffic` callback, and every proxied request is a debug record and every answer a trace record, or an error record at 400 and above. An upstream that fails, redirects or cannot be reached is an error record, with its status where there is one. The host's tools server writes the same records for each call and answer, and a failed result is an error. `spawn.ts` gives each server a callback that writes to `ctx.mcpLogs` under the session URI, only when the server has a name.
- **Next action:** none for this task.
- **Open questions:** none.
- **Watch out for:** `packages/sdk/src/host/tooling.ts` is listed in *Files* but needed no change, because the traffic passes in `tools/server.ts` and the wiring is in `spawn.ts`. `Start.toolsServer` gained `name`, and `agent-acp` publishes the host's tools server as the customization `host`, so the records match its subscribers. No record holds a header value.

