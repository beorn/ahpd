---
title: Claude asks in the tool's words
status: done
depends: [task-01-a-host-tool-carries-its-display.md]
layer: "agent-claude"
refs:
  - "[code://packages/agent-claude/src/session/asking.ts#L300-L335](../../../../packages/agent-claude/src/session/asking.ts#L300-L335) - the question"
  - "[code://packages/agent-claude/src/session/clienttools.ts#L335](../../../../packages/agent-claude/src/session/clienttools.ts#L335) - `hostToolOf`, which finds the bound tool"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/claude/claudeCanUseTool.ts#L152-L163 - VS Code's mapping
---

## Objective

Claude's question about a host tool uses the tool's display, as VS Code's Claude agent does.

## Files

- `UPDATE: packages/agent-claude/src/session/asking.ts:300-335` - read `hostToolOf(toolName)?.display?.(input)`, and use its title, message and hide flag.
- `CREATE: packages/agent-claude/test/agent-claude-host-tool-question.test.ts` - a host tool with a display, with the hide flag, and with none.

## Steps

1. Read the display once per question, from the bound host tool.
2. Use `confirmationTitle` for the call's `confirmationTitle`, else Claude's table.
3. Use `confirmationMessage` for the call's `invocationMessage`, else Claude's table.
4. Leave `toolInput` out when `hideConfirmationInput` is true.
5. Write the cases with the fake SDK.

## Validation

- `agent-claude-host-tool-question.test.ts`: the `chat/toolCallReady` carries the tool's title and sentence, and no input when hidden.
- `agent-claude-host-tool-question.test.ts`: a tool with no display gets "Allow tool from host?" as today.
- Run the agent-claude suite through the test queue. It passes.

## Resume

- `asking.ts` reads `hostToolOf(toolName)?.display?.(input)` once per question, then uses its `confirmationTitle`, `confirmationMessage` and `hideConfirmationInput`, falling back to Claude's tables.
- New test `agent-claude-host-tool-question.test.ts`: a tool with a display, one with the hide flag, and one with none.
- `node tools/test-run.mjs packages/agent-claude/test/agent-claude-host-tool-question.test.ts` passes (3 tests); `pnpm exec tsc -p tsconfig.json --noEmit` passes.
