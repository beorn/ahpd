---
title: An MCP server entry follows the config's rules - implemented
date: 2026-12-02
refs:
  - git://469e617eb4c10fd4221e3f3031662b899293725e
  - "[code://packages/sdk/src/agents/channel.ts](../../../../packages/sdk/src/agents/channel.ts)"
  - "[code://packages/sdk/src/host/rootservers.ts](../../../../packages/sdk/src/host/rootservers.ts)"
  - "[code://packages/sdk/test/record-mcp-servers.test.ts](../../../../packages/sdk/test/record-mcp-servers.test.ts)"
---

A bad server list on an agent record offers no server.
A `stdio` server's `env` may name a vault secret, as an `http` server's `headers` may.

## What was built

- [`code://packages/sdk/src/agents/channel.ts`](../../../../packages/sdk/src/agents/channel.ts) - a record's stored `mcpServers` that is not a list of names offers no server. The channel logs it once per record.
- [`code://packages/sdk/src/host/rootservers.ts`](../../../../packages/sdk/src/host/rootservers.ts) - `readSecretMap` reads `headers` and `env` alike, and each may hold `{ "$secret": ... }`.
- The server's own `env` reaches the process the agent starts. It is read for the session's owner and team, as headers are.
- A refusal of a bad entry names `header` or `env` and the key, never a value. The start skips such an entry with one named line.
- [`code://packages/server/src/commands/options.ts`](../../../../packages/server/src/commands/options.ts) - the config schema marks both maps' values `writeOnly`.
- [`code://docs/sdk/TOOLS.md`](../../../../docs/sdk/TOOLS.md) says `env` takes a vault reference, and `docs/updates/v0_17.md` has a note.

## Verified

- `record-mcp-servers.test.ts` and `config-maps.test.ts`.
- Typecheck, boundary, and the sdk, server, agent-claude, agent-acp, agent-pi and agent-cofold suites pass.

## Departures from the plan

- None.

## Left for later

- Nothing.
