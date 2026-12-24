---
title: A GitHub MCP server reaches every agent
domain: host
status: built
priority: medium
created: 2026-12-02
revalidated: 2026-12-04
requires:
  - plans/pi/20261202-0142-pi-reaches-the-hosts-mcp-servers/plan.md
refs:
  - git://56177b1ec - the last commit that holds .project/briefs/a-github-mcp-server-reaches-every-agent.md
  - npm://@cofold/mcp-client@0.3.0 - the release task 04 waits on, with the header function and `McpRefusal`; cofold's commit 412b583 built it and removed the brief `the-mcp-client-follows-a-hosts-sign-in`
  - "[code://packages/sdk/src/vscoderootconfig.ts#L185-L191](../../../../packages/sdk/src/vscoderootconfig.ts#L185-L191) - `githubMcpServerEnabled`, declared, default `true`, read by nothing"
  - "[code://packages/sdk/src/host/root.ts#L425-L600](../../../../packages/sdk/src/host/root.ts#L425-L600) - `ROOT_CONFIG_SCHEMA`, where the host's own keys such as `changeWords` are declared"
  - "[code://packages/sdk/src/host/rootservers.ts#L73-L101](../../../../packages/sdk/src/host/rootservers.ts#L73-L101) - `rootServersFor`, the host's servers as one session takes them, narrowed by the agent's record"
  - "[code://packages/sdk/src/host/spawn.ts#L1443-L1518](../../../../packages/sdk/src/host/spawn.ts#L1443-L1518) - a session's root servers, read for its owner and team, then the client plugins' servers over them"
  - "[code://packages/sdk/src/host/tooling.ts#L3395-L3423](../../../../packages/sdk/src/host/tooling.ts#L3395-L3423) - `mcpFor`, where a client plugin's server wins a name"
  - "[code://packages/sdk/src/types/agent.ts#L500-L516](../../../../packages/sdk/src/types/agent.ts#L500-L516) - `Start.mcpServers`: Claude and ACP take them, pi connects them, and the doc says cofold ignores them"
  - "[code://packages/sdk/src/host/handshake.ts#L1083-L1308](../../../../packages/sdk/src/host/handshake.ts#L1083-L1308) - `authenticate`: a targeted token names any session's server, and an untargeted one reaches the sessions the connection watches"
  - "[code://packages/sdk/src/host/gate.ts#L608-L618](../../../../packages/sdk/src/host/gate.ts#L608-L618) - `ownsSession`, whether a person owns a session"
  - "[code://packages/sdk/src/sessions/nested.ts#L1544-L1556](../../../../packages/sdk/src/sessions/nested.ts#L1544-L1556) - the root config a host pushes to the host inside a machine before a create"
  - "[code://packages/sdk/src/utils/onpath.ts#L124-L161](../../../../packages/sdk/src/utils/onpath.ts#L124-L161) - `onPath`, with VS Code's `findExecutable` rules"
  - "[code://packages/server/src/rootconfig.ts#L46](../../../../packages/server/src/rootconfig.ts#L46) - `mcpServers` is a key the daemon applies while it runs"
  - "[code://packages/agent-acp/src/presets.ts#L157-L168](../../../../packages/agent-acp/src/presets.ts#L157-L168) - the `copilot` row"
  - "[code://packages/agent-acp/src/session/opening.ts#L337-L395](../../../../packages/agent-acp/src/session/opening.ts#L337-L395) - `serversFor`, the servers an ACP session is handed, an `http` one through the host's pass-through"
  - "[code://packages/agent-cofold/src/turnagent.ts#L392-L400](../../../../packages/agent-cofold/src/turnagent.ts#L392-L400) - the capabilities a cofold turn runs with"
  - "[code://packages/agent-cofold/src/session.ts#L508-L513](../../../../packages/agent-cofold/src/session.ts#L508-L513) - agent-cofold has no MCP servers"
  - "[code://packages/agent-pi/src/mcp.ts](../../../../packages/agent-pi/src/mcp.ts) - pi's servers through `@cofold/mcp-client`, the shape task 04 copies"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/shared/githubMcpServer.ts#L11-L84 - the server's name, its tools, its headers and the `gh` check
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/claude/claudeAgentSession.ts#L888-L983 - VS Code's gate, its token and the check for a configured GitHub server
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/codex/codexAgent.ts#L2904-L2933 - `_builtInGitHubMcpServer` and `_isGitHubMcpServer`, with the Agent Merge turn exclusion
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/codex/codexMcpServers.ts#L370-L378 - `normalizeCodexMcpResourceUrl`, how two server URLs compare
  - https://api.githubcopilot.com/.well-known/oauth-protected-resource/mcp/ - the server's protected resource metadata; an unsigned `initialize` answers 401 naming it (checked 2026-12-04)
