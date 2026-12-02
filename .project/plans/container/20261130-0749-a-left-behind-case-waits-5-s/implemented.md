---
title: A left-behind case waits 5 s - implemented
date: 2026-11-30
refs:
  - "[code://packages/computer/test/computer-disposable.test.ts](../../../../packages/computer/test/computer-disposable.test.ts)"
---

The three waits that used 400 tries in `computer-disposable.test.ts` use the default of 1000 tries, 5 s. The other 38 waits of the file use it too.

## What was built

- [`code://packages/computer/test/computer-disposable.test.ts`](../../../../packages/computer/test/computer-disposable.test.ts) - the three `until` calls without the `400` argument.

## Verified

- `computer-disposable.test.ts` passes through the test queue on Linux, 69 cases.

## Departures from the plan

- none.

## Left for later

- The case `adopts its own leftover whatever else is still loading` waits for any log line that holds `left-behind`. A checkout whose path holds that word ends the wait at the first load line, and the case fails. This was seen in a worktree with that name, not in CI.
