---
title: pi reaches the host's MCP servers - implemented
date: 2026-12-03
refs:
  - git://2d98af59bd2b34963b16eb65fc2e02fda11dca99
  - "[code://packages/agent-pi/src/mcp.ts](../../../../packages/agent-pi/src/mcp.ts)"
  - "[code://packages/agent-pi/src/session.ts](../../../../packages/agent-pi/src/session.ts)"
  - "[code://packages/agent-pi/test/agent-pi-mcp.test.ts](../../../../packages/agent-pi/test/agent-pi-mcp.test.ts)"
---

A pi session connects each MCP server the host gives it, and offers the servers' tools.
The build uses `@cofold/mcp-client` 0.3.0, approved on 2026-12-02.

## What was built

- [`code://packages/agent-pi/src/mcp.ts`](../../../../packages/agent-pi/src/mcp.ts) - connects each server in `Start.mcpServers`, `http` and `stdio`. Their tools join pi's list as host tools, with `effects` from each tool's hints, so the permission mode decides on them.
- A change of the server list rebuilds pi, and `setTools` keeps the servers' tools.
- Each server is an MCP server customization with a state: `starting`, `ready`, `error`, `authRequired` or `stopped`.
- A 401 or 403 draws `authRequired` with the server's protected resource. A client's targeted token goes on the next request with no second `initialize`, and `expired` takes it away.
- `startMcpServer` and `stopMcpServer` act on these servers. A name pi does not hold answers false.
- A `stdio` server starts from `Start.childEnv`, or `childEnvironment(process.env)`, never the daemon's whole environment.
- A server's row names its log channel when the host keeps server logs. The log holds state changes, the client's warnings and a call that answered an error.
- `docs/updates/v0_17.md` and the agent-pi README say pi takes the servers.

## Verified

- `agent-pi-mcp.test.ts` has 10 cases, with a real HTTP fake and a real `stdio` fake, waiting by the clock.
- `packages/agent-pi` 21 files, 301 pass, and `packages/sdk` 5911 pass before the review fix. The mcp file passes after it.
- `tsc` and boundary are clean.

## Departures from the plan

- A review fix bounds a start at 10 s and a call at the `http` entry's `timeoutMs` (zero is none), or 60 s. The client sets no bound unless asked, and pi's first turn waits for every server.

## Left for later

- `streamMaxMs` is not mapped, since the client has no total bound for a stream - see [deferred.md](deferred.md).
