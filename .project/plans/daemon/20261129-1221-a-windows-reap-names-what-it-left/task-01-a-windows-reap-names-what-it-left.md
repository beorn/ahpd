---
title: A Windows reap names what it left
status: implemented
depends: []
layer: "tools"
refs:
  - "[code://tools/test-reap.ts#L113-L165](../../../../tools/test-reap.ts#L113-L165) - the Windows listing, roots and stop loop"
  - "[code://tools/test-reap.ts#L34-L35](../../../../tools/test-reap.ts#L34-L35) - `GONE_MS`"
  - "[code://tools/test-reap.test.ts#L128-L153](../../../../tools/test-reap.test.ts#L128-L153) - the case that failed on #526"
---

## Objective

On Windows the cleanup waits up to 15 s for a stopped tree to go.
A line about a process left running names what that process is.

## Files

- `UPDATE: tools/test-reap.ts:34-35` - a Windows limit of 15 s beside `GONE_MS`, which stays 5 s for Linux and macOS.
- `UPDATE: tools/test-reap.ts:113-165` - `listedOnWindows` also reads each process's `Name` and `CommandLine`, and `stopTreeOnWindows` uses the Windows limit and names the process in its line.
- `UPDATE: tools/test-reap.test.ts` - a case for the Windows line's words, from a stub listing, that runs on every platform.

## Steps

1. Add the Windows limit of 15 s, with a comment on why Windows waits longer.
2. Read `Name` and `CommandLine` in the CIM script, as one tab-separated row per process.
3. Keep the listing's own PowerShell out of the rows, as today.
4. Use the Windows limit in `stopTreeOnWindows`.
5. Name the left process's image, command line cut to 200 characters, and run time in its line.
6. Put the line's words in a function of one listed row, so a test calls it on any platform.
7. Add the case for the line's words.
8. Run `tools/` through the test queue.

## Validation

- `test-reap.test.ts`: the line for a stub row names its image, its cut command line and its run time.
- `tools/` passes through the test queue.
- `check-windows` passes on the PR.

## Resume

Implemented 2026-11-29 in session `0a53c436`.

`WINDOWS_GONE_MS` is 15 s in `tools/test-reap.ts`; `GONE_MS` stays 5 s for Linux and macOS.
`listedOnWindows` reads `Name` and `CommandLine` as two more tab-separated fields.
`stopTreeOnWindows` uses the Windows limit.
`leftLine` names the pid, the image, the run time in whole seconds, and the command line cut to 200 code points.

The new case in `tools/test-reap.test.ts` names the image, command line and run time of a process left on Windows.
It calls `leftLine` with a stub row, so it runs on every platform.

Validation: `tools/test-reap.test.ts` passes 5 of 5.
The new case fails on the old code, with 1 failed and 4 passed.
`tools/` passes 2 files and 12 tests through the test queue, and `pnpm typecheck` passes.

`check-windows` has not run; this machine is Linux and the Windows path cannot run here.
