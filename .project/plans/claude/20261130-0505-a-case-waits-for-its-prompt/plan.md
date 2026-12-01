---
title: A case waits for its prompt
domain: claude
status: planned
priority: high
created: 2026-11-30
revalidated: 2026-11-30
refs:
  - git://deeb58eac - the last commit that holds the problem `an-attachments-case-reads-the-prompt-of-the-case-before.md`, with its sighting
  - "[code://packages/agent-claude/test/attachments.test.ts#L78-L80](../../../../packages/agent-claude/test/attachments.test.ts#L78-L80) - `settle`, a wait of 30 timer ticks"
  - "[code://packages/agent-claude/test/attachments.test.ts#L52](../../../../packages/agent-claude/test/attachments.test.ts#L52) - the reader pushes to `sdk.said` as it is when the prompt comes"
  - "[code://packages/agent-claude/test/agent-claude-tools-before-turn.test.ts#L57](../../../../packages/agent-claude/test/agent-claude-tools-before-turn.test.ts#L57) - a reader of the same shape"
  - "[code://packages/agent-claude/test/agent-claude-late-steer.test.ts#L82](../../../../packages/agent-claude/test/agent-claude-late-steer.test.ts#L82) - a reader of the same shape"
  - "[code://packages/agent-claude/test/agent-claude-model-refusal.test.ts#L56](../../../../packages/agent-claude/test/agent-claude-model-refusal.test.ts#L56) - a reader of the same shape"
  - "[code://packages/agent-claude/test/agent-claude-prompt-after-restart.test.ts#L55](../../../../packages/agent-claude/test/agent-claude-prompt-after-restart.test.ts#L55) - a reader of the same shape"
---

## Goal

An agent-claude case that checks a prompt passes on a busy runner, and a late prompt never reaches the next case.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.
The facts were checked at `deeb58eac`.

### Gaps

- Five mocks read the CLI's prompts into a shared array, and `reset` puts a new array there for each case.
- Each case waits 30 timer ticks, then checks the array.
- On 2026-11-30 at `33a338782`, an attachments case read its files for longer than 30 ticks on Linux.
- That case read no prompt, and its prompt reached the next case's array.

## Answers

| What | Source | Task |
| --- | --- | --- |
| A check of a prompt waits for it with `vi.waitFor`, not a count of ticks | Softov, 2026-11-30: "Wait for the prompt" | 01, 02 |
| A reader pushes to the array of the case that started it | Softov, 2026-11-30: "Wait for the prompt" | 01, 02 |
| The fix covers all five mocks | Softov, 2026-11-30: "All five files" | 01, 02 |
| A check that a prompt has not come yet keeps its count of ticks | (defaulted: a wait for an absence has no condition to meet) | 01, 02 |

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - the-attachments-cases-wait](task-01-the-attachments-cases-wait.md) | implemented | - |
| [02 - the-other-mocks-wait](task-02-the-other-mocks-wait.md) | implemented | - |

## Risks and tradeoffs

- A check of an absence still counts ticks. - On a slow runner it can pass when it should fail, never the reverse.

## Resume state

- **Done so far:** tasks 01 and 02 are built; see [implemented.md](implemented.md).
- **Next action:** `check` and `check-windows` on the PR, then Softov's review.
- **Open questions:** none.
- **Watch out for:** a case that sends a second prompt must wait for the first before it sends.

## Final verification checklist

- [ ] The five files pass through the test queue.
- [ ] `check` and `check-windows` pass on the fix's PR.