---

## Goal

ahpd offers GitHub's remote MCP server to every agent while `githubMcpServerEnabled` is on: Claude, ACP agents, pi and cofold.
A person signs in to it from their client, and no machine keeps the token.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.
The facts were checked at `ebcee5390`.

### Searches performed

- `rg "githubMcpServerEnabled" packages/*/src` - declared only.
- `rg "api.githubcopilot.com|github-mcp-server" packages` - nothing.
- `rg "mcpServers" packages/sdk/src/sessions/nested.ts` - nothing: a session in a machine gets none of the host's servers; the host inside the machine reads its own.
- `rg "restriction|isGitHub" packages/sdk/src/host/agentmerge.ts` - nothing: ahpd's Agent Merge restricts GitHub tools by its prompt alone.
- `npm view @cofold/mcp-client` - 0.3.0 exports `McpRefusal` and takes a header function; agent-pi uses it.
- `curl` of an unsigned `initialize` to `https://api.githubcopilot.com/mcp/` - 401, `resource_metadata` names the metadata, whose `resource` is `https://api.githubcopilot.com/mcp/` (2026-12-04).

### Runtime path

```
githubMcpServerEnabled -> the GitHub server among the host's servers -> the record's narrowing -> Start.mcpServers
  -> Claude needs-auth / the ACP pass-through's 401 / pi's and cofold's client refusal
  -> authRequired with the GitHub resource -> the owner's targeted authenticate -> the server's header
```

### Gaps

