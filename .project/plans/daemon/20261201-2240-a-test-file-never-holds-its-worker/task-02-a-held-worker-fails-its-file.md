---
title: A held worker fails its file
status: implemented
depends: [task-01-the-install-cases-run-pwsh-async.md]
layer: "tools"
refs:
  - "[code://vitest.config.ts#L24-L40](../../../../vitest.config.ts#L24-L40) - where `setupFiles` goes"
---

## Objective

A setup file measures the longest time that each test file held its worker. A file that held it for more than 30 s fails, and the error names the file and the time.

## Files

- `CREATE: tools/test-held.ts` - the setup file and the function that measures the longest gap.
- `CREATE: tools/test-held.test.ts` - cases for the measuring function.
- `UPDATE: vitest.config.ts:24-40` - `setupFiles` names `tools/test-held.ts`.

## Steps

1. Write a function that takes the times of timer ticks and answers the longest gap between two of them.
2. In `tools/test-held.ts`, start a 250 ms timer in `beforeAll` and record the time of each tick.
3. In `afterAll`, stop the timer and throw when the longest gap is more than 30 s.
4. Name the test file and the longest gap in the error.
5. Take the times from the real clock, so that `vi.useFakeTimers()` in a case does not stop the measure.
6. Add `tools/test-held.ts` to `setupFiles` in `vitest.config.ts`.
7. Test the measuring function with tick times that hold a gap above 30 s and with times that do not.

## Validation

- Run `tools/test-held.test.ts` through the queue. It passes.
- Run `packages/sdk/test/host-files.test.ts` and `packages/agent-cofold/test/agent-cofold-plugin.test.ts` through the queue. Both pass with the setup file.
- Run a file that uses `vi.useFakeTimers()`, such as one found with `rg -l useFakeTimers packages`, through the queue. It passes.
- Run `pnpm typecheck` under the lock. It passes.

## Resume

`tools/test-held.ts` exports `longestGap` and registers the 250 ms measure. `vitest.config.ts` names it in `setupFiles`.
The measure keeps the real `setInterval` and `process.hrtime.bigint` from module load: Vitest's fake timers replace both on the global object and on the timers module.
`tools/test-held.test.ts` has five cases for `longestGap`, and all pass.
`packages/sdk/test/host-files.test.ts`, `packages/agent-cofold/test/agent-cofold-plugin.test.ts` and `packages/server/test/keepawake.test.ts` pass with the setup file; the last one runs every case under `vi.useFakeTimers()`.
A temporary file that held its worker for 31 s failed with `test-held: tools/tmp-held-manual.test.ts held its worker for 31.0 s, over the 30 s limit`.
`pnpm typecheck` passes.
The plan did not know that Vitest's fake timers replace the timers module's exports as well as the global ones. The measure takes its functions before that.

