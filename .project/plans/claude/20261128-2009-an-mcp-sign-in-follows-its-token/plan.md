---
title: An MCP sign-in follows its token
domain: claude
status: planned
priority: high
created: 2026-11-28
revalidated: 2026-11-28
refs:
  - git://877b89012 - the last commit that holds the brief `a-failed-mcp-reconnect-keeps-the-server-waiting.md, an-mcp-token-renews-on-a-signed-in-server.md, an-expired-mcp-token-shows-on-its-server.md and an-mcp-401-after-connect-asks-for-sign-in.md`
  - "[code://packages/agent-claude/src/session/servers.ts#L792-L818](../../../../packages/agent-claude/src/session/servers.ts#L792-L818) - `authenticated` and `awaiting`"
  - "[code://packages/agent-claude/src/session/servers.ts#L244-L361](../../../../packages/agent-claude/src/session/servers.ts#L244-L361) - `refreshMcp` and when it runs"
  - "[code://packages/sdk/src/host/handshake.ts#L207-L226](../../../../packages/sdk/src/host/handshake.ts#L207-L226) - `expireToken`, which tells only the client"
  - "[code://packages/sdk/src/host/handshake.ts#L914-L917](../../../../packages/sdk/src/host/handshake.ts#L914-L917) - the chats a targeted token reaches"
  - "[code://packages/sdk/src/sessions/nested.ts#L1763-L1813](../../../../packages/sdk/src/sessions/nested.ts#L1763-L1813) - the nested `authenticated`, which carries a token to the host inside"
  - npm://@microsoft/agent-host-protocol@1.1.0 - `McpAuthRequiredReason.Expired`, and `InputNeeded` for an `authRequired` move mid-turn
---

## Goal

A Claude session's MCP server shows the state of its sign-in.
A failed reconnect keeps the server waiting, and a renewed token works at once.
An expired token asks to sign in again, and a refused call shows that the server needs a sign-in.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.
The facts were checked at `877b89012` and are in the brief at the `git://` ref.

## Answers

| What | Source | Task |
| --- | --- | --- |
| The four briefs are one plan with four tasks | (defaulted: one feature, the sign-in state of an MCP server, in the same two files) | - |
| A server leaves `wanted` only after `reconnectMcpServer` resolves, and a failure is logged | Softov, 2026-11-28, asked for briefs 1 to 13 "fresh here" | 01 |
| A targeted token reaches every chat of its session; agent-claude keeps the servers it signed in | Softov, 2026-11-28 | 02 |
| The host calls an optional `Session.expired(resource, server)` when a targeted token runs out | Softov, 2026-11-28 | 03 |
| A backend without `expired`, or one that answers false, still gets `auth/required`, logged once per session | (defaulted: no client loses the signal it has today) | 03 |
| agent-claude reads the server status again after an MCP tool call fails | The check of 2026-11-28: the CLI moves the server to `needs-auth` itself | 04 |
| A server with no authorization server is left as the CLI reports it | (defaulted: there is nothing to sign in with) | 04 |
| A nested session hands a targeted token inside whether its server waits or not | (defaulted: task 02 does the same for a session on this host) | 05 |
| A nested session sends the token's `expiresIn` inside, and the host inside runs the token out on its own clock | (defaulted: AHP 1.1.0 has no message that expires a token, and ahpd has no `x-ahpd` method for it) | 05 |
| The nested `expired` answers true when the server inside reads `expired`, and false when the host inside sends `auth/required` | The review of 2026-11-29, steps 9 to 11 of task 05 | 05 |
| The nested `expired` waits for that answer for the inner request timeout at most, and then answers false | (defaulted: no client loses the signal it has today) | 05 |

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - a-failed-reconnect-keeps-the-wait](task-01-a-failed-reconnect-keeps-the-wait.md) | done | - |
| [02 - a-renewal-reaches-a-signed-in-server](task-02-a-renewal-reaches-a-signed-in-server.md) | done | 01 |
| [03 - an-expired-token-shows-on-the-server](task-03-an-expired-token-shows-on-the-server.md) | done | 02 |
| [04 - a-refused-call-reads-the-status](task-04-a-refused-call-reads-the-status.md) | done | 03 |
| [05 - a-nested-sign-in-follows-its-token](task-05-a-nested-sign-in-follows-its-token.md) | done | 03 |

## Risks and tradeoffs

- A read of the status after each failed MCP call costs one SDK call. - Only a failed call of an MCP tool asks for it.

## Resume state

- **Done so far:** tasks 01 to 05; see [implemented.md](implemented.md).
- **Next action:** the lead's review.
- **Open questions:** none.
- **Watch out for:** task 04 drops steps 2 and 3; see its Resume. Task 05 relies on the clock of the host inside; see its Resume.

## Final verification checklist

- [x] A failed reconnect keeps the server waiting.
- [x] A renewal reaches a signed-in server.
- [x] An expired token shows `expired` on its server.
- [x] A refused call shows `authRequired`; the session needs input only for calls of that server that still run.
- [x] A session that runs in a computer renews a signed-in server, and an expired token shows `expired` on its server.
- [x] A backend inside that takes no expiry still gets its client an `auth/required`.
- [ ] The sdk, agent-claude and computer suites pass, and `check-windows` passes. The suites pass locally; `check-windows` runs in CI.
