---
title: A quiet case gives the opening 2 s
domain: acp
status: planned
priority: high
created: 2026-11-30
revalidated: 2026-11-30
refs:
  - git://8e23a22a6 - the last commit that holds the problem `a-quiet-session-new-case-fails-on-initialize-on-windows.md`, with its sighting
  - "[code://packages/agent-acp/test/agent-acp-quiet.test.ts#L72-L82](../../../../packages/agent-acp/test/agent-acp-quiet.test.ts#L72-L82) - the session/new case and the prompt case, each with `openingQuietMs: 300`"
  - "[code://packages/agent-acp/test/agent-acp-quiet.test.ts#L66-L70](../../../../packages/agent-acp/test/agent-acp-quiet.test.ts#L66-L70) - the initialize case, which keeps 300 ms because no earlier call must answer"
---

## Goal

The quiet cases whose silent call comes after `initialize` pass on a busy Windows runner.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.
The facts were checked at `8e23a22a6`.

### Gaps

- `openingQuietMs` bounds `initialize`, `session/new` and a prompt before its first output.
- The session/new case and the prompt case set it to 300 ms, so `initialize` must answer in 300 ms.
- On 2026-11-30 at `ec8d1b2b0`, `initialize` took 301 ms on a Windows runner, and the session/new case failed on `initialize`.

## Answers

| What | Source | Task |
| --- | --- | --- |
| The session/new case sets `openingQuietMs` to 2 s, and keeps the silence on `session/new` | Softov, 2026-11-30: "A 2 s bound" | 01 |
| The prompt case sets 2 s too, because `initialize` and `session/new` must answer before its prompt | (defaulted: the same race, in the same file) | 01 |
| The initialize case keeps 300 ms | (defaulted: no earlier call must answer in it) | - |

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - the-opening-has-2-s](task-01-the-opening-has-2-s.md) | implemented | - |

## Risks and tradeoffs

- The two cases wait 2 s for the silence instead of 0.3 s. - A runner slower than 2 s for one answer fails them again.

## Resume state

- **Done so far:** task 01 is built; see [implemented.md](implemented.md).
- **Next action:** `check-windows` on the PR, then Softov's review.
- **Open questions:** none.
- **Watch out for:** `failure` waits 5 s, which must stay longer than the bound.

## Final verification checklist

- [ ] `check-windows` passes on the fix's PR.
