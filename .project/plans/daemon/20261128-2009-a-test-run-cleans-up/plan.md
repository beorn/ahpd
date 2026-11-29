---
title: A test run cleans up
domain: daemon
status: planned
priority: medium
created: 2026-11-28
revalidated: 2026-11-28
refs:
  - git://877b89012 - the last commit that holds the brief `a-test-run-cleans-up-what-it-starts.md`
  - "[code://tools/test-tmpdir.ts](../../../../tools/test-tmpdir.ts) - the run's own folder and environment, removed at the end"
  - "[code://vitest.config.ts#L25](../../../../vitest.config.ts#L25) - `globalSetup`"
  - git://4b59c5d4f - the last commit that holds the problem `a-git-fetch-case-leaves-its-machine-in-docker.md`, the leftovers this plan ends
  - "[code://packages/computer/src/environments.ts#L255-L260](../../../../packages/computer/src/environments.ts#L255-L260) - the labels ahpd puts on Docker objects"
---

## Goal

A test run leaves nothing behind: no process, no Docker container, no volume.
That holds for a run that passed, failed or was stopped with Ctrl-C, on Linux, macOS and Windows.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.
The facts were checked at `877b89012` and are in the brief at the `git://` ref.

## Answers

| What | Source | Task |
| --- | --- | --- |
| Each run has an id in its environment, `AHPD_TEST_RUN` | Softov, 2026-11-28, chose "A test run cleans up" | 01 |
| Every container and volume a test makes carries the label `ahpd.test-run=<id>` | Softov, 2026-11-28 | 01 |
| At the end, the run stops its processes and removes its labelled containers and volumes | Softov, 2026-11-28 | 02 |
| Linux, macOS and Windows | Softov, 2026-11-28, chose "Linux, macOS and Windows" | 02 |
| On Windows, the run stops the runner's own process tree with `taskkill /T /F` and reads no other process's environment | Softov, 2026-11-28, chose "Tree kill only" | 02 |
| A run that cannot stop or remove something says so in one line and does not fail | (defaulted: cleanup must not turn a green run red) | 02 |
| The problem file is deleted in the plan's last commit | (defaulted: do-spec, a problem goes once a plan covers it) | 02 |

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - a-run-has-an-id-and-labels](task-01-a-run-has-an-id-and-labels.md) | done | - |
| [02 - a-run-stops-what-it-started](task-02-a-run-stops-what-it-started.md) | done | 01 |
| [03 - the-reap-case-holds-without-docker](task-03-the-reap-case-holds-without-docker.md) | done | 02 |

## Risks and tradeoffs

- A process that removes the variable from its environment escapes. - The process group and the tree still find most of them.

## Resume state

- **Done so far:** tasks 01 and 02 are built, merged as #515; task 03 on 2026-11-29; see [implemented.md](implemented.md).
- **Next action:** Softov's review, then `check` and `check-windows` on the PR.
- **Open questions:** none.
- **Watch out for:** another session may run tests at the same time; stop only what carries this run's id.

## Final verification checklist

- [x] A run leaves no process, container or volume behind.
- [ ] `check` and `check-windows` pass.
