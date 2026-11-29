---
title: A lapsed MCP server asks for input
created: 2026-11-29
refs:
  - git://bae7f6087 - the ahpd main the facts were checked at
  - git://877b89012 - the 401 check: the Claude CLI moves a server to `needs-auth` after a refused call, and the call is complete
  - "[code://packages/sdk/src/host/catalogue.ts](../../packages/sdk/src/host/catalogue.ts) - `inputNeededOf`, which builds a session's `inputNeeded` from its chat state"
  - "[code://.project/plans/claude/20261128-2009-an-mcp-sign-in-follows-its-token/task-04-a-refused-call-reads-the-status.md](../../.project/plans/claude/20261128-2009-an-mcp-sign-in-follows-its-token/task-04-a-refused-call-reads-the-status.md) - the task whose steps 2 and 3 were cut"
  - https://github.com/microsoft/vscode/blob/6d819674258f/src/vs/platform/agentHost/node/copilot/copilotAgentSession.ts#L7008-L7060 - VS Code raises `chat/toolCallAuthRequired` for each MCP call its harness holds open on a sign-in
---

# A lapsed MCP server asks for input

An MCP server can ask for sign-in again during a turn.
Softov wants the session to show then that it needs input, as AHP 1.1.0 says a host SHOULD.
Task 04 of the MCP sign-in plan cut this without asking him, and he asked for a brief on a way to do it.

## What others do

- VS Code at `6d819674258f`: the Copilot SDK asks the host for an MCP token while the tool call that needs it is still open. The host dispatches `chat/toolCallAuthRequired` for each open call of that server, and the session needs input until a token arrives.
- VS Code raises it only for a call that its harness holds open on the sign-in. It raises nothing for a server whose call has already failed.

## What ahpd has today

- `inputNeededOf` builds a session's `inputNeeded` from its chat state, and the host drops a backend's own `session/inputNeededSet`.
- AHP 1.1.0's `toolAuthentication` kind needs a tool call in the `auth-required` state.
- The Claude CLI ends a call that a server refuses with 401, and then moves the server to `needs-auth`. So no call is open when ahpd learns of the lapse.
- An ACP agent's MCP calls run inside the agent. ahpd sees no call to hold.

## Who writes

- `packages/sdk/src/host/catalogue.ts` and `packages/agent-claude/src/session/servers.ts`: the MCP sign-in plan, merged as #513, and its task 05 on its own branch.

## The change

- A backend that holds an MCP call open on a sign-in dispatches `chat/toolCallAuthRequired` for it, as VS Code does. The session then needs input through the existing `toolAuthentication` kind.
- agent-claude cannot hold a call open, because the Claude CLI completes it. It keeps the server's `authRequired` state, as #513 built.

## Open points

- Whether the Claude CLI can be asked to hold a call on a 401 instead of completing it. Not checked.
- Whether any ACP agent ahpd runs asks its client for an MCP token while a call is open. Not checked.
