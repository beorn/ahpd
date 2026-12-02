---
title: The other mocks wait for their prompts
status: implemented
depends: []
layer: "test"
refs:
  - "[code://packages/agent-claude/test/agent-claude-tools-before-turn.test.ts](../../../../packages/agent-claude/test/agent-claude-tools-before-turn.test.ts) - a mock and its cases"
  - "[code://packages/agent-claude/test/agent-claude-late-steer.test.ts](../../../../packages/agent-claude/test/agent-claude-late-steer.test.ts) - a mock and its cases"
  - "[code://packages/agent-claude/test/agent-claude-model-refusal.test.ts](../../../../packages/agent-claude/test/agent-claude-model-refusal.test.ts) - a mock and its cases"
  - "[code://packages/agent-claude/test/agent-claude-prompt-after-restart.test.ts](../../../../packages/agent-claude/test/agent-claude-prompt-after-restart.test.ts) - a mock and its cases"
---

## Objective

The four other mocks wait for their prompts as task 01 does.

## Files

- `UPDATE: packages/agent-claude/test/agent-claude-tools-before-turn.test.ts` - the reader, and each check of a prompt.
- `UPDATE: packages/agent-claude/test/agent-claude-late-steer.test.ts` - the reader, and each check of a prompt.
- `UPDATE: packages/agent-claude/test/agent-claude-model-refusal.test.ts` - the reader, and each check of a prompt.
- `UPDATE: packages/agent-claude/test/agent-claude-prompt-after-restart.test.ts` - the reader, and each check of a prompt.

## Steps

1. Make each reader keep the array of the case that started its query.
2. Wrap each check of a prompt in `vi.waitFor`.
3. Keep `settle` for each check that a prompt has not come yet.
4. Run each of the four files through the test queue.

## Validation

- The four files pass through the test queue.
- `check` and `check-windows` pass on the PR.

## Resume

- Built on 2026-11-30: see [implemented.md](implemented.md).
- The four files pass through the test queue.
