---
title: An attachments case hangs on Windows
status: open
date: 2026-12-02
severity: minor
refs:
  - "[code://packages/computer/test/computer-attachments.test.ts#L96-L131](../../packages/computer/test/computer-attachments.test.ts#L96-L131) - `until` and `advanceUntil`, the waits every case shares"
  - "[code://packages/computer/test/computer-attachments.test.ts#L215](../../packages/computer/test/computer-attachments.test.ts#L215) - `room`, the host each case opens"
  - "[code://packages/computer/test/fixtures/docker.mjs](../../packages/computer/test/fixtures/docker.mjs) - the fake Docker CLI whose state file the cases read"
  - "[code://packages/computer/test/fixtures/lock.mjs](../../packages/computer/test/fixtures/lock.mjs) - `replaceFile`, the rename both fakes put their state in place with"
  - https://github.com/ahpio/ahpd/actions/runs/46862671354 - #590's run, `windows (2/4)`
  - https://github.com/ahpio/ahpd/actions/runs/46874557823 - #595's run, `windows (2/4)`
  - https://github.com/ahpio/ahpd/actions/runs/46879529967 - #598's run, `windows (2/4)`
  - https://github.com/ahpio/ahpd/actions/runs/47064791016/job/144108914654 - main's run at `af6f59fd1`, the first to record the fake CLI's state
---

## Symptom

On 2026-12-02 one case of `computer-attachments.test.ts` timed out at 20 000 ms in `check-windows`, on three PRs, a different case each time:

- #590, branch changes: "writes it into a dev container the same way".
- #595, a session tool at its limit: "takes back out only the paths it copied into a machine that stays".
- #598, a dev container's user state: "removes a disposable machine without taking its copies out first".

Every other case of the file passed in the same run, each in about a second. In a passing Windows run every case takes under 1.3 s and the file under 7 s. None of the three PRs changes the code these cases run but #598, which changes the dev container's link script and not a disposable machine. Linux has not shown it.

## Cause

The fake Docker CLI failed the call it was answering.
`keep` in `docker.mjs` writes the state beside the file and renames it over, and tries the rename again when Windows refuses it because a test is reading the file.
The retry waited on `pause`, which [cfa12f60d](https://github.com/ahpio/ahpd/commit/cfa12f60d) took out of `docker.mjs` when the lock moved into `lock.mjs`.
So every refused rename threw `ReferenceError: pause is not defined`, the call exited 1, and the host's call through it failed: a `putIn`, a listing or a removal, whichever was answering at the time.
The case then waited for a command that never came.
Linux never refuses the rename, so it never reached the line.
The first sightings were on 2026-12-02, the day after cfa12f60d.

Main's run 47064791016 at `af6f59fd1` recorded one on 2026-12-03, in "takes back out only the paths it copied into a machine that stays", job 144108914654.
The fake CLI's state showed session two's write never reached `exec`, and the case did not print the host's log, which said why.
With the host's log printed, a local Windows run showed it:

```
[error] computers: putting a message's attachments into ahpd-computer-<id> for ahp-session:/one failed: ... docker.mjs ps -a --filter label=ahpd.computer=1 ... exited 1:
ReferenceError: pause is not defined
    at keep (.../packages/computer/test/fixtures/docker.mjs:104:20)
```

On that Windows machine the file failed 4 runs in 10 before the fix, across "writes it into a dev container the same way", "writes each session's own file into the machine the two share" and "takes back out only the paths it copied into a machine that stays".

## Impact

`check-windows` fails at random on PRs that do not touch the file, so a green PR needs another run.

## Workaround

Run the failed job again, or push the next commit.

## Fix

The rename and its retry are now one helper, `replaceFile` in `lock.mjs`, which `docker.mjs` and `devcontainer.mjs` both import, so a fake cannot keep a retry whose wait was moved away.
After the fix the file passed 15 runs in 15 on the same Windows machine, and `packages/computer/test` passed whole there.

The waits still end by the clock and print what the scripted CLIs held and what the host and the plugin said, as [container/20261202-2042-an-attachments-wait-names-its-state](../plans/container/20261202-2042-an-attachments-wait-names-its-state/plan.md) planned.
The host's `putIn` also says when it skips a session set to a machine it has not entered yet.

Delete this file once `check-windows` has run 14 days with no attachments case timing out.
