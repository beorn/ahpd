---
title: An ACP agent reaches MCP through the host
domain: acp
status: planned
priority: high
created: 2026-11-29
revalidated: 2026-11-29
requires:
  - plans/claude/20261128-2009-an-mcp-sign-in-follows-its-token/plan.md
refs:
  - git://db7da5e35 - the last commit that holds the briefs `an-acp-agent-reaches-mcp-through-the-host.md` and `a-lapsed-mcp-server-asks-for-input.md`
  - git://abfb33748 - beorn's fork: a pass-through to an upstream MCP server on the tools listener
  - git://41bf02a30 - beorn's fork: agent-acp hands the agent the pass-through, and takes renewals and expiries
  - git://83c7da1b4 - beorn's fork: each configured server is an `mcpServer` customization
  - git://46fa719e9 - beorn's fork: `protectedResource` moves to the sdk
  - git://0dd84de8d - beorn's fork: one builder for an MCP server's customization
  - "[code://packages/agent-acp/src/session/opening.ts#L126-L150](../../../../packages/agent-acp/src/session/opening.ts#L126-L150) - `serversFor`, which hands each server's URL and headers to the agent once"
  - "[code://packages/agent-acp/src/session/opening.ts#L599](../../../../packages/agent-acp/src/session/opening.ts#L599) - `session/new` carries them"
  - "[code://packages/sdk/src/tools/server.ts#L33](../../../../packages/sdk/src/tools/server.ts#L33) - `TOOLS_PREFIX`, the tools listener's route"
  - "[code://packages/sdk/src/tools/server.ts#L135](../../../../packages/sdk/src/tools/server.ts#L135) - `ToolsServers`, which the pass-through joins"
  - "[code://packages/sdk/src/types/session.ts#L954-L968](../../../../packages/sdk/src/types/session.ts#L954-L968) - `Session.authenticated` and `Session.expired`, which agent-acp lacks"
  - "[code://packages/agent-claude/src/mcp.ts#L129](../../../../packages/agent-claude/src/mcp.ts#L129) - `protectedResource`, which moves to the sdk"
  - "[code://packages/agent-claude/src/session/customizations.ts#L513](../../../../packages/agent-claude/src/session/customizations.ts#L513) - agent-claude's `mcpServer` customization, the shape to share"
  - https://github.com/microsoft/vscode/blob/6d819674258f/src/vs/platform/agentHost/node/copilot/copilotAgentSession.ts#L7008-L7060 - VS Code holds an MCP call on a sign-in and dispatches `chat/toolCallAuthRequired`
---

## Goal

An ACP agent reaches each configured HTTP MCP server through the host.
So a renewed token applies on the next request, and an expired one stops.
Each such server shows as the session's `mcpServer` customization, so a client can sign in to it.
A call that a server refuses for sign-in waits on the sign-in, if the host can tell which tool call it is.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.
The facts were checked at ahpd `db7da5e35` and beorn's fork `e26825d9d`.

### Gaps

- ACP hands an agent a server's URL and headers once, at `session/new`, `session/load` and `session/resume`.
- agent-acp has no `authenticated` and no `expired`, so a targeted token for an ACP session reaches nothing.
- An ACP session publishes no `mcpServer` customization for a configured server.
- `protectedResource` and the customization shape live in agent-claude only.
- `Not found: a way to match an ACP tool call to the MCP request behind it - searched agent-acp mapping and handlers, the ACP 1.8.0 schema.`

## Answers

