---
title: A test has twenty seconds on every system
status: accepted
date: 2026-12-01
supersedes: decisions/on-windows-a-test-has-twenty-seconds.md
refs:
  - "[code://vitest.config.ts#L37](../../vitest.config.ts#L37) - `testTimeout`, the suite's limit per case"
  - "[code://tools/wait.ts#L10](../../tools/wait.ts#L10) - `WAIT_MS`, the limit of a wait and of a test's own git call"
  - git://e380fa397 - the last commit that holds the superseded decision
---

## Context

Linux kept the default five seconds per case so that a case that grows slow is caught where it is cheap to see.
On 2026-12-01, a `git init` in an empty folder took more than 4 s on a Linux runner.
It failed a case that PR #551 did not touch, in run 46541731154.
A stalled runner fails any wait under the 4 s `WAIT_MS`, and a rerun is not a fix.
Windows already had the same kind of failure, and twenty seconds ended it there.

## Decision

A test case has twenty seconds, and a wait fifteen, on every system.
The limits are set once, in `vitest.config.ts` and `tools/wait.ts`, with no branch per platform.
Source: Softov, 2026-12-01, asked "How should the fix for the test `git init` timeout raise the Linux limits?": "Linux matches Windows".

## Consequences

A slow case on a busy Linux runner passes, as it does on Windows.
A case that hangs fails after twenty seconds rather than five, so a broken suite takes longer to end.
A case that grows slow is no longer caught early on Linux. Passing cases run no slower.

## Options

- **Linux at ten seconds per case and eight per wait.** Lost: the numbers are a guess, and a longer stall fails again.
- **A longer limit on a test's own git calls only.** Lost: the call blocks the event loop. The case then fails as a timeout of the whole case, which names no call.
- **Wait for a second failure.** Lost: CI keeps failing at random meanwhile.
