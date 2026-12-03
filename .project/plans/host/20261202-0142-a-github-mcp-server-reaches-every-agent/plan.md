---
title: A GitHub MCP server reaches every agent
domain: host
status: draft
priority: medium
created: 2026-12-02
revalidated: 2026-12-02
requires:
  - plans/pi/20261202-0142-pi-reaches-the-hosts-mcp-servers/plan.md
refs:
  - git://56177b1ec - the last commit that holds .project/briefs/a-github-mcp-server-reaches-every-agent.md
  - file:///github/cofold/.project/briefs/the-mcp-client-follows-a-hosts-sign-in.md - the `@cofold/mcp-client` change that task 04 waits on, a brief in cofold
  - "[code://packages/sdk/src/vscoderootconfig.ts#L188-L194](../../../../packages/sdk/src/vscoderootconfig.ts#L188-L194) - `githubMcpServerEnabled`, declared, default `true`, read by nothing"
  - "[code://packages/sdk/src/host/rootservers.ts#L76-L92](../../../../packages/sdk/src/host/rootservers.ts#L76-L92) - `rootServersFor`, the host's servers as one session takes them"
  - "[code://packages/sdk/src/host/spawn.ts#L1242-L1253](../../../../packages/sdk/src/host/spawn.ts#L1242-L1253) - a session's root servers, read for its owner and team"
  - "[code://packages/sdk/src/types/agent.ts#L421-L436](../../../../packages/sdk/src/types/agent.ts#L421-L436) - `Start.mcpServers`: Claude and ACP take them, pi and cofold ignore them"
  - "[code://packages/server/src/rootconfig.ts#L46](../../../../packages/server/src/rootconfig.ts#L46) - `mcpServers` is a key the daemon applies while it runs"
  - "[code://packages/agent-acp/src/presets.ts#L157-L167](../../../../packages/agent-acp/src/presets.ts#L157-L167) - the `copilot` row"
  - "[code://packages/agent-cofold/src/turnagent.ts#L392-L399](../../../../packages/agent-cofold/src/turnagent.ts#L392-L399) - the capabilities a cofold turn runs with"
  - "[code://packages/agent-cofold/src/session.ts#L508-L513](../../../../packages/agent-cofold/src/session.ts#L508-L513) - agent-cofold has no MCP servers"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/claude/claudeAgentSession.ts#L888-L983 - VS Code's gate, its token and the check for a configured GitHub server
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/shared/githubMcpServer.ts#L11-L99 - the server's name, its tools, its headers and its URL
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/codex/codexAgent.ts#L2905-L2921 - Codex gets the same server
  - https://api.githubcopilot.com/.well-known/oauth-protected-resource/mcp/ - the server's protected resource metadata; an unsigned `initialize` answers 401 naming it (checked 2026-12-01)
---

## Goal

ahpd offers GitHub's remote MCP server to every agent while `githubMcpServerEnabled` is on: Claude, ACP agents, pi and cofold.
A person signs in to it from their client, and no machine keeps the token.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.
The facts were checked at `56177b1ec`.

### Searches performed

- `rg "githubMcpServerEnabled" packages/*/src` - declared only.
- `rg "api.githubcopilot.com|github-mcp-server" packages` - nothing.

### Runtime path

```
githubMcpServerEnabled -> the GitHub server among a session's servers -> Start.mcpServers
  -> Claude needs-auth / the ACP pass-through's 401 / pi's and cofold's client refusal
  -> authRequired with the GitHub resource -> the client's targeted authenticate -> the server's header
```

### Gaps

- Nothing reads the key, and no agent gets the server.
- VS Code's Claude sets no `Authorization` header on the server; the token only gates it. In ahpd the server's own 401 leads to the sign-in flows already built.
- agent-cofold takes no MCP servers.

## Answers

