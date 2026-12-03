---
title: A revoked MCP token leaves its server
domain: host
status: active
priority: high
created: 2026-12-02
revalidated: 2026-12-02
refs:
  - git://56177b1ec - the last commit that holds .project/briefs/the-rest-of-an-mcp-tokens-lifetime.md, whose revoke part this plan covers
  - git://f22959b41 - beorn's fork calls the backend's expiry on a targeted revoke
  - "[code://packages/sdk/src/host/handshake.ts#L966-L991](../../../../packages/sdk/src/host/handshake.ts#L966-L991) - the revoke: the token leaves the connection, and no backend is told"
  - "[code://packages/sdk/src/host/handshake.ts#L240-L262](../../../../packages/sdk/src/host/handshake.ts#L240-L262) - `expiredOnServer`: every chat of the target's session is asked to drop its copy"
  - "[code://packages/sdk/src/types/session.ts#L956-L968](../../../../packages/sdk/src/types/session.ts#L956-L968) - `Session.expired`"
  - "[code://packages/agent-acp/src/session.ts#L425-L434](../../../../packages/agent-acp/src/session.ts#L425-L434) - agent-acp's `expired` deletes the server's token and asks for a sign-in"
  - "[code://packages/agent-claude/src/session/servers.ts#L836-L866](../../../../packages/agent-claude/src/session/servers.ts#L836-L866) - with no CLI yet, `authenticated` puts the header in `ctx.mcpServers`"
  - "[code://packages/agent-claude/src/session/servers.ts#L894-L917](../../../../packages/agent-claude/src/session/servers.ts#L894-L917) - `expired` answers false when the session has no CLI yet"
  - https://github.com/microsoft/agent-host-protocol/blob/v1.1.0/docs/specification/authentication.md#L117 - an empty `token` revokes the credential, limited to `target` when one is given
  - https://github.com/microsoft/agent-host-protocol/blob/v1.1.0/docs/specification/authentication.md#L246 - reason `expired` covers a token that expired or was revoked
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentHostAuthenticationService.ts#L271-L302 - VS Code hands every `authenticate`, a revoke included, to its providers
---

## Goal

A client that takes back its token for one MCP server stops that token reaching the server.
The backend drops its copy and draws the server as needing a sign-in again.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.
The facts were checked at `56177b1ec`, after the built plans `claude/20261128-2009-an-mcp-sign-in-follows-its-token`, `claude/20261201-0359-a-token-reaches-a-server-that-did-not-ask` and `acp/20261129-0949-an-acp-agent-reaches-mcp-through-the-host`.

### Searches performed

- `rg "expiredOnServer" packages/sdk/src` - an expiry calls it; a revoke does not.
- `rg "expired:" packages/agent-*/src` - agent-claude and agent-acp; agent-pi has none until `pi/20261202-0142-pi-reaches-the-hosts-mcp-servers`.

### Runtime path

```
authenticate { token: "", target } -> handshake.ts revoke -> connection.tokens.delete
  -> expiredOnServer(resource, target) -> chat.expired -> the backend drops its copy -> authRequired, reason expired
```

### Gaps

- A revoke tells no backend, so agent-acp keeps sending the token and agent-claude keeps the header.
- agent-claude's `expired` answers false before its CLI starts, so a header put there by an early token stays.

## Answers

| What | Source | Task |
| --- | --- | --- |
| A targeted revoke that took a token calls `expiredOnServer` for its target; the backend drops its copy and draws `authRequired`, reason `expired` | Softov, 2026-12-01, on the brief's change | 01 |
| A revoke with no target tells no backend, as today | Softov, 2026-12-01, on the brief's change | 01 |
| A revoke sends no `auth/required` when no chat takes it | (defaulted: the client that revoked already knows) | 01 |
| agent-claude's `expired` with no CLI yet removes the header from `ctx.mcpServers` and answers true | (defaulted: otherwise the CLI starts with a revoked token) | 02 |

## Proposed architecture

- **Data flow** - the revoke reuses `expiredOnServer`, which an expiry already calls.
- **Event flow** - the backend's own `authRequired` with reason `expired`.
- **State flow** - the backend's copy of the token goes; the connection's copy already goes.
- **Layer responsibilities** - sdk: tell the backend · agent-claude: drop a header before the CLI starts.
- **Source-of-truth files** - [`code://packages/sdk/src/host/handshake.ts`](../../../../packages/sdk/src/host/handshake.ts)

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - a-targeted-revoke-tells-the-backend](task-01-a-targeted-revoke-tells-the-backend.md) | done | - |
| [02 - claude-drops-a-token-before-its-cli](task-02-claude-drops-a-token-before-its-cli.md) | done | - |

## Risks and tradeoffs

- A turn running when the revoke lands may finish its current MCP call with the old token - the next request goes without it.
- `host/20261202-0142-credentials-stay-out-of-logs` changes the same `authenticate` handler - different lines.

## Resume state

- **Done so far:** both tasks are done; the code and the tests they name are in place.
- **Next action:** Softov's review, and what the *Final verification checklist* checks by hand. No task is left.
- **Open questions:** none.
- **Watch out for:** the reviewer ran the sdk, agent-claude, agent-acp and computer suites on 2026-12-02, and all pass. `expiredOnServer` still logs once per session when no chat takes an expiry, which a revoke can reach too.

## Final verification checklist

- [ ] After a targeted revoke, an ACP session's next proxied request carries no `authorization`, and the server reads `authRequired` with reason `expired`.
- [ ] After a targeted revoke, a Claude session's server has no `Authorization` header, before and after its CLI starts.
- [ ] The sdk, agent-acp and agent-claude suites pass.
