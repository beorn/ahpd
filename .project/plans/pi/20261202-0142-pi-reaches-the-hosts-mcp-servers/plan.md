---
title: pi reaches the host's MCP servers
domain: pi
status: active
priority: medium
created: 2026-12-02
revalidated: 2026-12-02
refs:
  - git://56177b1ec - the last commit that holds .project/briefs/pi-reaches-the-hosts-mcp-servers.md
  - file:///github/cofold/.project/briefs/the-mcp-client-follows-a-hosts-sign-in.md - the `@cofold/mcp-client` change this plan waits on, a brief in cofold
  - git://073976a5a - beorn's fork: a Streamable HTTP MCP client in the sdk, and agent-pi offers the host's servers through it; the reference for behaviour
  - git://a37e97a74 - beorn's fork throws on a malformed MCP reply, and drops a turn's tokens in a `finally`
  - "[code://packages/agent-pi/src/session.ts#L1730-L1732](../../../../packages/agent-pi/src/session.ts#L1730-L1732) - `startMcpServer` and `stopMcpServer` answer false"
  - "[code://packages/agent-pi/src/session.ts#L1062-L1066](../../../../packages/agent-pi/src/session.ts#L1062-L1066) - the session's customizations, which the server rows join"
  - "[code://packages/agent-pi/src/backend.ts#L325-L345](../../../../packages/agent-pi/src/backend.ts#L325-L345) - pi is built with the host's tools as `customTools`"
  - "[code://packages/sdk/src/types/agent.ts#L421-L436](../../../../packages/sdk/src/types/agent.ts#L421-L436) - `Start.mcpServers`, whose doc says pi ignores them"
  - "[code://packages/sdk/src/types/session.ts#L956-L968](../../../../packages/sdk/src/types/session.ts#L956-L968) - `Session.expired`"
  - "[code://packages/sdk/src/tools/mcpserver.ts#L22](../../../../packages/sdk/src/tools/mcpserver.ts#L22) - `mcpServerCustomization`, which agent-acp and agent-claude share"
  - "[code://packages/agent-acp/src/session.ts#L409-L434](../../../../packages/agent-acp/src/session.ts#L409-L434) - agent-acp's `authenticated` and `expired`, the shape pi copies"
  - "[code://packages/agent-claude/src/session/mcpskills.ts#L7-L8](../../../../packages/agent-claude/src/session/mcpskills.ts#L7-L8) - agent-claude already uses `connectMcp` from `@cofold/mcp-client`"
  - npm://@cofold/mcp-client@0.2.0 - `createMcpClients`, `connectMcp`, `stdio` and `http`, fixed headers only
  - npm://@earendil-works/pi-coding-agent@1.5.2 - `dist/extensions/mcp/index.d.ts` L1-L25, pi's own MCP extension and its codemode exposure
---

## Goal

A pi session offers its model the tools of each MCP server the host hands it, as Claude and ACP sessions do.
Each server shows on the session with its state, and a client signs in to it with a targeted token.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.
The facts were checked at `56177b1ec`.

### Searches performed

- `rg "mcpServers" packages/agent-pi/src` - nothing reads `Start.mcpServers`.
- `npm view @cofold/mcp-client versions` - 0.0.1, 0.1.0 and 0.2.0; none has a header function or a refusal error. 0.3.0 has them.

### Runtime path

```
Start.mcpServers -> @cofold/mcp-client (header function, refusal callback) -> each server's tools as pi tools
  -> a server row with its state -> 401/403 -> authRequired -> authenticated -> the next request carries the token
```

### Gaps

- agent-pi drops `Start.mcpServers` and refuses every MCP control.
- The published client cannot renew a token or report a refusal.

## Answers

