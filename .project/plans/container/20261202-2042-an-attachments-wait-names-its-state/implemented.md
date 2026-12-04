---
title: An attachments wait names its state - implemented
date: 2026-12-02
refs:
  - git://147eb0db7cbdd4db07c9bae233891410fc9521f1
  - "[code://packages/computer/test/computer-attachments.test.ts](../../../../packages/computer/test/computer-attachments.test.ts)"
---

A wait in the attachments cases now fails by the clock, inside the case's own budget.
Its error says what it waited for and what the scripted CLIs held at that moment.
The next Windows sighting can then name the cause.

## What was built

- [`code://packages/computer/test/computer-attachments.test.ts`](../../../../packages/computer/test/computer-attachments.test.ts) - each `until` and `advanceUntil` ends by the real clock at `WAIT_MS`, not by a count of tries.
- The same file - a failed wait names its condition.
- The account holds the last calls, the machines, the count of commands, and the state file's lock with its age.

## Verified

- A wait forced to fail locally ended at 16 s with the account.
- The attachments cases pass on Windows in under 1.3 s each.
- The PR body states no test counts.

## Departures from the plan

- None.

## Left for later

- The cause of the hang gets its own fix once a Windows run records it - see [deferred.md](deferred.md).
