---
title: A Windows shard ends on a vitest RPC timeout
status: open
date: 2026-11-30
severity: minor
blocks: []
refs:
  - git://ec8d1b2b0 - main at the sighting
  - "[code://.project/plans/container/20261113-0408-a-part-is-pulled-by-its-digest/implemented.md#L39](../plans/container/20261113-0408-a-part-is-pulled-by-its-digest/implemented.md#L39) - the same error on 2026-11-13, from synchronous runs that held the worker"
---

## Symptom

On 2026-11-30, `check-windows` on main failed in job `windows (4/4)` at `ec8d1b2b0`.
All 151 test files passed, and vitest reported one unhandled error, `[vitest-worker]: Timeout calling "onTaskUpdate"`.
The run exited 1 for that error.

## Cause

Unknown.
The error means a worker did not answer vitest's main process in time, which a worker does when a case holds its event loop.
On 2026-11-13 the cause was eleven synchronous script runs in one file.
The log does not name the file or the worker.

## Impact

`check-windows` fails at random on main and on any PR, with every case passing.

## Workaround

None.

## Findings

Checked on 2026-11-30 in the log of job 141582114752:

- birpc's default timeout is 60 s, so a task update had no answer for 60 s.
- The main process printed results with no gap longer than 21 s, so it was not blocked for 60 s.
- The longest case took 7.9 s, and each file's time matches the sum of its cases. No case or hook held a worker for 60 s.
- The shard's tests took 620 s, and shard 1's took 476 s in the same run. A busy runner is the likely cause, and it is not proven.

## Next

- On the next sighting, compare the job's test time and its files with this one (Softov, 2026-11-30: "Record it, catch the next one").
- Record each new sighting here with its run and job.
