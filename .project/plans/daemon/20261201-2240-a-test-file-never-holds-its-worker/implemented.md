---
title: A test file never holds its worker - implemented
date: 2026-12-01
refs:
  - git://b049fd13e - main when the build started
  - "[code://scripts/install/test/install-ps1.test.ts](../../../../scripts/install/test/install-ps1.test.ts)"
  - "[code://tools/test-held.ts](../../../../tools/test-held.ts)"
  - "[code://tools/test-held.test.ts](../../../../tools/test-held.test.ts)"
  - "[code://vitest.config.ts](../../../../vitest.config.ts)"
---

No test file holds its vitest worker for more than 30 s without the run naming the file and the time. The install cases run `pwsh` as async children, so their worker answers vitest while a run lasts. A setup file measures the longest gap between real timer ticks in every test file and fails a file whose gap passes 30 s.

## What was built

- [`code://scripts/install/test/install-ps1.test.ts`](../../../../scripts/install/test/install-ps1.test.ts) - `pwsh` is one async helper over `execFile` that answers the code, stdout and stderr. `run`, `runFile`, `userPath`, both lifecycle hooks and every case await it. `pwshFolder` stays synchronous at module load.
- [`code://tools/test-held.ts`](../../../../tools/test-held.ts) - `longestGap` answers the longest space between two tick times. A 250 ms timer starts in `beforeAll`, and `afterAll` throws when the longest gap passes `HELD_LIMIT_MS`, naming the file and the time.
- [`code://tools/test-held.test.ts`](../../../../tools/test-held.test.ts) - five cases over `longestGap`, with gaps above, at and below the limit.
- [`code://vitest.config.ts`](../../../../vitest.config.ts) - `setupFiles` names `tools/test-held.ts`.

## Verified

- `scripts/install/test/install-ps1.test.ts` through the queue: 24 skipped, because this machine has no `pwsh`.
- `tools/test-held.test.ts` through the queue: 5 passed.
- `packages/sdk/test/host-files.test.ts` through the queue: 60 passed.
- `packages/agent-cofold/test/agent-cofold-plugin.test.ts` through the queue: 10 passed.
- `packages/server/test/keepawake.test.ts` through the queue: 6 passed, every case under `vi.useFakeTimers()`.
- A temporary file that held its worker for 31 s failed with `test-held: tools/tmp-held-manual.test.ts held its worker for 31.0 s, over the 30 s limit`. The file was removed after the run.
- `pnpm typecheck` under the lock: passed.

## Departures from the plan

- Task 01 makes `beforeAll` and `afterAll` await the helper too. `afterAll` had one `spawnSync` outside a case, and no case changed beyond the await.
- Task 01's helper answers the exit code that `spawnSync` called `status`, so the syntax case reads `result.code`.
- Task 02 keeps `process.hrtime.bigint` and `setInterval` from module load. Vitest's fake timers replace both on the global object and on the timers module, so a function taken before they do is the real one.
- `pnpm typecheck` passes, but `tsconfig.json` does not include `tools/`, so it does not check `tools/test-held.ts`. The other `tools/` sources sit outside it in the same way.

## Left for later

- `check` and `check-windows` on the PR, which need a pushed branch. The runs above check the other three items of the plan's *Final verification checklist*.
