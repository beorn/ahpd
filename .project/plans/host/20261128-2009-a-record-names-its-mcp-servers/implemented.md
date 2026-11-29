---
title: A record names its MCP servers - implemented
date: 2026-11-28
refs:
  - git://0f9ce0e39 - the code, the tests and the docs
  - "[code://packages/sdk/src/host/rootservers.ts](../../../../packages/sdk/src/host/rootservers.ts) - `rootServersFor`, the root servers as one session takes them"
---

An agent record may list `mcpServers`, and its sessions get only those root servers.
A record without the list gets every root server, and an empty list gets none.
A root MCP server header may be `{ "$secret": "<scope>:<name>" }`, read from the vault when a session opens.

## What was built

- [`code://packages/sdk/src/types/agents.ts`](../../../../packages/sdk/src/types/agents.ts) - `AgentRecord.mcpServers`.
- [`code://packages/sdk/src/agents/channel.ts`](../../../../packages/sdk/src/agents/channel.ts) - the put check, the live view and `mcpServersOf`.
- [`code://packages/sdk/src/types/host.ts`](../../../../packages/sdk/src/types/host.ts) - the host option `agentMcpServers`, and `mcpServers` typed as `ConfiguredMcpServer`.
- [`code://packages/sdk/src/host/rootservers.ts`](../../../../packages/sdk/src/host/rootservers.ts) - the narrowing and the header read.
- [`code://packages/sdk/src/host/spawn.ts`](../../../../packages/sdk/src/host/spawn.ts) - `rootServersFor` runs before the session keeps anything, on create, load and resume.
- [`code://packages/sdk/src/host/tooling.ts`](../../../../packages/sdk/src/host/tooling.ts) - `mcpFor` takes the narrowed root map and merges the client plugin servers over it.
- [`code://packages/sdk/src/access/vault.ts`](../../../../packages/sdk/src/access/vault.ts) - `mayRead`, the scope rule of `readSecret`, now exported.
- [`code://packages/server/src/commands/options.ts`](../../../../packages/server/src/commands/options.ts) - the header schema and the header check.
- [`code://packages/server/src/commands/run.ts`](../../../../packages/server/src/commands/run.ts) - the daemon wires `agentMcpServers` to the agents channel.

## Verified

- `packages/sdk/test/record-mcp-servers.test.ts`: 12 cases pass.
- `packages/server/test/config-maps.test.ts`: the new header case passes.
- The sdk suite passes: 5451 passed, 6 skipped.
- The server suite passes: 2010 passed, 2 skipped.
- `check-windows` was not run, because it runs in CI only.

## Departures from the plan

- The record field is in `packages/sdk/src/types/agents.ts`, and the put check is in `packages/sdk/src/agents/channel.ts`, not in a `types/agents.ts` check.
- The narrowing is in `rootServersFor`, which `spawn` calls, because the vault read is async and `mcpFor` is not.
- The plan asks to read a secret for the session's owner. The `env` reader `resolved` does no scope check, so `mayRead` checks the scope first.
- A root header that is neither text nor a valid reference now leaves its server out with a warning.
- A record value that was written by hand and is not a list gives no servers.
- `docs/plugins/PLUGINS.md` and `docs/sdk/HOST.md` were also changed, because they said that every session gets every root server.
- The release note in `docs/updates/v0_16.md` was skipped, because the lead adds it at merge.

## Left for later

- No test sends a client plugin's servers through a narrowed session, because the `mcpFor` merge is unchanged and the existing tests cover it.
