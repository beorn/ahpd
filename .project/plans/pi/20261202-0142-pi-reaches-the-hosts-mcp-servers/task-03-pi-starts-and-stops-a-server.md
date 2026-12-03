---
title: pi starts and stops a server
status: done
depends: [task-01-pi-offers-each-servers-tools.md]
layer: "agent-pi, sdk"
refs:
  - "[code://packages/agent-pi/src/session.ts#L1730-L1732](../../../../packages/agent-pi/src/session.ts#L1730-L1732) - the controls that refuse today"
  - "[code://packages/sdk/src/types/agent.ts#L421-L436](../../../../packages/sdk/src/types/agent.ts#L421-L436) - `Start.mcpServers`'s doc"
---

## Objective

`startMcpServer` and `stopMcpServer` start and stop one of the session's servers, and its tools join or leave the model's list.
`Start.mcpServers`'s doc no longer says pi ignores the servers.

## Files

- `UPDATE: packages/agent-pi/src/session.ts:1730-1732` - the two controls act on the session's servers.
- `UPDATE: packages/sdk/src/types/agent.ts:421-436` - the doc names pi among the backends that take the servers.
- `UPDATE: packages/agent-pi/README.md` - the host's MCP servers reach pi.
- `UPDATE: packages/agent-pi/test/agent-pi-mcp.test.ts` - the cases in *Validation*.

## Steps

1. Close one server's connection in `stopMcpServer`, draw it stopped, and rebuild pi's tools without its tools.
2. Connect it again in `startMcpServer`, and rebuild pi's tools with them.
3. Answer false for a name the session does not hold.
4. Rewrite the doc and the README line.

## Validation

- `packages/agent-pi/test/agent-pi-mcp.test.ts`: a stopped server's tools leave the list, and its row reads stopped.
- The same file: a started server comes back, and an unknown name answers false.
- `pnpm -s typecheck` passes, and the agent-pi suite passes.

## Resume

`startMcpServer` and `stopMcpServer` call `mcp.start` and `mcp.stop`. The doc of `Start.mcpServers`, the agent-pi README and `docs/updates/v0_17.md` say pi takes the servers.
