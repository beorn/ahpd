---
title: A test file never holds its worker
domain: daemon
status: planned
priority: high
created: 2026-12-01
revalidated: 2026-12-01
refs:
  - git://7d7140c21 - the last commit that holds the problem file `a-windows-shard-ends-on-a-vitest-rpc-timeout.md`
  - "[code://scripts/install/test/install-ps1.test.ts#L190-L270](../../../../scripts/install/test/install-ps1.test.ts#L190-L270) - `run`, `runFile`, `userPath` and the other `spawnSync` runs of `pwsh`"
  - "[code://.project/plans/container/20261113-0408-a-part-is-pulled-by-its-digest/implemented.md#L39](../../../../.project/plans/container/20261113-0408-a-part-is-pulled-by-its-digest/implemented.md#L39) - the same error on 2026-11-13, fixed with async runs"
  - "[code://vitest.config.ts#L24-L40](../../../../vitest.config.ts#L24-L40) - the test settings, with `globalSetup` and no `setupFiles`"
---

## Goal

No test file holds its vitest worker for long enough that the worker stops answering vitest.
A file that holds it for more than 30 s fails with its name, not with a `Timeout calling "onTaskUpdate"` that names nothing.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.
The facts were checked at `7d7140c21`.

### Symptom

| Run | Job | What it said |
| --- | --- | --- |
| 45944731258, main at `6cd0beda1` | `windows (1/4)` | `[vitest-worker]: Timeout calling "onTaskUpdate"`, every case passed |
| 46337779854, main at `ec8d1b2b0` | `windows (4/4)` | the same error, every case passed |

### Cause

- Both failed shards ran `install-ps1.test.ts`. It took 64 s in one and 68 s in the other.
- Its 24 cases run `pwsh` through `spawnSync`, from 0.5 s to 11 s each. A synchronous run holds the worker's event loop.
- birpc, which carries vitest's worker calls, times out a call after 60 s.
- Each failed shard had the most test time of its run: 727 s against 419 s, and 620 s against 476 s.
- On 2026-11-13, eleven synchronous runs in one file gave the same error, and async runs fixed it.

### Gaps

- `Not found: a check on how long a file holds its worker - searched "setupFiles" and "monitorEventLoopDelay" in vitest.config.ts and tools/.`
- 77 `spawnSync` or `execFileSync` calls are in test files. The others are short, such as a `git init`, and no other file is near 60 s of them.

## Answers

| What | Source | Task |
| --- | --- | --- |
| `install-ps1.test.ts` runs `pwsh` as an async child, as on 2026-11-13 | Softov, 2026-12-01: "Async runs plus a guard" | 01 |
| A setup file fails a test file that holds its worker for more than 30 s, and names it | Softov, 2026-12-01: "Async runs plus a guard" | 02 |
| The probe for `pwsh` at module load stays synchronous | (defaulted: one run of under 1 s, before any case) | 01 |
| The guard measures the longest gap between ticks of a 250 ms timer | (defaulted: a timer cannot tick while the loop is held) | 02 |

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - the-install-cases-run-pwsh-async](task-01-the-install-cases-run-pwsh-async.md) | implemented | - |
| [02 - a-held-worker-fails-its-file](task-02-a-held-worker-fails-its-file.md) | implemented | 01 |

## Risks and tradeoffs

- A slow runner also lengthens a synchronous run. The bound is 30 s against birpc's 60 s, so a file fails by name well before the timeout.
- The guard adds one timer to each test file. A file that uses fake timers must not stop it.

## Resume state

- **Done so far:** tasks 01 and 02 are implemented; every task is built.
- **Next action:** review the final verification checklist, then close the plan.
- **Open questions:** none.
- **Watch out for:** `pwsh` is on Windows runners and not on most Linux ones, so the install cases are skipped there.

## Final verification checklist

- [ ] `install-ps1.test.ts` has no `spawnSync` in a case.
- [ ] A file that holds its worker for more than 30 s fails with its name and the time.
- [ ] A file that uses `vi.useFakeTimers()` still passes.
- [ ] `check` and `check-windows` pass on the PR.
