---
title: A GitHub MCP server reaches every agent - implemented
date: 2026-12-11
refs:
  - git://6bc06e15d - the merge of #682
  - git://9f63b4a36 - the merge of #685, the Claude sign-in for a server its CLI reports `failed`
  - "[code://packages/sdk/src/host/githubmcp.ts](../../../../packages/sdk/src/host/githubmcp.ts) - the server's name, URL, tool lists, headers and the check for a configured GitHub server"
---

While `githubMcpServerEnabled` is on, by default, every session is offered GitHub's remote MCP server as `github-mcp-server`. That covers Claude, ACP agents, pi and cofold. A person signs in to it from their client, and the token stays in the backend's memory on the host. No machine is offered the server. The `copilot` preset starts its own GitHub server, so it gets no second one. A configured server with that name or URL keeps the built-in one out.

## What was built

- [`code://packages/sdk/src/host/githubmcp.ts`](../../../../packages/sdk/src/host/githubmcp.ts) - `githubMcpServerOf`, `withGitHubMcpServer` and `withoutSecondGitHubMcpServer`, with VS Code's `X-MCP-Features` and `X-MCP-Tools` headers and the `gh` check.
- [`code://packages/sdk/src/host/spawn.ts#L1475-L1488`](../../../../packages/sdk/src/host/spawn.ts#L1475-L1488) - the entry joins the host's servers before the record narrows them.
- [`code://packages/sdk/src/host/spawn.ts#L1547`](../../../../packages/sdk/src/host/spawn.ts#L1547) - the entry leaves when a client plugin's server is at its URL.
- [`code://packages/sdk/src/host/root.ts#L604-L618`](../../../../packages/sdk/src/host/root.ts#L604-L618) - the `githubMcpServerUrl` root key, which must pass `fetchable`.
- [`code://packages/sdk/src/sessions/nested.ts#L1569`](../../../../packages/sdk/src/sessions/nested.ts#L1569) - the host inside a machine is told `githubMcpServerEnabled: false`.
- [`code://packages/sdk/src/host/handshake.ts#L307-L318`](../../../../packages/sdk/src/host/handshake.ts#L307-L318) - `lendsTo`: a token reaches a session's server only from a person who owns the session.
- [`code://packages/agent-acp/src/presets.ts#L230`](../../../../packages/agent-acp/src/presets.ts#L230), [`code://packages/agent-acp/src/plugin.ts#L521`](../../../../packages/agent-acp/src/plugin.ts#L521) and [`code://packages/agent-acp/src/agent.ts#L436`](../../../../packages/agent-acp/src/agent.ts#L436) - the `copilot` row's `ownServers`, the record's `leavesOutServers`, and the servers left out of its sessions.
- [`code://packages/agent-cofold/src/mcp.ts`](../../../../packages/agent-cofold/src/mcp.ts) - agent-cofold takes `Start.mcpServers` through `@cofold/mcp-client`: the rows, the sign-in, start and stop.
- [`code://packages/agent-claude/src/mcp.ts#L137-L167`](../../../../packages/agent-claude/src/mcp.ts#L137-L167) and [`code://packages/agent-claude/src/session/servers.ts#L313`](../../../../packages/agent-claude/src/session/servers.ts#L313) - `unsignedRefusal`: a remote server the Claude CLI reports `failed` that answers an unsigned `initialize` with 401 or 403 needs a sign-in (#685).
- `docs/sdk/AHP.md`, `docs/sdk/HOST.md`, `docs/sdk/TOOLS.md`, `packages/agent-cofold/README.md` and `docs/updates/v0_17.md` - the two keys, the server, the owner rule, the `copilot` row and the release notes.

## Verified

- Accepted as built by Softov on 2026-12-11.
- PR #682, merged 2026-12-04, and PR #685, merged 2026-12-05; all 18 CI checks passed on each.
- `packages/sdk/test/github-mcp-server.test.ts`, 9 cases: the key, the URL rule, the headers, a configured server with the name or the URL, the record's narrowing and the machine.
- `packages/sdk/test/github-mcp-sign-in.test.ts`, 5 cases: the owner rule through a host with two people.
- `packages/agent-acp/test/agent-acp-github-mcp.test.ts`, 4 cases: a fake server that answers as GitHub's does, through the pass-through, and the `copilot` preset.
- `packages/agent-claude/test/agent-claude-mcp-sign-in.test.ts`, 11 cases, among them GitHub's server through `needs-auth` and through a `failed` status.
- `packages/agent-cofold/test/agent-cofold-mcp.test.ts`, 4 cases: the rows, the sign-in, start and stop.
- Softov's daemon drew the server failed in a Claude session; #685 draws it as needing a sign-in.

## Departures from the plan

- A record that names `github-mcp-server` while the host holds none is not refused for it.
- The ACP pass-through and Claude's `needs-auth` needed no change for the sign-in: each draws GitHub's resource and takes the owner's targeted token.
- The Claude CLI runs its own OAuth on GitHub's 401 and fails it. So #685 asks a `failed` remote server unsigned once per failure, as the plan's last answer row records.
- Agent-pi and agent-cofold test files reached GitHub through the new default; their hosts now turn the server off.
- agent-cofold's client cannot close one connection, so a stopped server's connection stays open until a start or the session's close.

## Left for later

- A session in a machine is not offered the server; a forge proxy is [briefs/a-machine-never-holds-the-git-token.md](../../../briefs/a-machine-never-holds-the-git-token.md).
- How a client draws the sign-in is open in [problems/a-github-mcp-sign-in-covers-ahpapps-composer.md](../../../problems/a-github-mcp-sign-in-covers-ahpapps-composer.md).
