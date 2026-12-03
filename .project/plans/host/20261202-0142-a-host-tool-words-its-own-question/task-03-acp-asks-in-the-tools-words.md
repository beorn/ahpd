---
title: ACP asks in the tool's words
status: todo
depends: [task-01-a-host-tool-carries-its-display.md]
layer: "agent-acp"
refs:
  - "[code://packages/agent-acp/src/session/handlers.ts#L684-L712](../../../../packages/agent-acp/src/session/handlers.ts#L684-L712) - the question, from `session/request_permission`"
  - "[code://packages/agent-acp/src/session/opening.ts#L305-L372](../../../../packages/agent-acp/src/session/opening.ts#L305-L372) - the host's tools reach the server as one HTTP MCP server"
---

## Objective

An ACP server's question about a host tool uses the tool's display.
The backend finds the host tool by the name the server reports for it.

## Files

- `UPDATE: packages/agent-acp/src/session/handlers.ts:684-712` - find the host tool behind `request.toolCall`, then use its display for the title, the message and the hide flag.
- `CREATE: packages/agent-acp/test/agent-acp-host-tool-question.test.ts` - a fake server asking about a host tool, with a display and without.

## Steps

1. Run Claude Code's ACP adapter and Codex on a host tool call, and record the `toolCall.name` and `title` each sends.
2. Stop and ask Softov when no field holds the host tool's name, or a known prefix of it.
3. Strip the recorded prefix to find the bound host tool by name.
4. Use the display's title, sentence and hide flag, else the server's title as today.
5. Write the cases with the names the first step recorded.

## Validation

- `agent-acp-host-tool-question.test.ts`: the question carries the tool's title and sentence.
- `agent-acp-host-tool-question.test.ts`: a tool the backend cannot match keeps the server's title.
- Run the agent-acp suite through the test queue. It passes.

## Resume

- Waits for step 1: a recording of real runs of Claude Code's ACP adapter and Codex on a host tool call. It names the `toolCall.name` and `title` each sends. Nothing built yet.
