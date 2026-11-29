---
title: A record narrows the root servers
status: done
depends: []
layer: "sdk, server"
refs:
  - "[code://packages/sdk/src/host/spawn.ts#L1263](../../../../packages/sdk/src/host/spawn.ts#L1263) - where the servers are taken"
---

## Objective

A record with `mcpServers` gives its sessions only the root servers it names, on create, load and resume.

## Files

- `UPDATE: packages/sdk/src/host/spawn.ts:1263` - the root servers are narrowed by the record's list.
- `UPDATE: packages/sdk/src/types/agents.ts` - the record field and its check.
- `CREATE: packages/sdk/test/record-mcp-servers.test.ts` - a list, an empty list, no list, and an unknown name.

## Steps

1. Add `mcpServers` to the agent record, a list of strings.
2. Narrow the root servers by it in `mcpFor` for the record's sessions.
3. Fail the session by name when the list names a server the root config has not.
4. Write the tests for create, load and resume.

## Validation

- `record-mcp-servers.test.ts`: each case gives the servers it names.
- The sdk suite passes.

## Resume

- Built: `AgentRecord.mcpServers` in `packages/sdk/src/types/agents.ts`, checked by `x-ahpd/agents/put` in `packages/sdk/src/agents/channel.ts` and read live through `mcpServersOf`.
- Built: the host option `agentMcpServers`, wired by the daemon in `packages/server/src/commands/run.ts`.
- Built: `rootServersFor` in `packages/sdk/src/host/rootservers.ts` narrows the root servers in `spawn`, and `mcpFor` merges the client plugin servers over the narrowed map.
- Verified: `packages/sdk/test/record-mcp-servers.test.ts` covers a list, an empty list, no list and an unknown name, on create and on a resume after a restart.
