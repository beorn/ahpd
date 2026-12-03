---
title: A devcontainer case misses the launched host on Windows
status: open
date: 2026-12-02
severity: minor
refs:
  - "[code://packages/computer/test/devcontainer.test.ts#L320](../../packages/computer/test/devcontainer.test.ts#L320) - \"skips the install entirely when the operator says the host is there\" waits here"
  - "[code://packages/computer/test/devcontainer.test.ts#L639](../../packages/computer/test/devcontainer.test.ts#L639) - \"reaches every command by the id the CLI answered with\" waits here"
  - "[code://packages/computer/test/fixtures/docker.mjs](../../packages/computer/test/fixtures/docker.mjs) - the fake `docker` whose state records each `exec`"
  - https://github.com/ahpio/ahpd/actions/runs/46970033299 - #621's run, `windows (2/4)`
  - https://github.com/ahpio/ahpd/actions/runs/46970425927 - #624's run, `windows (2/4)`
  - https://github.com/ahpio/ahpd/actions/runs/46975352600 - #624's next run, `windows (2/4)`
---

## Symptom

On 2026-12-02 a case of `packages/computer/test/devcontainer.test.ts` failed in `check-windows` three times, on two PRs that change no computer code, with `still waiting after 15000 ms`.
Both cases wait for a command holding `--stdio` among the commands the fake `docker` recorded, which is the launched host.
Every other case of the file passed in the same runs, and Linux has not shown it.

## Cause

Unknown. The launched host is the one `docker exec` the launcher keeps a pipe open on, so the fake records it while its input is still open.
A record written late or lost on Windows would leave the wait looking for a command that never shows.
Not proven: the wait's error names neither the condition nor the state file.

## Impact

`check-windows` fails at random on PRs that do not touch the file, so a green PR needs another run.

## Workaround

Run the failed job again.

## Fix

Candidates, none chosen:

1. Make the file's `until` name its condition and the state file's account, as [the attachments plan](../plans/container/20261202-2042-an-attachments-wait-names-its-state/plan.md) did.
2. Have the fake `docker` record a kept-open `exec` before it reads its input, so the record never waits on the pipe.
