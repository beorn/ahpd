---
title: Copilot gets no second GitHub server
status: done
depends: [task-01-the-host-offers-githubs-mcp-server.md]
layer: "agent-acp"
refs:
  - "[code://packages/agent-acp/src/presets.ts#L157-L168](../../../../packages/agent-acp/src/presets.ts#L157-L168) - the `copilot` row"
  - "[code://packages/agent-acp/src/session/opening.ts#L337-L395](../../../../packages/agent-acp/src/session/opening.ts#L337-L395) - `serversFor`, the servers handed on `session/new`"
---

## Objective

A session of the `copilot` row, or of a record based on it, is not given `github-mcp-server`, because Copilot's CLI starts its own.

## Files

- `UPDATE: packages/agent-acp/src/presets.ts:157-168` - the row's `ownServers` names `github-mcp-server`.
- `UPDATE: packages/agent-acp/src/plugin.ts:424-510` - a record's options carry `leavesOutServers`, the row's `ownServers` less the record's own list.
- `UPDATE: packages/agent-acp/src/types.ts:142` - `leavesOutServers` on `AcpOptions`.
- `UPDATE: packages/agent-acp/src/agent.ts:246-260` - a session is created with those servers left out of `Start.mcpServers`.
- `UPDATE: packages/agent-acp/src/session/opening.ts:69-72` - `leavesOutServers` is a live key.
- `UPDATE: packages/sdk/src/types/agents.ts:101-120` - `AgentView` declares the record's `mcpServers`, which the view already carried.
- `UPDATE: packages/sdk/src/index.ts:56` - `GITHUB_MCP_SERVER_NAME` is exported.
- `UPDATE: packages/agent-acp/test/agent-acp-github-mcp.test.ts` - the cases in *Validation*.
- `UPDATE: docs/sdk/TOOLS.md` - the `copilot` row under *GitHub's MCP server*.
- `UPDATE: docs/updates/v0_17.md` - one line.

## Steps

1. Add a row field that names the host servers the row leaves out, and set it on `copilot`.
2. Drop those names from the servers handed on `session/new`, and publish no row for them.
3. Keep a record's own `mcpServers` list able to name it back.

## Validation

- `packages/agent-acp/test/agent-acp-github-mcp.test.ts`: a `copilot` session gets the other host servers and not `github-mcp-server`; a `gemini` session gets it.
- The same file: a `copilot` record whose `mcpServers` names `github-mcp-server` gets it.
- The agent-acp suite passes.

## Resume

Done on 2026-12-04.

- The filter is in the agent's `create`, so `session/new`, the server rows and an expiry all read the same servers.
- A record's own list reaches the backend through `AgentView.mcpServers`, which the agents channel already set on the view.
- The cases sit in `agent-acp-github-mcp.test.ts` with task 02's, through the engine the daemon's loader registers.
- The agent-acp suite passes, 475 cases.
