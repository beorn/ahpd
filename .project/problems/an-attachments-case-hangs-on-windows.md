---
title: An attachments case hangs on Windows
status: open
date: 2026-12-02
severity: minor
refs:
  - "[code://packages/computer/test/computer-attachments.test.ts#L96-L131](../../packages/computer/test/computer-attachments.test.ts#L96-L131) - `until` and `advanceUntil`, the waits every case shares"
  - "[code://packages/computer/test/computer-attachments.test.ts#L215](../../packages/computer/test/computer-attachments.test.ts#L215) - `room`, the host each case opens"
  - "[code://packages/computer/test/fixtures/docker.mjs](../../packages/computer/test/fixtures/docker.mjs) - the fake Docker CLI whose state file the cases read"
  - https://github.com/ahpio/ahpd/actions/runs/46862671354 - #590's run, `windows (2/4)`
  - https://github.com/ahpio/ahpd/actions/runs/46874557823 - #595's run, `windows (2/4)`
  - https://github.com/ahpio/ahpd/actions/runs/46879529967 - #598's run, `windows (2/4)`
---

## Symptom

On 2026-12-02 one case of `computer-attachments.test.ts` timed out at 20 000 ms in `check-windows`, on three PRs, a different case each time:

- #590, branch changes: "writes it into a dev container the same way".
- #595, a session tool at its limit: "takes back out only the paths it copied into a machine that stays".
- #598, a dev container's user state: "removes a disposable machine without taking its copies out first".

Every other case of the file passed in the same run, each in about a second. In a passing Windows run every case takes under 1.3 s and the file under 7 s. None of the three PRs changes the code these cases run but #598, which changes the dev container's link script and not a disposable machine. Linux has not shown it.

## Cause

Not known. A case that passes in a second and otherwise runs out its whole 20 s is waiting on something that never comes, rather than running slowly. Each case waits through `until`, on the fake Docker CLI's state file, and the disposable case also drives fake timers through `advanceUntil`. A state file read while the fake CLI is writing it, or a write lost to another process holding it on Windows, would leave the wait looking for a command that is never recorded. Likely, not proven: no run recorded what the case was waiting for.

## Impact

`check-windows` fails at random on PRs that do not touch the file, so a green PR needs another run.

## Workaround

Run the failed job again, or push the next commit.

## Fix

Planned in [container/20261202-2042-an-attachments-wait-names-its-state](../plans/container/20261202-2042-an-attachments-wait-names-its-state/plan.md): the waits end by the clock and name what they waited for, with what the scripted CLIs held. The cause gets its own fix once a run records it. The rename the second candidate named is built already in `docker.mjs`.
