---
title: Proxied traffic reaches the log
status: todo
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

