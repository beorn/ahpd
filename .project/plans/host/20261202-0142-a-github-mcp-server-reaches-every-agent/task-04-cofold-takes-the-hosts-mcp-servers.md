---
title: cofold takes the host's MCP servers
status: done
depends: []
layer: "agent-cofold"
refs:
  - npm://@cofold/mcp-client@0.3.0 - the client release with the header function and `McpRefusal`, which agent-pi already uses
  - "[code://packages/agent-cofold/src/turnagent.ts#L392-L400](../../../../packages/agent-cofold/src/turnagent.ts#L392-L400) - the capabilities a turn runs with"
  - "[code://packages/agent-cofold/src/session.ts#L508-L513](../../../../packages/agent-cofold/src/session.ts#L508-L513) - the MCP controls that refuse today"
  - "[code://packages/sdk/src/types/agent.ts#L500-L516](../../../../packages/sdk/src/types/agent.ts#L500-L516) - `Start.mcpServers`"
  - "[code://packages/agent-pi/src/mcp.ts](../../../../packages/agent-pi/src/mcp.ts) - agent-pi's servers, the shape this task copies"
---

## Objective

A cofold session offers its model the tools of each server in `Start.mcpServers`, through `@cofold/mcp-client`.
Each server shows as a customization with its state, takes a sign-in, and starts and stops on request.

## Files

- `UPDATE: packages/agent-cofold/package.json` - `@cofold/mcp-client` at `^0.3.0`, as agent-pi names it.
- `UPDATE: pnpm-lock.yaml` - the new dependency, linked offline.
- `CREATE: packages/agent-cofold/src/mcp.ts` - the session's servers: one `createMcpClients` set, the rows, the tokens, start and stop.
- `UPDATE: packages/agent-cofold/src/context.ts:89` - the session's `mcp`.
- `UPDATE: packages/agent-cofold/src/turnagent.ts:392-400` - the servers' capability beside cofold's own.
- `UPDATE: packages/agent-cofold/src/session.ts:508-513` - the server rows, `authenticated`, `expired`, `startMcpServer` and `stopMcpServer`.
- `UPDATE: packages/sdk/src/types/agent.ts:500-516` - the doc stops saying cofold ignores the servers.
- `CREATE: packages/agent-cofold/test/agent-cofold-mcp.test.ts` - the cases in *Validation*.
- `UPDATE: packages/agent-cofold/test/agent-cofold-compact.test.ts` - its hand-built context holds no server.
- `UPDATE: packages/agent-cofold/test/agent-cofold-turn.test.ts` - its hosts turn GitHub's server off, so cofold dials no GitHub.
- `UPDATE: packages/agent-cofold/test/agent-cofold-models.test.ts` - the same.
- `UPDATE: packages/agent-cofold/test/agent-cofold-attachments.test.ts` - the same.
- `UPDATE: packages/agent-cofold/test/agent-cofold-approval.test.ts` - the same.
- `UPDATE: packages/agent-cofold/test/agent-cofold-client-tool.test.ts` - the same.
- `UPDATE: packages/agent-cofold/test/agent-cofold-usage.test.ts` - the same.
- `UPDATE: packages/agent-cofold/test/agent-cofold-plugin.test.ts` - the same.
- `UPDATE: packages/agent-cofold/test/agent-cofold-config.test.ts` - the same.
- `UPDATE: packages/agent-cofold/test/agent-cofold-fork.test.ts` - the same.
- `UPDATE: packages/agent-cofold/README.md` - the host's MCP servers under *The tools a session runs*.
- `UPDATE: docs/sdk/TOOLS.md` - pi and cofold connect the servers.
- `UPDATE: docs/updates/v0_17.md` - one line.

## Steps

1. Check that `@cofold/mcp-client@0.3.0` exports the header function and `McpRefusal`.
2. Stop and ask Softov when it does not.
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
- The same file: `expired` removes the token.
- The same file: a stop removes the server's tools from the next turn, and a start brings them back.
- The agent-cofold suite passes.

## Resume

Done on 2026-12-04.

- `@cofold/mcp-client@0.3.0` exports `McpRefusal`, and an `http` server takes `headersFor`; agent-pi builds on the same release.
- `mcp.ts` builds on `createMcpClients`, which holds each server's connection, its refusal and its state.
- The rows, the sign-in, and start and stop follow agent-pi's session shape.
- The servers connect when the session opens, so a row says `authRequired` before the first turn.
- The tools are the client's capability, deferred, so the model loads one by name or query; a call by name runs and loads it.
- A stop leaves the server's tools out of the next turn's capability.
- The client cannot close one connection, so a stopped server's connection stays open until a start or the session's close.
- Departure from agent-pi: cofold has no logger option, so a server's warnings are not logged, and its row names no log channel. A failure shows on the row.
- Found: nine agent-cofold test files reached GitHub through the host's new default; their hosts now turn the server off.
- `agent-cofold-mcp.test.ts` has 4 cases; the agent-cofold suite passes, 342 cases, with no request to GitHub.
