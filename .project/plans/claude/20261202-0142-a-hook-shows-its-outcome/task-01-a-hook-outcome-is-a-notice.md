---
title: A hook outcome is a notice
status: todo
depends: []
layer: "agent-claude"
refs:
  - "[code://packages/agent-claude/src/session/query.ts#L1139-L1368](../../../../packages/agent-claude/src/session/query.ts#L1139-L1368) - the system messages read"
  - "[code://packages/agent-claude/src/session/stream.ts#L208-L213](../../../../packages/agent-claude/src/session/stream.ts#L208-L213) - a system notification part"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/copilot/copilotHookNotices.ts - the words to copy
---

## Objective

The Claude backend sends VS Code's hook notice for a hook that failed, a prompt a hook blocked, and a hook's warning.

## Files

- `CREATE: packages/agent-claude/src/session/hooknotices.ts` - the notice for each outcome, in VS Code's words.
- `UPDATE: packages/agent-claude/src/session/query.ts:1139-1368` - read `hook_response` and `informational`, and set `includeHookEvents: true`.
- `UPDATE: packages/agent-claude/test/` - the system message suite; find it with `rg -ln "api_retry|compact_boundary" packages/agent-claude/test`.
- `UPDATE: test/support/claude-sdk.ts` - the fake SDK sends hook messages.

## Steps

1. Run a real CLI with three hooks: one blocks a prompt, one exits 1, one writes `systemMessage`.
2. Write down which messages each one sends, and with which fields.
3. If a blocked prompt or a warning reaches no message ahpd can read, stop and ask Softov with the findings.
4. Map a `hook_response` with `outcome: 'error'` to `failed`, severity `warning`.
5. Map the blocked prompt's message to `blocked`, severity `error`, in the turn of that prompt.
6. Map the warning's message to `warned`, severity `warning`.
7. Skip any hook whose name ends with `:Callback`.
8. Write the text as VS Code's Copilot notices, with Claude's event name.
9. Send a subagent's notice to the subagent's chat.

## Validation

- Fake SDK cases: one per outcome, with the `_meta` `kind`, `severity` and `hook` fields.
- A failed `UserPromptSubmit:Callback` hook gives no notice.
- The real run's findings are in this task's *Resume*.

## Resume