| What | Source | Task |
| --- | --- | --- |
| ahpd offers a GitHub MCP server behind `githubMcpServerEnabled` and the GitHub endpoint | Softov, 2026-11-30, on the brief's change | 01 |
| It is offered to every agent: Claude, ACP, cofold and pi | Softov, 2026-11-30, on the brief's change | 01, 04 |
| `githubMcpServerEnabled` is on by default, as in VS Code | Softov, 2026-12-01, on the brief's change | 01 |
| The server's token comes from an MCP sign-in from the client, through `auth/required`; no machine keeps it | Softov, 2026-12-01, on the brief's change | 02 |
| An agent with no MCP client of its own reaches the server through `@cofold/mcp-client`, extended first in cofold | Softov, 2026-12-01, on the brief's change | 04 |
| The server is not offered to the `copilot` preset | Softov, 2026-12-01: "Not to the copilot preset" | 03 |
| This plan holds a cofold task: agent-cofold takes `Start.mcpServers` | Softov, 2026-12-01: "include a cofold task" | 04 |
| Task 04 waits on the cofold release that the brief `the-mcp-client-follows-a-hosts-sign-in` describes | Softov, 2026-12-01: "write a brief in /github/cofold/.project/briefs/ for the @cofold/mcp-client change" | 04 |
| Any value of the key but `false` is on | (defaulted: as VS Code reads it) | 01 |
| A flip applies to sessions opened after it, as `mcpServers` does | (defaulted: the same kind of key) | 01 |
| A configured server named `github-mcp-server`, or at the same URL, keeps the built-in one out | (defaulted: as VS Code checks) | 01 |
| `X-MCP-Features` and `X-MCP-Tools` are VS Code's, with the six tools when `gh` is on the host's `PATH` and all of them when not | (defaulted: as VS Code sends them) | 01 |

## Proposed architecture

- **Data flow** - the key -> the server entry -> `Start.mcpServers` -> each backend's own MCP path.
- **Event flow** - the sign-in flows already built for Claude and ACP; pi's and cofold's from their client.
- **State flow** - the server's row shows `authRequired` until a token arrives.
- **Layer responsibilities** - sdk: the entry and the gate · agent-acp: the `copilot` exception · agent-cofold: take the host's servers.
- **Source-of-truth files** - open until *Resume state* question 1 is answered.

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - the-host-offers-githubs-mcp-server](task-01-the-host-offers-githubs-mcp-server.md) | todo | - |
| [02 - a-session-signs-in-to-github-mcp](task-02-a-session-signs-in-to-github-mcp.md) | todo | 01 |
| [03 - copilot-gets-no-second-github-server](task-03-copilot-gets-no-second-github-server.md) | todo | 01 |
| [04 - cofold-takes-the-hosts-mcp-servers](task-04-cofold-takes-the-hosts-mcp-servers.md) | todo | - |

## Risks and tradeoffs

- With the key on by default, every session shows the GitHub server as needing a sign-in until the person signs in or turns it off.
- A Claude session inside a machine gets its server's header through the nested host - `a-machine-never-holds-the-git-token` holds the rule, and its plan must cover this server.
- `host/20261202-0142-the-root-config-catches-up-with-vscode` may change the `mcpServers` shape.

## Resume state

- **Done so far:** nothing.
- **Next action:** ask Softov the two open questions, then set the plan to `planned`.
- **Open questions:**
  1. Where the server is added: one entry in the host's `mcpServers` list, or by each backend for its own agent. Softov skipped it on 2026-12-01 ("skip this one for now").
  2. Where the server's URL comes from: a fixed `https://api.githubcopilot.com/mcp/` with a key to change it, or the Copilot API with a client's Copilot token. Softov skipped it on 2026-12-01 ("skip this one for now").
- **Watch out for:** task 04 changes agent-cofold the way `pi/20261202-0142-pi-reaches-the-hosts-mcp-servers` changes agent-pi; copy its shape.

## Final verification checklist

- [ ] A Claude, an ACP, a pi and a cofold session each list `github-mcp-server`, and a `copilot` session does not.
- [ ] A targeted token signs each in, and the server's tools reach the model.
- [ ] With the key `false`, no session lists it.
