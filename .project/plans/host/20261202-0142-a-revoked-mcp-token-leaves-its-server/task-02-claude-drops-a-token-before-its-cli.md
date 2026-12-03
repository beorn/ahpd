---
title: Claude drops a token before its CLI starts
status: done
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

Done. `expired` no longer refuses a session with no CLI. It takes the header off the server's config, moves the server to `wanted` and `lapsed`, and answers true. `setMcpServers` and `refreshMcp` run only when a CLI is there. The session's first CLI starts with the header-less set, and its first status read draws the server `authRequired` with reason `expired`.

The test is in `packages/agent-claude/test/agent-claude-mcp-sign-in.test.ts`. It takes a token before the first send, then expires it. It starts the CLI, and checks its options carry no `Authorization`. The server's row then reads `authRequired` with reason `expired`.

`pnpm exec tsc -p tsconfig.json --noEmit` and `pnpm boundary` pass. The reviewer's suite runs pass.

