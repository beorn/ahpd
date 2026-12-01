---
title: A Windows reap names what it left - implemented
date: 2026-11-29
refs:
  - git://5f61b2ed6 - the last commit before this record
  - "[code://tools/test-reap.ts](../../../../tools/test-reap.ts) - the Windows limit, the listed row and the line"
  - "[code://tools/test-reap.test.ts](../../../../tools/test-reap.test.ts) - the case for the line's words"
---

On Windows, the cleanup now gives a stopped tree 15 s to go.
A line about a process it still lists names the process's image, its command line cut to 200 characters, and how long it has run.
Linux and macOS keep the 5 s wait and their own line.

## What was built

- [`code://tools/test-reap.ts`](../../../../tools/test-reap.ts) - `WINDOWS_GONE_MS` at 15 s, `Listed.name` and `Listed.commandLine`, `leftLine`, and the Windows stop loop that uses them.
- [`code://tools/test-reap.test.ts`](../../../../tools/test-reap.test.ts) - the case `names the image, command line and run time of a process left on Windows`.

## Verified

- `tools/test-reap.test.ts`: 5 passed and 0 failed, including the new case.
- On the old `tools/test-reap.ts`, the new case fails and the other 4 pass.
- `tools/`: 2 files and 12 tests passed through the shared test queue.
- `pnpm typecheck` passes.

## Departures from the plan

- none.

## Left for later

- `check-windows` has not run on the fix's PR.
- `check-windows` has not run on #526 after the fix reaches main.
