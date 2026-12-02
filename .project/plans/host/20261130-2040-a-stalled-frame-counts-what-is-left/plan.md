---
title: A stalled frame counts what is left
domain: host
status: planned
priority: high
created: 2026-11-30
revalidated: 2026-11-30
refs:
  - https://github.com/ahpio/ahpd/issues/287#issuecomment-7283921627 - beorn's review of 2026-11-30, the #508 finding
  - "[code://packages/sdk/src/rpc.ts#L163-L205](../../../../packages/sdk/src/rpc.ts#L163-L205) - `drained`, `wrote` and `behind`"
  - plans/host/20261128-2009-a-large-snapshot-keeps-its-client/plan.md - the plan that built the oldest-frame rule
---

## Goal

A client that stops in the middle of a large frame is closed when the frames behind it pass the limit.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.
The facts were checked at `1eb903fb9`.

### Gaps

- `behind()` subtracts the whole oldest frame from what the socket holds. A client that read all but 1 byte of a 30 MB frame can hold 30 MB more than the limit.

## Answers

| What | Source | Task |
| --- | --- | --- |
| Fix every real finding of beorn's review before 0.16.0 | Softov, 2026-11-30: "All real ones before 0.16.0" | 01 |
| Subtract only the unsent part of the oldest frame | (defaulted: beorn's formula, which is the rule the plan named) | 01 |

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - behind-subtracts-the-unsent-part](task-01-behind-subtracts-the-unsent-part.md) | implemented | - |

## Risks and tradeoffs

- None known.

## Resume state

- **Done so far:** task 01 is built; see [implemented.md](implemented.md).
- **Next action:** every CI job on the fix's PR, then Softov's review.
- **Open questions:** none.
- **Watch out for:** nothing.

## Final verification checklist

- [ ] A client stalled 1 byte before the end of a large frame is closed once later frames pass the limit.
