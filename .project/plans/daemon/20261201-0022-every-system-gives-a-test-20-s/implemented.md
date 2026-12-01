---
title: Every system gives a test 20 s - implemented
date: 2026-12-01
refs:
  - git://6d4ba9637
  - "[code://vitest.config.ts#L28-L39](../../../../vitest.config.ts#L28-L39)"
  - "[code://tools/wait.ts#L1-L11](../../../../tools/wait.ts#L1-L11)"
---

A test case has twenty seconds and a wait fifteen on every system, with no branch per platform. A stalled Linux runner no longer fails a case at five seconds, and the two limits say why they cover every system.

## What was built

- [`code://vitest.config.ts`](../../../../vitest.config.ts) - `testTimeout: 20_000` with no platform branch, and a comment that names the workload and the decision.
- [`code://tools/wait.ts`](../../../../tools/wait.ts) - `WAIT_MS = 15_000` with no platform branch, and a comment saying one limit holds on every system.

## Verified

- `tools/test-run.test.ts`, 9 tests passed, through the queue.
- `packages/sdk/test/host-tools.test.ts`, 109 tests passed, through the queue.
- `pnpm typecheck` passed under the typecheck lock.
- `rg -n "win32" vitest.config.ts tools/wait.ts` finds only `IMPORT_CASE_MS`.

## Departures from the plan

- none.

## Left for later

- Every CI job passing on the PR, the second final checklist item, needs the PR and was not run here.
