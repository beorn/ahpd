---
title: A scratch folder case reads the folder still there on Windows
status: open
date: 2026-11-28
severity: minor
refs:
  - "[code://packages/sdk/test/host-files.test.ts#L138-L148](../../packages/sdk/test/host-files.test.ts#L138-L148) - the case, which checks the folder is gone right after `disposeSession` answers"
  - https://github.com/ahpio/ahpd/actions/runs/46203164618/job/141159738546 - the run on PR #505 where it failed
---

## Symptom

`host-files.test.ts` "works one that names none in a scratch folder of its own, removed with it, when the daemon says scratch" failed once on `windows (1/4)` for PR #505: `expected true to be false` at the check that the scratch folder is gone after `disposeSession`.
The same case passed on the same shard for PRs #506, #509, #511 and #512, which run the same code there.
It also failed on main on 2026-11-23, in run 45180478336, `windows (1/4)`.

## Cause

Unknown. A likely one: on Windows the folder's removal ends after `disposeSession` answers, as when a process still holds a file in it for a moment.

## Impact

`check-windows` goes red at random on a PR that does not touch the case, and blocks its merge.

## Workaround

A rerun of the failed job, on Softov's word.

## Fix

Planned as [host/20261201-2240-a-scratch-folder-goes-on-windows](../plans/host/20261201-2240-a-scratch-folder-goes-on-windows/plan.md): the removal tries again on Windows. This file goes after 14 days with no failure once the plan is merged, on Softov's word of 2026-12-01.
