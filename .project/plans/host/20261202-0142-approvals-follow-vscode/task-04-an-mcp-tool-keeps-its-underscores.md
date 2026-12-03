---
title: An MCP tool keeps its underscores
status: done
depends: []
layer: "sdk host"
refs:
  - "[code://packages/sdk/src/host/spawn.ts#L647-L655](../../../../packages/sdk/src/host/spawn.ts#L647-L655) - `mcpToolName`"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/claude/claudeAgentSession.ts#L139-L142 - the server name as the Claude SDK writes it
---

## Objective

`mcpToolName` is the tool name less its `mcp__<server>__` prefix, so `Mcp(srv/get__item)` matches `mcp__srv__get__item`.

## Files

- `UPDATE: packages/sdk/src/host/spawn.ts:647-655` - the prefix cut.
- `UPDATE: packages/sdk/test/permissionrules-mcp.test.ts` - the cases in *Validation*.

## Steps

1. Write the server's name with each character outside `[a-zA-Z0-9_-]` as `_`.
2. Cut `mcp__<written name>__` from the tool name when exactly one server of the session matches.
3. Keep today's answer for a name that no server's prefix matches.

## Validation

- `mcp__srv__get__item` gives `get__item`, and `Mcp(srv/get__item)` matches it.
- A server named `my.srv` matches `mcp__my_srv__tool`.
- A name with no `mcp__` prefix keeps today's answer.
- `node tools/test-run.mjs packages/sdk/test/permissionrules-mcp.test.ts` passes.

## Resume
