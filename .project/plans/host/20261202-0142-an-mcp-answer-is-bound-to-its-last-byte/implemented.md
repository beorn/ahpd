---
title: An MCP answer is bound to its last byte - implemented
date: 2026-12-02
refs:
  - git://8e3b51a8cef3197e9e563f2bab27ebf43a40979d
  - "[code://packages/sdk/src/tools/server.ts](../../../../packages/sdk/src/tools/server.ts) - the pass-through's bound and its errors"
  - "[code://packages/agent-acp/src/session/opening.ts](../../../../packages/agent-acp/src/session/opening.ts) - passes the server's name and limits"
---

A call through the host's MCP pass-through now ends when the server stops answering, even after the answer's headers came.
Every failure names the server, by its name or its URL host.

## What was built

- [`code://packages/sdk/src/tools/server.ts`](../../../../packages/sdk/src/tools/server.ts) - a request with a body keeps its bound to the last byte.
The same file reads a JSON answer whole within the bound, and restarts the bound at each event of a stream.
- The same file caps the total time of an event-stream answer from its first byte. A run-out is a JSON-RPC error for the request's id, and a stream gets it as a last event.
- The same file leaves a `GET` stream unbound past its headers. A 401 hold pauses the bound, and the retry arms it again.
- [`code://packages/sdk/src/types/agent.ts`](../../../../packages/sdk/src/types/agent.ts) - `ProxyUpstream` and the server entry carry the name and the per-server `timeoutMs` and `streamMaxMs`.
- [`code://packages/server/src/commands/options.ts`](../../../../packages/server/src/commands/options.ts) - the schema for the two per-server fields and the daemon key `mcpStreamMaxMs`.
- [`code://packages/agent-acp/src/session/opening.ts`](../../../../packages/agent-acp/src/session/opening.ts) - hands a proxied server its name and limits.

## Verified

- [`code://packages/sdk/test/tools-proxy.test.ts`](../../../../packages/sdk/test/tools-proxy.test.ts) - six new cases.
They cover a stalled JSON body, a busy stream, a quiet stream, the cap, a `GET` stream and a named upstream.
- The sdk, agent-acp, server and computer suites pass.

## Departures from the plan

- none.
