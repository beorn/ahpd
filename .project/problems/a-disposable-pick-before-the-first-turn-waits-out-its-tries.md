---
title: A disposable pick before the first turn waits out its tries
status: open
date: 2026-12-02
severity: minor
refs:
  - "[code://packages/computer/test/computer-disposable.test.ts#L372-L420](../../packages/computer/test/computer-disposable.test.ts#L372-L420) - \"makes the machine when a disposable profile is picked before the first turn\""
  - "[code://packages/computer/test/computer-disposable.test.ts#L120-L130](../../packages/computer/test/computer-disposable.test.ts#L120-L130) - `until`, 1000 tries of a real 5 ms wait"
  - git://7d7140c21 - the last commit that holds `a-disposable-machine-case-fails-at-random.md`, two other cases of the same file
---

## Symptom

| Case | Run | What it said |
| --- | --- | --- |
| makes the machine when a disposable profile is picked before the first turn | 46778820603, `windows (3/4)`, main at `8e5077387` | `still waiting after 1000 tries` at line 396 |

The run is main's CI after the merge of #569, which changes only `.github/workflows/edge.yml` and `docs/updates/v0_17.md`.

## Cause

Unknown.
The wait at line 396 reads the fake docker's state until it holds one machine.
A subprocess of the fake CLI makes the machine, after the first send starts the session again.
The budget is 1000 tries of a real 5 ms timer: 5 s on Linux, and more on Windows, whose timers are coarser.
A slow Windows runner may take longer than that to start the subprocess.

## Impact

`check-windows` fails at random on main and on any PR, and the merges after it wait.

## Workaround

None. Running the job again is not a fix.

## Fix

None chosen. A bound by time, as `pausedRun` in agent-cofold now has, would say whether the machine comes late or never.
