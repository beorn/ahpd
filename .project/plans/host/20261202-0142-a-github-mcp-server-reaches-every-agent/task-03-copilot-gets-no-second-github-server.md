---
title: Copilot gets no second GitHub server
status: todo
depends: [task-01-the-host-offers-githubs-mcp-server.md]
layer: "agent-acp"
refs:
  - "[code://packages/agent-acp/src/presets.ts#L157-L167](../../../../packages/agent-acp/src/presets.ts#L157-L167) - the `copilot` row"
---

## Objective

A session of the `copilot` row, or of a record based on it, is not given `github-mcp-server`, because Copilot's CLI starts its own.

## Files

- `UPDATE: packages/agent-acp/src/presets.ts:157-167` - the row says it leaves the host's GitHub server out.
- `UPDATE: packages/agent-acp/src/session/opening.ts` - the servers handed on `session/new` leave it out for such a row.
- `UPDATE: packages/agent-acp/test/agent-acp-token-proxy.test.ts` - the case in *Validation*.

## Steps

1. Add a row field that names the host servers the row leaves out, and set it on `copilot`.
2. Drop those names from the servers handed on `session/new`.
3. Keep a record's own `mcpServers` list able to name it back.

## Validation

- `packages/agent-acp/test/agent-acp-token-proxy.test.ts`: a `copilot` session gets the other host servers and not `github-mcp-server`; a `gemini` session gets it.
- The agent-acp suite passes.

## Resume

