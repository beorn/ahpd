---
title: A token reaches a server that did not ask
domain: claude
status: planned
priority: high
created: 2026-12-01
revalidated: 2026-12-01
refs:
  - git://eaa0bc94c - the last commit that holds the brief a-token-reaches-an-mcp-server-that-did-not-ask.md
  - "[code://packages/sdk/src/host/handshake.ts#L283-L299](../../../../packages/sdk/src/host/handshake.ts#L283-L299) - `targetOf`: a token's target must be an MCP server the session lists"
  - "[code://packages/agent-claude/src/session/servers.ts#L816-L846](../../../../packages/agent-claude/src/session/servers.ts#L816-L846) - `authenticated`: only a waiting or signed-in server takes a token, and only with a CLI query"
  - "[code://packages/agent-claude/src/session/servers.ts#L551-L569](../../../../packages/agent-claude/src/session/servers.ts#L551-L569) - `provisionalCustomizations`: before a CLI answers, only a settings file's servers are listed"
  - "[code://packages/agent-claude/src/session/servers.ts#L89-L95](../../../../packages/agent-claude/src/session/servers.ts#L89-L95) - `wanted` and `signedIn`, the servers that wait and the servers a token signed in"
  - "[code://packages/agent-claude/src/session/query.ts#L526](../../../../packages/agent-claude/src/session/query.ts#L526) - the CLI starts with `ctx.mcpServers`"
  - "[code://packages/agent-claude/src/session/clienttools.ts#L612-L648](../../../../packages/agent-claude/src/session/clienttools.ts#L612-L648) - the client tools re-declare `ctx.mcpServers`"
  - "[code://packages/agent-claude/src/session.ts#L203-L214](../../../../packages/agent-claude/src/session.ts#L203-L214) - the CLI starts at open, or at the first send under `cliStart: send`"
  - "[code://packages/agent-acp/src/session.ts#L416-L423](../../../../packages/agent-acp/src/session.ts#L416-L423) - agent-acp already takes a token for any server it proxies"
  - https://github.com/microsoft/vscode/blob/e646868227c/src/vs/platform/agentHost/node/agentHostAuthenticationService.ts#L95-L240 - VS Code keeps a token and replays it to a provider that comes later
  - https://github.com/ahpio/ahpd/issues/287 - beorn's `requiresClientToken`, which this replaces
---

## Goal

A token a client aims at one MCP server of a Claude session reaches that server, whether or not the server asked for a sign-in. The server uses it from its next connect or call, so a server that refuses only `tools/call` works from the first call.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.
The facts were checked at `b2ee9de6f`. The brief this plan covers is in the `git://` ref.

### Gaps

- agent-claude's `authenticated` takes a token only for a server in `wanted` or `signedIn`, and only with a CLI query.
- The token's `resource` must also be the one the server published.
- A server that answered its connect with 200 is in neither map, so its token is dropped.
- Until a CLI answers, the session lists only the servers a settings file declares. `targetOf` refuses a token for a server the record or the host's `mcpServers` declares.

## Answers

| What | Source | Task |
| --- | --- | --- |
| Plan the brief for 0.16.0 | Softov, 2026-12-01: "plan it for 0.16.0" | 01, 02, 03 |
| A server a token names takes it, whatever its state and the token's `resource` | Softov, 2026-12-01, on the brief's change | 01 |
| Before a CLI answers, the session lists the servers its CLI starts with, as `stopped` | Softov, 2026-12-01, on the brief's change | 02 |
| A token that arrives before the CLI starts goes into `ctx.mcpServers`, and the CLI starts with it | Softov, 2026-12-01, on the brief's change | 03 |
| agent-acp and the host's `targetOf` stay as they are | (defaulted: both already do what the goal needs) | - |
| A server signed in this way is kept in `signedIn` under the token's `resource` | (defaulted: expiry and renewal then work as today) | 01 |

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - a-named-server-takes-its-token](task-01-a-named-server-takes-its-token.md) | todo | - |
| [02 - the-session-lists-the-servers-it-starts](task-02-the-session-lists-the-servers-it-starts.md) | todo | - |
| [03 - a-token-before-the-cli-starts-with-it](task-03-a-token-before-the-cli-starts-with-it.md) | todo | 01, 02 |

## Risks and tradeoffs

- A client can put a token on any server of a session it may sign in for. The host already limits `authenticate` to such a client, and agent-acp already allows it.

## Resume state

- **Done so far:** nothing.
- **Next action:** [task-01-a-named-server-takes-its-token.md](task-01-a-named-server-takes-its-token.md).
- **Open questions:** none.
- **Watch out for:** the client tools re-declare `ctx.mcpServers` in `clienttools.ts`; a header set before must survive that.

## Final verification checklist

- [ ] A token aimed at a server that answered its connect with 200 is on that server's next request.
- [ ] A token sent before the CLI starts, under `cliStart: send`, is on the server's first request.
- [ ] Expiry and renewal of such a token work as for a server that asked.
