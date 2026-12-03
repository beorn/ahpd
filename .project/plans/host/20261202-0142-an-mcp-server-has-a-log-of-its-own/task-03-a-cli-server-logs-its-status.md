---
title: A CLI server logs its status
status: done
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

- **Done so far:** `Start.mcpServerLog(server, line)` is the seam a backend writes a server's log with, implemented in `spawn.ts` over `ctx.mcpLogs`. The Claude backend carries it into the session, and `servers.ts` writes a server's first record at info, "traffic is not logged for this server yet: the Claude CLI runs it", a later status change at info, and a status change that carries an error at error. Each read is compared with the last by server, so a read that changed nothing writes nothing. Every MCP server customization the session lists carries the channel template, the disk scan's included, through `withLogs` and `withMcpServerLogs`.
- **Next action:** none for this task.
- **Open questions:** none.
- **Watch out for:** the reads that are compared are `refreshMcp` and `describe`; `reconcileMcpServerEnablement`'s read writes nothing. `customizations.ts` needed no change because the template is put on where the session's list is built, and the probe's list stays bare. `spawn.ts`, `claude.ts` and `context.ts` are changed though *Files* does not list them, and the test is a new file, `packages/agent-claude/test/agent-claude-mcp-logs.test.ts`.

