---
title: A Windows reap names what it left
domain: daemon
status: planned
priority: high
created: 2026-11-29
revalidated: 2026-11-29
requires:
  - plans/daemon/20261128-2009-a-test-run-cleans-up/plan.md
refs:
  - git://c9ff811e0 - the last commit that holds the problem `a-reaped-process-is-still-listed-on-windows.md`, with its sightings and timings
  - "[code://tools/test-reap.ts#L113-L165](../../../../tools/test-reap.ts#L113-L165) - `listedOnWindows`, `rootsOnWindows` and `stopTreeOnWindows`"
  - "[code://tools/test-reap.ts#L34-L35](../../../../tools/test-reap.ts#L34-L35) - `GONE_MS`, the one limit for every platform"
  - "[code://tools/test-reap.test.ts#L128-L153](../../../../tools/test-reap.test.ts#L128-L153) - the case that failed, and its `CASE_MS` of 120 s"
  - "[code://vitest.config.ts#L29-L38](../../../../vitest.config.ts#L29-L38) - `testTimeout`, the pattern of a longer limit on Windows"
---

## Goal

The cleanup at a test run's end gives Windows a longer wait for a stopped process to go.
When a process is still left, its line says what the process is, so a sighting shows the cause.
#526 cannot merge while `check-windows` fails on this case.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.
The facts were checked at `c9ff811e0`.

### Gaps

- On Windows, each pass of `stopTreeOnWindows` starts PowerShell for a CIM listing, and all passes share the 5 s of `GONE_MS`.
- A passing run of the case takes about 5.2 s, and the two failing runs on #526 took 14391 ms and 16188 ms.
- The line `was left running: it did not stop` names only a pid, so the two sightings do not say which process stayed.

## Answers

| What | Source | Task |
| --- | --- | --- |
| Plan a fix for the reap case: the line names the process left, and the Windows wait gets its own limit | Softov, 2026-11-29: "Plan a fix for the reap case" | 01 |
| The Windows limit is 15 s, and Linux and macOS keep 5 s | (defaulted: three times `GONE_MS`, well inside the case's `CASE_MS` of 120 s) | 01 |
| The line names the process's image name, its command line cut to 200 characters, and how long it has run | (defaulted: what CIM already holds for each process) | 01 |

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - a-windows-reap-names-what-it-left](task-01-a-windows-reap-names-what-it-left.md) | implemented | - |

## Risks and tradeoffs

- A longer limit can hide a slow stop. - A process left after 15 s is named in its line.

## Resume state

- **Done so far:** 2026-11-29 - task 01, implemented in session `0a53c436`; see [implemented.md](implemented.md).
- **Next action:** run `check-windows` on the fix's PR, then on #526 once the fix is on main.
- **Open questions:** none.
- **Watch out for:** the Windows path cannot run on this machine; the Linux suite checks the line's words through a stub listing.

## Final verification checklist

- [ ] `check-windows` passes on the fix's PR.
- [ ] `check-windows` passes on #526 once the fix is on main.
