---
title: A second signal is not needed
domain: daemon
status: planned
priority: low
created: 2026-11-30
revalidated: 2026-11-30
refs:
  - https://github.com/ahpio/ahpd/issues/287#issuecomment-7283921627 - beorn's review of 2026-11-30, the #515 finding
  - "[code://tools/test-run.mjs#L82-L99](../../../../tools/test-run.mjs#L82-L99) - the first signal goes to vitest's group, and only a second one kills it"
  - plans/daemon/20261129-0131-every-test-run-goes-through-one-launcher/plan.md - the plan that built the launcher
---

## Goal

A test run stopped by one `SIGTERM`, as CI's `timeout` sends, still ends and reaps, when vitest does not stop on it.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.
The facts were checked at `1eb903fb9`.

### Gaps

- The launcher kills vitest's group only on a second signal. One `SIGTERM` that vitest ignores leaves the run, and `reap(run)` never runs.

## Answers

| What | Source | Task |
| --- | --- | --- |
| Fix every real finding of beorn's review before 0.16.0 | Softov, 2026-11-30: "All real ones before 0.16.0" | 01 |
| The first signal arms a 10 s timer that does what a second signal does | (defaulted: the grace the stop of a turn uses) | 01 |

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - the-first-signal-escalates-after-10-s](task-01-the-first-signal-escalates-after-10-s.md) | implemented | - |

## Risks and tradeoffs

- A vitest that needs more than 10 s to end cleanly is killed. Its reap still runs.

## Resume state

- **Done so far:** task 01 is built; see [implemented.md](implemented.md).
- **Next action:** Softov's review.
- **Open questions:** none.
- **Watch out for:** Windows uses `taskkill`, not a group signal.

## Final verification checklist

- [ ] A vitest that ignores `SIGTERM` is killed 10 s after one `SIGTERM`, and the run is reaped.
