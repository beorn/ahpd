---
title: A stdio server's env reads a vault secret
status: todo
depends: []
layer: "sdk, server"
refs:
  - "[code://packages/sdk/src/host/rootservers.ts#L39-L92](../../../../packages/sdk/src/host/rootservers.ts#L39-L92) - `readHeaders` and `rootServersFor`"
  - "[code://packages/sdk/src/types/agent.ts#L25-L72](../../../../packages/sdk/src/types/agent.ts#L25-L72) - the server types"
  - "[code://packages/server/src/commands/options.ts#L373-L412](../../../../packages/server/src/commands/options.ts#L373-L412) - `mcpServerSchema` and `headersProblem`"
---

## Objective

A host `stdio` server's `env` value may be `{ "$secret": "<name>" }`, checked at start as a header's is.
The host reads it from the vault for the session's owner and team when the session opens.

## Files

- `UPDATE: packages/sdk/src/types/agent.ts:25-72` - a configured `stdio` server whose `env` values may be a `SecretRef`, in `ConfiguredMcpServer`.
- `UPDATE: packages/sdk/src/host/rootservers.ts:39-92` - one reader for a header map and an `env` map, and `rootServersFor` reads a `stdio` server's `env` through it.
- `UPDATE: packages/server/src/commands/options.ts:373-412` - the `env` value schema takes text or a reference, and the start check names a bad `env` entry.
- `UPDATE: packages/sdk/test/record-mcp-servers.test.ts` - the read cases.
- `UPDATE: packages/server/test/config-maps.test.ts` - the schema case.

## Steps

1. Widen the `env` value of a configured `stdio` server to `string | SecretRef`, keeping `McpServer` as text only.
2. Generalize `readHeaders` to a map reader whose refusal says `header` or `env` and the name, never a value.
3. Read a `stdio` server's `env` through it in `rootServersFor`.
4. Give `env` the header's value schema, `writeOnly`.
5. Check each `env` entry at start as `headersProblem` checks a header.

## Validation

- `packages/sdk/test/record-mcp-servers.test.ts`: the host reads a `stdio` server's `env` secret for the owner.
- The same file: another person's secret fails the session, naming the server and the variable.
- `packages/server/test/config-maps.test.ts`: `env: { "T": { "$secret": "host:t" } }` passes the schema.
- The same file: the start skips `env: { "T": 3 }` and says why in one line.
- The sdk and server suites pass.

## Resume

