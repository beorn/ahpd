---
title: Every system gives a test 20 s
domain: daemon
status: planned
priority: high
created: 2026-12-01
revalidated: 2026-12-01
decisions:
  - decisions/a-test-has-twenty-seconds-on-every-system.md
refs:
  - "[code://vitest.config.ts#L28-L37](../../../../vitest.config.ts#L28-L37) - `testTimeout`, 20 s on Windows and 5 s elsewhere"
  - "[code://tools/wait.ts#L1-L10](../../../../tools/wait.ts#L1-L10) - `WAIT_MS`, 15 s on Windows and 4 s elsewhere"
  - "[code://tools/git.ts#L15-L24](../../../../tools/git.ts#L15-L24) - `gitSync` takes `WAIT_MS` as its limit"
  - git://29d986b0e - the last commit that holds the problem file a-test-git-init-outlives-its-4-s-on-linux.md
---

## Goal

A test case has the same time on every system, so a stalled Linux runner no longer fails a case at random.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.
The facts were checked at `e380fa397`.

### Gaps

- Run 46541731154 of PR #551 failed in `packages/sdk/test/host-tools.test.ts:763`: `git init` did not finish in 4000 ms.
- Linux gives a case 5 s and a wait 4 s. Windows gives 20 s and 15 s.

## Answers

| What | Source | Task |
| --- | --- | --- |
| Linux matches Windows: 20 s per case and 15 s per wait, on every system | Softov, 2026-12-01: "Linux matches Windows" | 01 |
| A new decision replaces on-windows-a-test-has-twenty-seconds.md | Softov, 2026-12-01: "Write the new decision"; [decision](../../../decisions/a-test-has-twenty-seconds-on-every-system.md) | 01 |
| `IMPORT_CASE_MS` and `PROCESS_CASE_MS` stay as they are | (defaulted: each is at least the new default, and they are their own reasons) | 01 |

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - every-system-gives-a-test-20-s](task-01-every-system-gives-a-test-20-s.md) | implemented | - |

## Risks and tradeoffs

- A hang on Linux fails after 20 s, not 5 s. A CI job with many hangs can reach its own time bound.

## Resume state

- **Done so far:** task-01, the limits and their comments.
- **Next action:** none to build; the final checklist waits on the PR's CI jobs.
- **Open questions:** none.
- **Watch out for:** the last checklist item, every CI job passes on the PR, cannot be checked before the PR is opened.

## Final verification checklist

- [ ] `testTimeout` and `WAIT_MS` have no platform branch.
- [ ] Every CI job passes on the PR.