| What | Source | Task |
| --- | --- | --- |
| The tools listener serves each configured HTTP MCP server to the agent through `/ahp-mcp/<uuid>`, with a token of its own, and adds the session's current token to each request | Softov, 2026-11-29: "Plan the pass-through, as beorn" | 03, 04 |
| The pass-through forwards only the MCP headers, refuses a redirect, and tells the session of a 401 or a 403 | git://abfb33748 | 03 |
| agent-acp takes `authenticated` and `expired`, and a 401 or 403 reads `authRequired` | git://41bf02a30 | 04 |
| Each configured server is an `mcpServer` customization with a stable id | git://83c7da1b4 | 04 |
| A machine that cannot reach the daemon gets the server direct, with one line that a renewal will not reach it | git://41bf02a30 | 04 |
| `protectedResource` and the customization builder move to the sdk, and agent-claude uses them | git://46fa719e9, git://0dd84de8d | 02 |
| On a 401 the pass-through holds the request, marks the waiting tool call `auth-required`, and sends it again with the new token | Softov, 2026-11-29: "Hold the call in P20's pass-through" | 05 |
| Task 05 is built only if task 01 finds a sure match between the tool call and the held request | (defaulted: a wrong match marks the wrong call) | 01, 05 |
| Hold only a request that carries `_meta.callId` matching an open ACP call | Softov, 2026-11-29: "Hold where the call id is sent" | 05 |
| A stopped turn or a closed session ends its holds, as it settles its permissions and questions | (defaulted: the same as the permissions and questions in session.ts abort and close) | 05 |
| The host cannot be sure which ACP tool call a held pass-through request is waiting on. Codex puts its ACP `toolCallId` in the MCP request's `params._meta.callId`, an exact pair; Qwen sends no such field, so two calls to one tool cannot be told apart | task 01: ACP 1.8.0 `ToolCall` and `ToolCallUpdate`, plus a turn from `codex-acp` 1.13.1 and one from `qwen --acp` 0.25.3 against a stub MCP server; both made two calls one after the other, not at once | 01, 05 |

## Proposed architecture

- **Data flow** - the agent sends MCP requests to the host's pass-through. The host adds the token it holds now, forwards them upstream, and streams the answer back.
- **Event flow** - `authenticate` with a target reaches agent-acp's `authenticated`, which hands the token to the pass-through. An expiry reaches `expired`. A 401 from upstream moves the customization to `authRequired`.
- **State flow** - the pass-through holds, per session and server, the upstream URL, its configured headers and the current token. The customization's state follows it.
- **Layer responsibilities** - sdk: the pass-through, `protectedResource` and the customization builder · agent-acp: hand the pass-through, take tokens, publish customizations · agent-claude: uses the shared builder.
- **Source-of-truth files** - [`code://packages/sdk/src/tools/server.ts`](../../../../packages/sdk/src/tools/server.ts), [`code://packages/agent-acp/src/session/opening.ts`](../../../../packages/agent-acp/src/session/opening.ts)

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - a-held-request-is-matched-to-its-call](task-01-a-held-request-is-matched-to-its-call.md) | implemented | - |
| [02 - the-mcp-server-pieces-live-in-the-sdk](task-02-the-mcp-server-pieces-live-in-the-sdk.md) | implemented | - |
| [03 - the-tools-listener-has-a-pass-through](task-03-the-tools-listener-has-a-pass-through.md) | implemented | 02 |
| [04 - an-acp-agent-uses-the-pass-through](task-04-an-acp-agent-uses-the-pass-through.md) | implemented | 03 |
| [05 - a-refused-call-waits-on-its-sign-in](task-05-a-refused-call-waits-on-its-sign-in.md) | implemented | 01, 04 |

## Risks and tradeoffs

- A second way a server reaches an agent. - A server is handed direct only where the daemon cannot be reached, and the log says so.
- A held request can time out in the agent first. - Task 05 holds it for the call's own bound, then answers the 401.
- The pass-through sees every byte of a server's traffic. - It forwards only the MCP headers and logs no body.

## Resume state

- **Done so far:** tasks 01 to 05 are implemented. Task 01 found that no ACP agent pairs a pass-through request with its tool call in general. Codex is the exception: it puts its ACP `toolCallId` in the MCP request's `params._meta.callId`. Task 05 therefore holds only a request that carries that id and names an open call. A stopped turn and a closed session end their holds, as they settle permissions and questions, so the request gets its 401 at once.
- **Next action:** review the five tasks, then merge the branch.
- **Open questions:** none. Qwen still sends no call id, so its refused calls are answered with the 401 as before; that is the recorded scope of task 05.
- **Watch out for:** the host's own tools server, `host`, already reaches an ACP agent with the endpoint's token. Leave it as it is; only configured servers go through the pass-through.

## Final verification checklist

- [ ] A token renewed mid-session reaches the server on the agent's next request.
- [ ] An expired token stops, and the server reads `authRequired` with reason `expired`.
- [ ] A client sees each configured server as a customization and signs in to it.
- [ ] A machine that cannot reach the daemon still gets its server, with the log line.
- [ ] A call refused for sign-in waits only when its request names the open call. It goes on after the sign-in, or gets its 401 when the turn stops.
- [ ] The sdk, agent-acp and agent-claude suites pass, and `check-windows` passes.
