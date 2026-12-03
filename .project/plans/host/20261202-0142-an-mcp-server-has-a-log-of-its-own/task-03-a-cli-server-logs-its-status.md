---
title: A CLI server logs its status
status: todo
depends:
  - task-01-a-server-log-channel-is-served.md
layer: "agent-claude, sdk"
refs:
  - "[code://packages/agent-claude/src/session/servers.ts#L264](../../../../packages/agent-claude/src/session/servers.ts#L264) - `mcpServerStatus()`"
  - "[code://packages/agent-claude/src/session/servers.ts#L608](../../../../packages/agent-claude/src/session/servers.ts#L608) - the status read again"
  - npm://@anthropic-ai/claude-agent-sdk@0.3.325 - `sdk.d.ts#L1348-L1372` `McpServerStatus`
---

## Objective

A server the Claude CLI runs advertises the channel, and its log holds each status change and each error ahpd reads from `mcpServerStatus()`.

## Files

- `UPDATE: packages/sdk/src/types/agent.ts` - a `Start` function a backend writes a server's log records with.
- `UPDATE: packages/agent-claude/src/session/servers.ts:264` - write a record when a server's status or error changes.
- `UPDATE: packages/agent-claude/src/session/servers.ts:608` - the same on the second read.
- `UPDATE: packages/agent-claude/test/` - the servers suite; find it with `rg -ln "mcpServerStatus" packages/agent-claude/test`.

## Steps

1. Add the channel template to each MCP server customization the CLI reports.
2. Compare each read with the last one per server.
3. Write a status change as an info record, and an error as an error record.
4. Write as the channel's first record that traffic is not logged for this server yet.

## Validation

- A server that goes from `pending` to `failed` with an error gives two records.
- A read with no change writes nothing.
- The first record says that traffic is not logged.

## Resume