| What | Source | Task |
| --- | --- | --- |
| A pi session reaches every server in `Start.mcpServers`, and the model is offered the tools of each | Softov, 2026-12-01, on the brief's change | 01 |
| pi reaches the servers through `@cofold/mcp-client`, the client agent-claude already uses | Softov, 2026-12-01, on the brief's change | 01 |
| The cofold repository extends the client and releases it before agent-pi uses it; the brief `the-mcp-client-follows-a-hosts-sign-in` describes the change | Softov, 2026-12-01: "write a brief in /github/cofold/.project/briefs/ for the @cofold/mcp-client change" | 01 |
| beorn's sdk client is the reference for behaviour, not code to port | Softov, 2026-12-01, on the brief's change | 01, 02 |
| pi offers both `http` and `stdio` servers | Softov, 2026-12-01: "Both http and stdio" | 01 |
| A server's tools go to the model directly, as pi tools | Softov, 2026-12-01: "Directly, as pi tools" | 01 |
| Each server shows as an MCP server customization with its state: starting, ready, needing a sign-in, or failed | Softov, 2026-12-01, on the brief's change | 01 |
| A malformed reply fails the call with a message that names the server | Softov, 2026-12-01, on the brief's change | 01 |
| A 401 or 403 draws the server `authRequired`, and a targeted token reaches it through `authenticated` | Softov, 2026-12-01, on the brief's change | 02 |
| `expired` takes a server's token away and draws it `authRequired`, reason `expired` | Softov, 2026-12-01, on the brief's change | 02 |
| `startMcpServer` and `stopMcpServer` act on these servers | Softov, 2026-12-01, on the brief's change | 03 |
| `Start.mcpServers`'s doc stops saying pi ignores the servers | Softov, 2026-12-01, on the brief's change | 03 |
| A `stdio` server starts from the allowlisted base, when `host/20261202-0142-a-spawned-agent-gets-an-allowlisted-env` is built | (defaulted: pi runs in the daemon's process, so its servers are the daemon's children) | 01 |
| Tools are named `mcp__<server>__<tool>` | (defaulted: the client's `toolNameOf`, as Claude names them) | 01 |
| The server rows use the sdk's `mcpServerCustomization` | (defaulted: agent-acp and agent-claude share it) | 01 |
| A token is read through the header function on each request, so a renewal applies with no reconnect | (defaulted: the reason for the client change) | 02 |

## Proposed architecture

- **Data flow** - `Start.mcpServers` -> the client's connections -> pi tools in `customTools` -> a call -> the server.
- **Event flow** - a refusal -> `authRequired` on the row; a token -> `ready`.
- **State flow** - each server's targeted token is held by the session, as agent-acp holds `serverTokens`.
- **Layer responsibilities** - agent-pi: connections, tools, rows and sign-in · sdk: the doc of `Start.mcpServers`.
- **Source-of-truth files** - `packages/agent-pi/src/mcp.ts`, new in task 01.

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - pi-offers-each-servers-tools](task-01-pi-offers-each-servers-tools.md) | done | - |
| [02 - a-pi-server-asks-for-a-sign-in](task-02-a-pi-server-asks-for-a-sign-in.md) | done | 01 |
| [03 - pi-starts-and-stops-a-server](task-03-pi-starts-and-stops-a-server.md) | done | 01 |

## Risks and tradeoffs

- The plan waits on a cofold release - task 01 checks for it first and stops when it is missing.
- pi's own MCP extension still connects the person's `mcp.json` servers - a server in both shows twice; that is pi's configuration, left as it is.
- Many servers fill pi's prompt with tools - a record's `mcpServers` narrows them.
- `pi/20261202-0142-a-pi-record-turns-off-pis-own-tools` and `host/20261202-0142-a-spawned-agent-gets-an-allowlisted-env` change the same `backend.ts`.

## Resume state

- **Done so far:** tasks 01, 02 and 03, built against `@cofold/mcp-client@0.3.0`.
- **Next action:** review, then close the plan with `implemented.md`.
- **Open questions:** none.
- **Watch out for:** a rebuild of pi's tools (`setTools`) must keep the servers' tools; read `agent-pi-tools.test.ts` first.

## Final verification checklist

- [ ] A pi session calls a tool of a fake `http` server and of a fake `stdio` server.
- [ ] A 401 reads `authRequired`, and a targeted token makes the next call carry it.
- [ ] A stopped server's tools leave the model's list, and a started one's come back.
- [ ] The agent-pi suite passes.
