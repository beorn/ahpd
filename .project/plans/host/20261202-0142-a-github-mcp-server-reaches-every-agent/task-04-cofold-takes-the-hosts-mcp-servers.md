---
title: cofold takes the host's MCP servers
status: todo
depends: []
layer: "agent-cofold"
refs:
  - file:///github/cofold/.project/briefs/the-mcp-client-follows-a-hosts-sign-in.md - the client change this task waits on
  - "[code://packages/agent-cofold/src/turnagent.ts#L392-L399](../../../../packages/agent-cofold/src/turnagent.ts#L392-L399) - the capabilities a turn runs with"
  - "[code://packages/agent-cofold/src/session.ts#L508-L513](../../../../packages/agent-cofold/src/session.ts#L508-L513) - the MCP controls that refuse today"
  - "[code://packages/sdk/src/types/agent.ts#L421-L436](../../../../packages/sdk/src/types/agent.ts#L421-L436) - `Start.mcpServers`"
---

## Objective

A cofold session offers its model the tools of each server in `Start.mcpServers`, through `@cofold/mcp-client`.
Each server shows as a customization with its state, takes a sign-in, and starts and stops on request.

## Files

- `UPDATE: packages/agent-cofold/package.json` - `@cofold/mcp-client` at the release with the sign-in change.
- `UPDATE: packages/agent-cofold/src/turnagent.ts:392-399` - the servers' capability beside cofold's own.
- `UPDATE: packages/agent-cofold/src/session.ts:508-513` - the server rows, `authenticated`, `expired`, `startMcpServer` and `stopMcpServer`.
- `UPDATE: packages/sdk/src/types/agent.ts:421-436` - the doc stops saying cofold ignores the servers.
- `CREATE: packages/agent-cofold/test/agent-cofold-mcp.test.ts` - the cases in *Validation*.

## Steps

1. Run `npm view @cofold/mcp-client versions` and find the release with the header function and the refusal error.
2. Stop and ask Softov when npm has no such release.
3. Build the session's servers with `createMcpClients`, and give `stdio` servers the allowlisted base.
4. Read the server's targeted token in the header function.
5. Add its capability to the turn's capabilities.
6. Draw each server as an MCP server customization with its state, with the sdk's `mcpServerCustomization`.
7. On a refusal, draw `authRequired` with the challenge's resource.
8. On `authenticated`, keep the token; on `expired`, drop it and draw reason `expired`.
9. Start and stop one server on request.
10. Copy the shape `pi/20261202-0142-pi-reaches-the-hosts-mcp-servers` gives agent-pi.

## Validation

- `packages/agent-cofold/test/agent-cofold-mcp.test.ts`: the model gets and calls a fake `http` server's tool.
- The same file: a 401 reads `authRequired`, and a targeted token makes the next call carry it.
- The same file: `expired` takes the token away.
- The agent-cofold suite passes.

## Resume

