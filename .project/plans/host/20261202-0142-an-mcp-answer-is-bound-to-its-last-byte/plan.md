---
title: An MCP answer is bound to its last byte
domain: host
status: active
priority: medium
created: 2026-12-02
revalidated: 2026-12-02
refs:
  - git://56177b1ec - the last commit that holds .project/briefs/the-rest-of-an-mcp-tokens-lifetime.md, whose pass-through part this plan covers
  - git://c52d49dc1 - beorn's fork bounds the pass-through's answer to its last byte, per server, and names the upstream
  - "[code://packages/sdk/src/tools/server.ts#L129-L148](../../../../packages/sdk/src/tools/server.ts#L129-L148) - `ProxyUpstream`: a URL, headers and the token hooks, and no name"
  - "[code://packages/sdk/src/tools/server.ts#L269-L383](../../../../packages/sdk/src/tools/server.ts#L269-L383) - `forward`: the bound stops at the answer's headers, and a failure says \"The upstream MCP server\""
  - "[code://packages/sdk/src/tools/server.ts#L668-L678](../../../../packages/sdk/src/tools/server.ts#L668-L678) - a pass-through's bound is `clientToolTimeoutMs`, ten minutes when unset"
  - "[code://packages/agent-acp/src/session/opening.ts#L278-L299](../../../../packages/agent-acp/src/session/opening.ts#L278-L299) - `proxyOf` knows the server's name and does not pass it"
  - "[code://packages/sdk/src/types/agent.ts#L65-L72](../../../../packages/sdk/src/types/agent.ts#L65-L72) - `ConfiguredHttpMcpServer`, where the per-server limit goes"
  - "[code://packages/server/src/commands/options.ts#L373-L394](../../../../packages/server/src/commands/options.ts#L373-L394) - `mcpServerSchema`"
  - "[code://packages/server/src/commands/options.ts#L849](../../../../packages/server/src/commands/options.ts#L849) - the `clientToolTimeoutMs` field, the shape the cap copies"
  - "https://modelcontextprotocol.io/specification/2025-06-18/basic/lifecycle#timeouts - MCP: a sender times out every request, and keeps a maximum even when progress resets the clock"
---

## Goal

A call through the host's MCP pass-through ends when the server stops answering, even after the answer's headers came.
The error the agent gets names the server.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.
The facts were checked at `56177b1ec`, after the built plan `acp/20261130-2040-the-mcp-proxy-lets-go-of-every-call`.

### Searches performed

- `rg "timeoutMs" packages/sdk/src/tools/server.ts` - the timer stops when the headers come (`unbound()`).
- `rg "The upstream MCP server" packages/sdk/src` - every failure says it, with no name.

### Runtime path

```
agent -> /ahp-mcp/<uuid> -> forward() -> fetch(upstream) -> headers -> body piped through a TransformStream -> agent
```

### Gaps

- A body that stalls after its headers holds the call until the agent's own MCP client gives up.
- An abort after the headers errors the body; it cannot become a JSON-RPC error unless the proxy holds the answer.
- A pass-through has no name.

## Answers

| What | Source | Task |
| --- | --- | --- |
| A request that carries a body is bound until the answer's last byte | Softov, 2026-12-01, on the brief's change | 01 |
| A `GET` stream keeps no bound past its headers | Softov, 2026-12-01, on the brief's change | 01 |
| The bound is `clientToolTimeoutMs`, and an `mcpServers` entry may name its own | Softov, 2026-12-01: "Host value, server may override" | 01 |
| The bound restarts at each event of an event-stream answer | Softov, 2026-12-01: "Restart at each event" | 01 |
| An event-stream answer has a maximum total time, as a setting; 0 is no maximum and is the default | Softov, 2026-12-01: "a maximum, as a setting. default 0 no maximum" | 01 |
| The maximum caps only the event-stream answer to a request that carries a body; a `GET` stream keeps no bound | Softov, 2026-12-02: "Cap POST answers only" | 01 |
| The maximum is a daemon key, and an `mcpServers` entry may name its own, as the bound | (defaulted: the second setting copies the shape of the first) | 01 |
| The per-server fields are `timeoutMs` and `streamMaxMs`, and the daemon key is `mcpStreamMaxMs` | (defaulted: names beside `clientToolTimeoutMs`) | 01 |
| A JSON answer is read whole within the bound, then sent | (defaulted: one JSON message is useless in part, and the error must be a JSON-RPC answer) | 01 |
| An event stream that runs out gets a last event with a JSON-RPC error for the request's id, then closes | (defaulted: its headers are already sent) | 01 |
| `ProxyUpstream` takes the server's name, and agent-acp passes it | Softov, 2026-12-01, on the brief's change | 02 |
| A call that runs out of time gets a JSON-RPC error that names the server, or its URL host when it has no name | Softov, 2026-12-01, on the brief's change | 02 |

## Proposed architecture

- **Data flow** - the server entry's limits -> `ProxyUpstream` -> `forward` keeps a timer per answer.
- **Event flow** - each event of a stream restarts the timer; the cap timer runs from the first byte.
- **State flow** - none kept past the call.
- **Layer responsibilities** - sdk: the bound and the error · agent-acp: the name and the limits · server: the schema and the daemon key.
- **Source-of-truth files** - [`code://packages/sdk/src/tools/server.ts`](../../../../packages/sdk/src/tools/server.ts)

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - a-proxied-answer-ends-by-its-bound](task-01-a-proxied-answer-ends-by-its-bound.md) | done | - |
| [02 - a-proxy-failure-names-its-server](task-02-a-proxy-failure-names-its-server.md) | done | - |

## Risks and tradeoffs

- A JSON answer is held whole before it is sent - it is one message, so the agent could not use part of it anyway.
- `host/20261202-0142-an-mcp-server-has-a-log-of-its-own` gives a carried server a log of its traffic, through the same `forward` - whichever plan lands second keeps both.
- `host/20261202-0142-an-mcp-server-entry-follows-config-rules` changes the same `mcpServerSchema` - different properties.

## Resume state

- **Done so far:** tasks 01 and 02 are done on 2026-12-02. A proxied answer with a body is bound to its last byte, a JSON answer is held whole, an event stream restarts the bound per event and has a cap, and a `GET` is unbound past its headers. `ProxyUpstream` carries the server's name, and every pass-through failure names the server or its URL host.
- **Next action:** Softov's review. The reviewer ran the sdk, agent-acp, server and computer suites on 2026-12-02, and all pass.
- **Open questions:** none.
- **Watch out for:** `done()` must still run once, whichever way the answer ends; the cases from `acp/20261130-2040-the-mcp-proxy-lets-go-of-every-call` keep passing.

## Final verification checklist

- [ ] A JSON body that stalls after its headers ends with a JSON-RPC error that names the server.
- [ ] An event stream with an event every second runs past the bound; with `streamMaxMs` set it ends at the cap.
- [ ] A `GET` stream runs on past the bound.
- [ ] `pnpm -s typecheck` passes, and the sdk, server and agent-acp suites pass.
