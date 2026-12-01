---
title: A second signal is not needed - implemented
date: 2026-11-30
refs:
  - "[code://tools/test-run.mjs](../../../../tools/test-run.mjs)"
  - "[code://tools/test-run.test.ts](../../../../tools/test-run.test.ts)"
---

One `SIGTERM`, as CI's `timeout` sends, now ends a test run whose vitest does not stop on it. The launcher waits ten seconds, then sends what a second signal sends. It reaps the run's processes, Docker objects and folder, and exits with vitest's code. A vitest that stops on the first signal still ends at once, as before.

## What was built

- [`code://tools/test-run.mjs`](../../../../tools/test-run.mjs) - on the first `SIGINT` or `SIGTERM`, `pass` arms an unref'd 10 s timer that calls `pass` again. The second call sends `SIGKILL` to vitest's group on POSIX and `taskkill /T /F` on Windows.
- [`code://tools/test-run.test.ts`](../../../../tools/test-run.test.ts) - the fixture can make vitest and its worker ignore `SIGTERM`. A new case checks that one `SIGTERM` ends the run ten seconds later by `SIGKILL`, reaps the detached grandchild, and removes the run's folder.

## Verified

- Through the test queue on Linux: `tools/test-run.test.ts`, 9 cases pass. The escalation case exits 12.1 s after the signal with status 137, and the existing `SIGTERM` case still exits in 2.3 s.
- `pnpm typecheck` passes.

## Departures from the plan

- The fixture's vitest ignores `SIGTERM` through a global setup that removes the listener its CLI installs, plus a listener in the worker. A listener added in the config alone would not do it: Vitest's own `SIGTERM` listener calls `process.exit()` whether or not anything else listens.
- The new case is POSIX-only, like the detached-grandchild case, because Windows has no group signal to send.

## Left for later

- none.
