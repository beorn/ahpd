---
title: A changewords commit case times out on Windows
status: open
date: 2026-11-28
severity: minor
refs:
  - "[code://packages/sdk/test/changewords.test.ts#L358](../../packages/sdk/test/changewords.test.ts#L358) - the case"
  - https://github.com/ahpio/ahpd/pull/515 - the PR whose `windows (1/4)` it failed on
---

## Symptom

`changewords.test.ts` "commits under what the named model answered, on a session it then lets go of" timed out at 20000 ms on `windows (1/4)` for PR #515.
The same case passed on the same shard for the other PRs of 2026-11-28, and PR #515 changes only the test run's cleanup.

## Cause

Unknown. The case runs git and a session on a Windows runner, which is slow at times.

## Impact

`check-windows` goes red at random, and blocks a merge.

## Workaround

A rerun of the failed job, on Softov's word.

## Fix

- Find which step takes the time on Windows from the job's log, and bound or shorten it.
- Or give the case a longer timeout on Windows, if the work is slow and not stuck.
