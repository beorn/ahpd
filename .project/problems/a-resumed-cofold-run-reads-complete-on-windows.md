---
title: A resumed cofold run reads complete on Windows
status: open
date: 2026-12-01
severity: minor
refs:
  - "[code://packages/agent-cofold/test/agent-cofold-plugin.test.ts#L360-L438](../../packages/agent-cofold/test/agent-cofold-plugin.test.ts#L360-L438) - \"resumes a paused run and shows the open turn once to a client that subscribes after\""
---

## Symptom

| Case | Run | What it said |
| --- | --- | --- |
| resumes a paused run and shows the open turn once to a client that subscribes after | 46546600761, `windows (1/4)`, main at `21cb0cd61` | `expected 'complete' to be 'error'` at line 437, after 1594 ms |

The run is main's CI after the merge of #551, which changes only `packages/sdk/src/host/handshake.ts`. The same case passed on #551's own Windows job, and on main at `e380fa397`.

## Cause

Unknown.
The case abandons the first host while its run waits on an approval.
A second host over the same store then reads the run's last turn. The turn read back `complete` rather than the interrupted `error`. The first host is still in the same process, so it may have ended the turn before the second host read the store.

## Impact

A CI job on main fails at random, and the merges after it wait.

## Workaround

None. Running the job again is not a fix.

## Fix

None chosen. A next sighting, or a run of the case in a loop on Windows, would show whether the first host ends the turn.
