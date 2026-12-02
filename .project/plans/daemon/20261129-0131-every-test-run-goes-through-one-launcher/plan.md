---
title: Every test run goes through one launcher
domain: daemon
status: planned
priority: medium
created: 2026-11-29
revalidated: 2026-11-29
requires:
  - plans/daemon/20261128-2009-a-test-run-cleans-up/plan.md
refs:
  - git://bae7f6087 - the ahpd main the facts were checked at
  - git://5325323da - beorn's fork: `tools/test-run.mjs` in every test script, which this plan copies without `inhab`
  - "[code://tools/test-tmpdir.ts](../../../../tools/test-tmpdir.ts) - the vitest `globalSetup` that #515 made, which runs inside vitest"
  - "[code://tools/test-reap.ts#L314-L345](../../../../tools/test-reap.ts#L314-L345) - `reap` and `armReap`, which stop a run's processes and remove its Docker objects by the run id"
  - "[code://package.json#L30-L33](../../../../package.json#L30-L33) - the root test scripts, which call `vitest run`"
  - "[code://.github/workflows/ci.yml#L151](../../../../.github/workflows/ci.yml#L151) - the computer shards, which call `vitest run` directly"
---

## Goal

Every test run starts from one launcher, whoever starts it: a script, a package, or CI.
The launcher runs vitest as its child and gives the run a private home.
It cleans up after vitest exits, also when vitest is killed or runs out of memory.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.
The facts were checked at ahpd `bae7f6087` and beorn's fork `e26825d9d`.

### Gaps

- The cleanup of #515 is a vitest `globalSetup`. A vitest killed with SIGKILL, or out of memory, runs no teardown, so nothing reaps that run.
- A run gets its own `TMPDIR`, `XDG_CONFIG_HOME` and `CLAUDE_CONFIG_DIR`, but the tests still see the real `HOME`, `XDG_CACHE_HOME` and `XDG_STATE_HOME`.
- 13 test files read `HOME` or `homedir()`.
- The root scripts, the 13 package scripts and the CI computer shards call `vitest run`, each on its own.

## Answers

| What | Source | Task |
| --- | --- | --- |
| A launcher that every test script calls, which runs vitest as its child, gives the run a private `HOME` and cache and state folders, and reaps from outside | Softov, 2026-11-29: "Plan the full launcher" | 01, 02 |
| The launcher reaps by the run id that #515 sets, with no `inhab` | Softov, 2026-11-28: "We need in fact to replace inhab and hh for ahpd things" | 01 |
| The launcher is `tools/test-run.mjs`, beorn's name | (defaulted: one name in both trees) | 01 |
| `globalSetup` stays, and takes the launcher's run id and folder when it finds them | (defaulted: a direct `vitest run` still gets a run folder and a reap) | 01 |
| Ctrl-C and SIGTERM reach vitest, and the launcher waits for it before it reaps | git://5325323da | 01 |
| On Windows the launcher also sets `USERPROFILE` to the run's home, and not `HOMEDRIVE` or `HOMEPATH`, which `homedir()` does not need when `USERPROFILE` is set | (defaulted: a test on Windows sees the run's home) | 01 |
| The run sets `core.longpaths=true` for git beside `core.autocrlf` | (defaulted: git under the private `HOME` keeps the long paths that CI sets on the Windows runner) | 01 |
| A run drops the askpass variables an ahpd session's shell carries | Softov, 2026-11-29: "The launcher clears them" | 03 |

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - a-launcher-runs-vitest-and-reaps-after-it](task-01-a-launcher-runs-vitest-and-reaps-after-it.md) | done | - |
| [02 - every-test-script-calls-the-launcher](task-02-every-test-script-calls-the-launcher.md) | done | 01 |
| [03 - a-run-drops-the-hosts-askpass](task-03-a-run-drops-the-hosts-askpass.md) | implemented | 02 |

## Risks and tradeoffs

- A test that reads the real `HOME` fails under a private one. - Task 02 runs every suite, and each such test names its own folder.
- A launcher that dies leaves vitest running. - The launcher puts vitest in its own process group, as beorn's does, and a second Ctrl-C ends it.

## Resume state

- **Done so far:** tasks 01, 02 and 03 are built; see [implemented.md](implemented.md).
- **Next action:** Softov's review of task 03, then the final checklist on Windows.
- **Open questions:** none.
- **Watch out for:** `check-windows` is the first run of the launcher on Windows.

## Final verification checklist

- [x] A vitest killed with SIGKILL leaves no process and no labelled Docker object behind.
- [x] A test sees the run's `HOME`, not the person's.
- [x] `pnpm test`, every package's `pnpm test` and the CI computer shards go through the launcher.
- [ ] The full suite passes on Linux, and `check-windows` passes.