- Nothing reads the key, and no agent gets the server.
- VS Code's Claude sets no `Authorization` header on the server; the token only gates it. In ahpd the server's own 401 leads to the sign-in flows already built.
- agent-cofold takes no MCP servers.
- A targeted token may name a server in a session its person does not own.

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
| The host adds `github-mcp-server` to each session's servers while `githubMcpServerEnabled` is on, unless a configured server has that name or URL; every backend gets it through `Start.mcpServers`, except the `copilot` preset | Softov, 2026-12-04: "One host entry" | 01, 03 |
| The URL is `https://api.githubcopilot.com/mcp/` by default, and a root key `githubMcpServerUrl` changes it for Enterprise or data residency | Softov, 2026-12-04: "Fixed URL, a key to change it" | 01 |
| Any value of the key but `false` is on | (defaulted: as VS Code reads it) | 01 |
| A flip applies to sessions opened after it, as `mcpServers` does | (defaulted: the same kind of key) | 01 |
| A configured server named `github-mcp-server`, or at the same URL, keeps the built-in one out; a client plugin's server counts | (defaulted: as VS Code checks, with `normalizeCodexMcpResourceUrl`) | 01 |
| `X-MCP-Features` and `X-MCP-Tools` are VS Code's, with the six tools when `gh` is on the host's `PATH` and all of them when not | (defaulted: as VS Code sends them) | 01 |
| The built-in entry is one of the host's servers, so an agent record's `mcpServers` list narrows it as it narrows the rest | (defaulted: a record's list is what its sessions are offered) | 01 |
| `githubMcpServerUrl` is a host root key beside `changeWords`; a push of it needs `config:change` | (defaulted: the gate every key but the approval keys takes) | 01 |
| A `githubMcpServerUrl` that is not an `https:` URL, or `http:` on a loopback address, leaves the default in force | (defaulted: a token never goes in clear past this machine) | 01 |
| A host pushes `githubMcpServerEnabled: false` to the host inside a machine, so a session there is not offered the server and its token never enters the machine | (defaulted: the goal's "no machine keeps the token") | 01 |
| A token reaches a session's MCP server only from a person who owns the session, when the host has a users file | (defaulted: the server's token is its person's own, never another person's) | 02 |
| A token lent for the host's GitHub resource never reaches the server; only a sign-in for the server's own resource does | (defaulted: as the goal says) | 02 |
| A remote server the Claude CLI reports `failed` that answers an unsigned `initialize` with 401 or 403 needs a sign-in, as one it reports `needs-auth`; the host asks it once per failure, with its headers less `Authorization` | (defaulted: the CLI 2.1.325 runs its own OAuth on GitHub's 401 and fails it, "does not support dynamic client registration"; with an `Authorization` header set it runs none) | 02 |

## Proposed architecture

- **Data flow** - the key and the URL -> the entry among the host's servers -> the record's narrowing -> `Start.mcpServers` -> each backend's own MCP path.
- **Event flow** - the sign-in flows already built for Claude, ACP and pi; cofold's from its client, as pi's.
- **State flow** - the server's row shows `authRequired` until a token arrives; the token lives in memory, in the backend that took it.
- **Layer responsibilities** - sdk: the entry, the key, the gate and the owner check · agent-acp: the `copilot` exception · agent-cofold: take the host's servers.
- **Source-of-truth files** - `packages/sdk/src/host/githubmcp.ts`, new in task 01.

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - the-host-offers-githubs-mcp-server](task-01-the-host-offers-githubs-mcp-server.md) | done | - |
| [02 - a-session-signs-in-to-github-mcp](task-02-a-session-signs-in-to-github-mcp.md) | done | 01 |
| [03 - copilot-gets-no-second-github-server](task-03-copilot-gets-no-second-github-server.md) | done | 01 |
| [04 - cofold-takes-the-hosts-mcp-servers](task-04-cofold-takes-the-hosts-mcp-servers.md) | done | - |

## Risks and tradeoffs

- With the key on by default, every session shows the GitHub server as needing a sign-in until the person signs in or turns it off.
- A session in a machine is not offered the server.
  A forge proxy would let it reach the server with the token on the host side (`briefs/a-machine-never-holds-the-git-token.md`).
- An Agent Merge repair turn runs in a session that holds the server, and VS Code leaves the server out of such a turn.
  ahpd's Agent Merge restricts GitHub tools by its prompt alone, as for a configured GitHub server and `gh`.
  The server offers read tools only.
- A test that opens a session through a host with the key on would reach GitHub.
  Such a test sets the key `false` or points the URL at a fake.
- `host/20261202-0142-the-root-config-catches-up-with-vscode` may change the `mcpServers` shape.

## Resume state

- **Done so far:** the plan, amended for Softov's answers of 2026-12-04; tasks 01, 02, 03 and 04; merged as #682. A Claude session drew the server failed on Softov's daemon, and #685 draws it as needing a sign-in. `implemented.md` was written when Softov accepted the plan as built on 2026-12-11.
- **Next action:** none; the plan is `built`.
- **Open questions:** none.
- **Watch out for:** task 04 changes agent-cofold the way `pi/20261202-0142-pi-reaches-the-hosts-mcp-servers` changes agent-pi; copy its shape.

## Final verification checklist

- [ ] A Claude, an ACP, a pi and a cofold session each list `github-mcp-server`, and a `copilot` session does not.
- [ ] A targeted token signs each in, and the server's tools reach the model.
- [ ] With the key `false`, no session lists it.
- [ ] Another person's token, and a token lent for the host's GitHub resource, never reach it.
