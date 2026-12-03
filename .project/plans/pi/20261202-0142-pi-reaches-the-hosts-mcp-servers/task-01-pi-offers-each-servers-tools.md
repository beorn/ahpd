---
title: pi offers each server's tools
status: done
depends: []
layer: "agent-pi"
refs:
  - file:///github/cofold/.project/briefs/the-mcp-client-follows-a-hosts-sign-in.md - the client change
  - "[code://packages/agent-pi/src/backend.ts#L325-L345](../../../../packages/agent-pi/src/backend.ts#L325-L345) - `customTools`"
  - "[code://packages/agent-pi/src/session.ts#L1062-L1066](../../../../packages/agent-pi/src/session.ts#L1062-L1066) - the customizations"
  - "[code://packages/sdk/src/tools/mcpserver.ts#L22](../../../../packages/sdk/src/tools/mcpserver.ts#L22) - `mcpServerCustomization`"
---

## Objective

A pi session connects each server in `Start.mcpServers`, `http` and `stdio`, through `@cofold/mcp-client`, and hands each tool to pi as its own tool.
Each server shows as an MCP server customization with its state, and a malformed reply fails the call naming the server.

## Files

- `UPDATE: packages/agent-pi/package.json` - `@cofold/mcp-client` at the release with the sign-in change.
- `CREATE: packages/agent-pi/src/mcp.ts` - the session's servers: connect, list, call, state and close.
- `UPDATE: packages/agent-pi/src/backend.ts:325-345` - the servers' tools join `customTools`.
- `UPDATE: packages/agent-pi/src/session.ts:1062-1066` - the server rows join the customizations, and change when a state changes.
- `CREATE: packages/agent-pi/test/agent-pi-mcp.test.ts` - the cases in *Validation*.

## Steps

1. Run `npm view @cofold/mcp-client versions` and find the release with the header function, the refusal error and the `stdio` base environment.
2. Stop and ask Softov when npm has no such release.
3. Connect each server of `Start.mcpServers` when pi opens, with the session's base environment for `stdio` servers.
4. Turn each listed tool into a pi tool named `mcp__<server>__<tool>`, run through the same asking as the host's tools.
5. Draw each server with `mcpServerCustomization` and its state: starting, ready, needing a sign-in, or failed.
6. Fail a call on a malformed reply, with a message that names the server.
7. Close every connection when the session closes.

## Validation

- `packages/agent-pi/test/agent-pi-mcp.test.ts`: the model gets and calls a fake `http` server's tool and a fake `stdio` server's tool.
- The same file: each row reads `ready`.
- The same file: a server that fails reads failed with its reason.
- The same file: a malformed reply fails the call with the server's name.
- The agent-pi suite passes.

## Resume

`@cofold/mcp-client@^0.3.0` is in agent-pi only. `packages/agent-pi/src/mcp.ts` connects each server with `connectMcp`, names its tools with `toolNameOf` and hands them to pi as host tools with `effects` from the server's hints, so `askBefore` asks as it does for any host tool. `session.ts` opens the servers in `build`, joins the rows to the customizations and rebuilds pi when the tool list changes. `stdio` servers start from `Start.childEnv`, else `childEnvironment(process.env)`. A malformed reply fails with the client's own message, which names the server.
