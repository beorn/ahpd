---
title: A stopped ACP turn ends
domain: acp
status: active
priority: high
created: 2026-11-28
revalidated: 2026-11-28
requires:
  - plans/acp/20261128-2009-a-quiet-acp-server-ends-its-turn/plan.md
refs:
  - git://877b89012 - the last commit that holds the brief `a-stopped-acp-turn-ends-without-the-servers-answer.md`
  - "[code://packages/agent-acp/src/session.ts#L325-L350](../../../../packages/agent-acp/src/session.ts#L325-L350) - `abort`, which leaves the end of the turn to the prompt's answer"
  - https://agentclientprotocol.com/protocol/prompt-turn - ACP cancellation: the agent answers the prompt with the `cancelled` stop reason
---

## Goal

A person who stops an ACP turn sees it end within a bounded time, whatever the server does.
Today a server that never answers its prompt after `session/cancel` leaves the stopped turn open for ever.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.
The facts were checked at `877b89012` and are in the brief at the `git://` ref.

## Answers

| What | Source | Task |
| --- | --- | --- |
| After a stop, agent-acp waits `stopGraceMs` for the answer, then ends the turn as cancelled itself | Softov, 2026-11-28, asked for briefs 1 to 13 "fresh here" | 01 |
| `stopGraceMs` is 10000 by default | (defaulted: long enough for a server that stops its tools first) | 01 |
| An answer that comes after that end is dropped | (defaulted: its turn is over) | 01 |

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - a-stop-ends-after-its-grace](task-01-a-stop-ends-after-its-grace.md) | done | - |

## Risks and tradeoffs

- A server that is slow to stop its tools has its late answer dropped. - The grace is an option.

## Resume state

- **Done so far:** task 01, on 2026-11-28. [implemented.md](implemented.md) holds the checks.
- **Next action:** the PR, and Softov's review.
- **Open questions:** none.
- **Watch out for:** the quiet plan arms clocks in the same files; cancel every clock when the stop ends the turn.

## Final verification checklist

- [ ] A stopped turn ends within the grace on a server that never answers.
- [ ] The agent-acp suite passes, and `check-windows` passes.
