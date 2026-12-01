---
title: A case waits for its prompt - implemented
date: 2026-11-30
refs:
  - "[code://packages/agent-claude/test/attachments.test.ts](../../../../packages/agent-claude/test/attachments.test.ts)"
  - "[code://packages/agent-claude/test/agent-claude-tools-before-turn.test.ts](../../../../packages/agent-claude/test/agent-claude-tools-before-turn.test.ts)"
  - "[code://packages/agent-claude/test/agent-claude-late-steer.test.ts](../../../../packages/agent-claude/test/agent-claude-late-steer.test.ts)"
  - "[code://packages/agent-claude/test/agent-claude-model-refusal.test.ts](../../../../packages/agent-claude/test/agent-claude-model-refusal.test.ts)"
  - "[code://packages/agent-claude/test/agent-claude-prompt-after-restart.test.ts](../../../../packages/agent-claude/test/agent-claude-prompt-after-restart.test.ts)"
---

Each check of a prompt in the five agent-claude mocks waits for the prompt with `vi.waitFor`, up to 10 s. Each reader pushes to the array of its own case.

## What was built

- [`code://packages/agent-claude/test/attachments.test.ts`](../../../../packages/agent-claude/test/attachments.test.ts) - `heard`, which waits for the prompts a case expects, in every check of a prompt.
- [`code://packages/agent-claude/test/agent-claude-tools-before-turn.test.ts`](../../../../packages/agent-claude/test/agent-claude-tools-before-turn.test.ts) - four checks wait.
- [`code://packages/agent-claude/test/agent-claude-late-steer.test.ts`](../../../../packages/agent-claude/test/agent-claude-late-steer.test.ts) - six checks wait, and `lastSent` waits for the steering message.
- [`code://packages/agent-claude/test/agent-claude-model-refusal.test.ts`](../../../../packages/agent-claude/test/agent-claude-model-refusal.test.ts) - six checks wait, and the check of no prompt keeps its ticks.
- [`code://packages/agent-claude/test/agent-claude-prompt-after-restart.test.ts`](../../../../packages/agent-claude/test/agent-claude-prompt-after-restart.test.ts) - the case waits for the second CLI before it lets it read, and the other case waits for the old reader to end.

## Verified

- Through the test queue on Linux: attachments 10 cases, tools-before-turn 4, late-steer 15, model-refusal 3, prompt-after-restart 2.
- With a 50 ms delay in the attachments reader before each prompt, the 10 attachments cases pass. The delay was removed after the run.
- `pnpm typecheck` passes.

## Departures from the plan

- `agent-claude-prompt-after-restart.test.ts` keeps its reader. Each query already reads into its own `got`, so no prompt can reach the next case.

## Left for later

- `answerAll` in `agent-claude-tools-before-turn.test.ts` still answers the CLI's calls over a count of ticks. A call that comes after it is not answered, and the check of its prompt then fails after 10 s.
