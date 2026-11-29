---
title: An ACP agent shows its own work
domain: acp
status: planned
priority: medium
created: 2026-11-28
revalidated: 2026-11-28
requires:
  - plans/acp/20261128-2009-a-stopped-acp-turn-ends/plan.md
refs:
  - git://877b89012 - the last commit that holds the brief `an-acp-agent-shows-the-work-it-starts-itself.md`
  - "[code://packages/agent-acp/src/session/handlers.ts#L353-L374](../../../../packages/agent-acp/src/session/handlers.ts#L353-L374) - `heard`, which drops an update outside every turn"
  - "[code://packages/agent-claude/src/session/parts.ts#L297-L330](../../../../packages/agent-claude/src/session/parts.ts#L297-L330) - `openTurn`, the sibling that opens a turn nobody opened"
  - npm://@microsoft/agent-host-protocol@1.1.0 - `MessageKind.Agent`
  - npm://@agentclientprotocol/sdk@1.8.0 - the v2 draft `state_update` with `running` and `idle`
---

## Goal

A person sees the work an ACP agent starts on its own, such as a run its schedule started.
Today every update outside a turn is dropped with no log line.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.
The facts were checked at `877b89012` and are in the brief at the `git://` ref.

## Answers

| What | Source | Task |
| --- | --- | --- |
| An update outside every turn, while no load replays, opens a turn with origin `agent` | Softov, 2026-11-28, chose "Quiet ends it" | 01 |
| The turn ends after `ownTurnQuietMs` with no update, or when the next prompt starts | Softov, 2026-11-28, chose "Quiet ends it" | 01 |
| `ownTurnQuietMs` is 30000 by default | (defaulted: the order of a pause between two tool calls) | 01 |
| An ACP v2 `state_update` with `idle` ends it at once | Softov, 2026-11-28, chose "Quiet ends it" | 01 |
| A person's turn that starts during a turn the backend started itself ends that turn as complete first, in the host, and it stays in the chat's history | Softov, 2026-11-28, chose "End it, keep it in the chat" | 01 |

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - an-update-outside-a-turn-opens-one](task-01-an-update-outside-a-turn-opens-one.md) | done | - |

## Risks and tradeoffs

- A slow agent's work may show as two turns. - The quiet time is an option.

## Resume state

- **Done so far:** task 01, on 2026-11-28. [implemented.md](implemented.md) holds the checks.
- **Next action:** the PR, and Softov's review.
- **Open questions:** none.
- **Watch out for:** the quiet and stop plans arm clocks in the same files. An own turn has no prompt, so only its quiet clock runs.

## Final verification checklist

- [ ] An agent's own work shows as a turn and ends.
- [ ] The agent-acp suite passes, and `check-windows` passes.
