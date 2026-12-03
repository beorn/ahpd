---
title: Claude drops a token before its CLI starts
status: todo
depends: []
layer: "agent-claude"
refs:
  - "[code://packages/agent-claude/src/session/servers.ts#L836-L866](../../../../packages/agent-claude/src/session/servers.ts#L836-L866) - an early token goes into `ctx.mcpServers`"
  - "[code://packages/agent-claude/src/session/servers.ts#L894-L917](../../../../packages/agent-claude/src/session/servers.ts#L894-L917) - `expired`"
---

## Objective

agent-claude's `expired` takes a server's token before its CLI starts, and answers true.
The header leaves `ctx.mcpServers`, and the server waits for a sign-in under what it published.

## Files

- `UPDATE: packages/agent-claude/src/session/servers.ts:894-917` - with no `ctx.query`, the header goes and the maps change as with one, without `setMcpServers`.
- `UPDATE: packages/agent-claude/test/agent-claude-mcp-sign-in.test.ts` - the cases in *Validation*.

## Steps

1. Remove `to === undefined` from the early return of `expired`.
2. Take the `Authorization` header off and move the server to `wanted` and `lapsed`, as today.
3. Call `setMcpServers` and `refreshMcp` only when the session has a `ctx.query`.
4. Answer true.

## Validation

- `packages/agent-claude/test/agent-claude-mcp-sign-in.test.ts`: a token arrives before the CLI starts, then expires.
- The same file: the CLI's options then hold no `Authorization`, and the server reads `authRequired` with reason `expired`.
- The agent-claude suite passes.

## Resume

